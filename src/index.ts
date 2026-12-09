/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Servidor con Bun + Elysia (sin frameworks full-stack)
 * ------------------------------------------------------------
 * Sirve el frontend actual (public/) con server rendering y expone
 * la API en el mismo origen bajo /api/*.
 *
 * - La clave de TMDB vive SOLO en el servidor (process.env.TMDB_API_KEY,
 *   archivo .env). El navegador jamás la ve: el cliente llama a /api/*
 *   y el servidor la añade al pedir a api.themoviedb.org.
 * - SSR: GET / sirve el index.html con el catálogo ya incrustado
 *   (window.__DFLIX_SSR__) y GET /titulo/:type/:id la ficha del título.
 * - PWA: sw.js y manifest.webmanifest se sirven EN LA RAÍZ, así el
 *   service worker controla toda la app y la instalación funciona.
 * - Panel de control en /dashboard: espectadores, transcodes, consultas
 *   lentas/colgadas y errores recientes, con datos en memoria.
 * - Perfiles, listas, PIN, TV en vivo y avisos siguen siendo locales
 *   (localStorage), como hasta ahora.
 *
 * Uso:
 *   bun install
 *   cp .env.example .env   # y pon tu TMDB_API_KEY
 *   bun run dev            # con recarga (bun --watch)
 *   bun run start          # producción
 */
import { Elysia, t } from "elysia";
import { join, normalize, extname } from "node:path";
import {
  tmdbFetch, tmdbConfigured, TmdbError,
  getDetail, getSeasonEpisodes,
  getTrailerFor, getLogoFor, getRatingFor,
} from "./tmdb";
import { injectSsr, homeMeta, detailMeta } from "./ssr";
import { findYoutubeTrailer } from "./youtube";
import {
  api,
  ProviderNotTranslatedError,
  ExtractorNotTranslatedError,
} from "./api";
import { ProviderUnsupportedError } from "./providers";
import { ExtractorNotFoundError } from "./extractors";
import { VideoServer, type VideoType } from "./models";
import {
  clearCatalogCache,
  defaultProviderName,
  getCatalogCollection,
  getCatalogDetail,
  getCatalogEpisodes,
  getCatalogGenre,
  getCatalogGenres,
  getCatalogHome,
  getCatalogList,
  searchCatalog,
} from "./catalog";
import { browserStatus } from "./core/browser";
import { handleProxy, proxyVideoUrl } from "./proxy";
import { handleXuperProxy } from "./providers/xuper/runtime";
import {
  clearTranscodeCache,
  stopTranscode,
  transcodeInfo,
  transcodeSessions,
  transcodeStorage,
} from "./providers/xuper/transcode";
import { clearPlaybackLog, logPlayback, playbackLogInfo } from "./playback-log";
import { readIndexHtml } from "./partials";
import dashboardHtml from "../public/dashboard.html" with { type: "text" };
import {
  beginRequest,
  clearRequestMetrics,
  dashboardSnapshot,
  failRequest,
  endRequest,
  removeViewer,
  stopViewer,
  updateViewer,
} from "./dashboard";

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const PUBLIC_DIR = join(import.meta.dir, "..", "public");

/* Backend remoto de remux/transcode (VPS). Cuando está definido, esta
   instancia no convierte nada en local: reenvía la creación de la sesión
   al VPS y devuelve la URL absoluta del VPS, así el navegador descarga
   los segmentos directamente del VPS y Vercel no ve ni un byte de vídeo.
   En Vercel solo se define DFLIX_TRANSCODE_BACKEND (y la clave para
   firmar el reenvío); en el VPS solo se define DFLIX_TRANSCODE_KEY y
   es esa clave la que autoriza a abrir sesiones. Sin DFLIX_TRANSCODE_
   BACKEND el comportamiento es el de siempre: conversión local. */
const TRANSCODE_BACKEND = (process.env.DFLIX_TRANSCODE_BACKEND || "").replace(/\/+$/, "");
const TRANSCODE_KEY = process.env.DFLIX_TRANSCODE_KEY || "";

/* ------------------------- Utilidades ------------------------- */
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
  ".m3u8": "application/x-mpegURL",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

/** Lee y compone el esqueleto + partials (el servidor le incrusta el SSR). */
async function readIndex(): Promise<string> {
  return readIndexHtml();
}

/** Catálogo para el SSR: solo datos del provider, sin demo ni catálogo inventado. */
async function catalogForSsr(preferred?: string): Promise<{
  items: any[];
  provider: string | null;
  categories: any[];
}> {
  const providerCatalog = await getCatalogHome(preferred);
  return {
    items: providerCatalog.results,
    provider: providerCatalog.provider,
    categories: providerCatalog.categories,
  };
}

/** Elige los títulos destacados del héroe para el SSR (los mismos que elige el cliente: primero La casa de papel, luego los de mayor popularidad). */
function pickHero(items: any[]): any[] {
  let hero = items.filter((x) => x.featured && x.backdrop_path);
  hero.sort((a, b) => (b.id === 71446 ? 1 : 0) - (a.id === 71446 ? 1 : 0));
  if (!hero.length) hero = [...items].sort((a, b) => (b.popularity || 0) - (a.popularity || 0)).slice(0, 4);
  return hero;
}

/** Construye una respuesta JSON de error de la API ({ ok: false, error }) con su código HTTP. */
function jsonError(status: number, message: string) {
  return new Response(JSON.stringify({ ok: false, error: message }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

/** Normaliza un parámetro de Elysia (string | string[] | undefined) a string. */
function queryString(value: unknown): string {
  if (Array.isArray(value)) return value.length ? String(value[0]) : "";
  return value == null ? "" : String(value);
}

/** Convierte un parámetro numérico; devuelve undefined si no es válido. */
function queryNumber(value: unknown): number | undefined {
  const text = queryString(value);
  if (!text) return undefined;
  const number = Number(text);
  return Number.isFinite(number) ? number : undefined;
}

/** Normaliza el cuerpo JSON de una acción del dashboard. */
function bodyObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

/** Exige un id en la query (los ids de los providers suelen ser URLs). */
function requiredId(value: unknown): string {
  const id = queryString(value);
  if (!id) throw new Error("Falta el parámetro ?id=.");
  return id;
}

/* El panel es opcionalmente privado. Si DFLIX_DASHBOARD_TOKEN está
   definido, /api/dashboard exige ?token=… o la cabecera X-Dashboard-Token.
   Sin la variable queda abierto, cómodo en local. */
const DASHBOARD_TOKEN = String(process.env.DFLIX_DASHBOARD_TOKEN || "").trim();

function dashboardAllowed(request: Request): boolean {
  if (!DASHBOARD_TOKEN) return true;
  let token = request.headers.get("x-dashboard-token") || "";
  if (!token) {
    try { token = new URL(request.url).searchParams.get("token") || ""; } catch { /* URL inválida */ }
  }
  return token === DASHBOARD_TOKEN;
}

/** Código HTTP real de una respuesta de Elysia (Response o set.status). */
function responseStatus(value: unknown, set: { status?: unknown }): number {
  if (value instanceof Response) return (value as Response).status;
  const status = Number(set?.status);
  return Number.isFinite(status) && status >= 100 && status <= 599 ? status : 200;
}

/** Cache del HTML SSR de la home (los datos ya vienen cacheados por provider). */
let homeHtmlCache: { html: string; expires: number; provider: string | null } | null = null;
const HOME_HTML_TTL = Math.max(1_000, Number(process.env.DFLIX_SSR_TTL || 30_000));

/* ------------------------- API ------------------------- */
const app = new Elysia()
  /* Telemetría ligera: solo cuenta rutas de API/SSR interesantes y
     conserva las peticiones en curso para detectar consultas colgadas. */
  .onRequest(({ request }) => { beginRequest(request); })
  .onAfterResponse(({ request, responseValue, set }) => {
    try { endRequest(request, responseStatus(responseValue, set)); } catch { /* telemetría opcional */ }
  })
  .onError(({ code, error, request }) => {
    const track = (status: number, message: string) => {
      try { failRequest(request, status, message); } catch { /* telemetría opcional */ }
    };
    if (code === "NOT_FOUND") {
      track(404, "No encontrado");
      return new Response("No encontrado", { status: 404 });
    }
    if (error instanceof ProviderNotTranslatedError || error instanceof ExtractorNotTranslatedError) {
      track(501, error.message);
      return jsonError(501, error.message);
    }
    if (error instanceof ProviderUnsupportedError) {
      track(501, error.message);
      return jsonError(501, error.message);
    }
    if (error instanceof ExtractorNotFoundError) {
      track(404, error.message);
      return jsonError(404, error.message);
    }
    if ((error as Error)?.message?.startsWith("Falta el parámetro")) {
      track(400, (error as Error).message);
      return jsonError(400, (error as Error).message);
    }
    console.error("[dflix]", error);
    track(500, (error as Error)?.message || "Error interno del servidor.");
    return jsonError(500, "Error interno del servidor.");
  })

  .get("/healthz", () => ({
    ok: true,
    service: "dflix",
    tmdb: tmdbConfigured(),
    provider: defaultProviderName(),
    browser: browserStatus(),
  }))

  .get("/api/status", () => ({
    ok: true,
    tmdbConfigured: tmdbConfigured(),
    source: defaultProviderName(),
    provider: defaultProviderName(),
    providers: api.listProviders().map((provider) => provider.name),
    browser: browserStatus(),
    transcode: transcodeInfo(),
    version: "1.0.0",
  }))

  /* ------------------ Panel de control ------------------ */
  .get("/api/dashboard", async ({ request, set }) => {
    if (!dashboardAllowed(request)) {
      return jsonError(401, "Dashboard protegido. Añade ?token=… o la cabecera X-Dashboard-Token.");
    }
    set.headers["cache-control"] = "no-store, max-age=0";
    const [storage, log] = await Promise.all([transcodeStorage(), playbackLogInfo()]);
    const sizes = new Map(storage.sessions.map((row) => [row.token, row]));
    const sessions = transcodeSessions().map((session) => {
      const size = sizes.get(session.token);
      return { ...session, bytes: size?.bytes || 0, files: size?.files || 0 };
    });
    return {
      ...dashboardSnapshot(),
      provider: defaultProviderName(),
      tmdbConfigured: tmdbConfigured(),
      browser: browserStatus(),
      transcode: { ...transcodeInfo(), sessions },
      storage: { transcode: storage, log },
    };
  })
  .post("/api/dashboard/viewers/stop", ({ body, request }) => {
    if (!dashboardAllowed(request)) {
      return jsonError(401, "Dashboard protegido.");
    }
    const result = stopViewer(bodyObject(body).id);
    if (!result.stopped) return jsonError(404, "Ese espectador ya no está activo.");
    return { ok: true, ...result };
  })
  .post("/api/dashboard/transcode/stop", async ({ body, request }) => {
    if (!dashboardAllowed(request)) {
      return jsonError(401, "Dashboard protegido.");
    }
    const token = queryString(bodyObject(body).token);
    if (!/^[a-f0-9]{24}$/.test(token)) {
      return jsonError(400, "Token de conversión no válido.");
    }
    const stopped = await stopTranscode(token);
    return { ok: true, stopped };
  })
  .post("/api/dashboard/requests/clear", ({ body, request }) => {
    if (!dashboardAllowed(request)) {
      return jsonError(401, "Dashboard protegido.");
    }
    const target = queryString(bodyObject(body).target);
    clearRequestMetrics(target === "errors" ? "errors" : target === "slow" ? "slow" : "all");
    return { ok: true, target: target || "all" };
  })
  .post("/api/dashboard/storage/clear", async ({ body, request }) => {
    if (!dashboardAllowed(request)) {
      return jsonError(401, "Dashboard protegido.");
    }
    const target = queryString(bodyObject(body).target);
    if (target === "transcode-finished") {
      return { ok: true, ...(await clearTranscodeCache(false)) };
    }
    if (target === "transcode-all") {
      return { ok: true, ...(await clearTranscodeCache(true)) };
    }
    if (target === "playback-log") {
      return { ok: true, logRemoved: await clearPlaybackLog() };
    }
    if (target === "all") {
      const transcode = await clearTranscodeCache(true);
      return { ok: true, ...transcode, logRemoved: await clearPlaybackLog() };
    }
    return jsonError(400, "Destino de borrado no válido.");
  })
  .post("/api/presence", ({ body, request }) => {
    const viewer = updateViewer(bodyObject(body), request);
    return {
      ok: true,
      id: viewer?.id || "",
      active: !!viewer,
      closed: !viewer,
      stop: !!(viewer && viewer.command === "stop"),
    };
  })
  .delete("/api/presence", ({ query }) => {
    removeViewer(queryString((query as Record<string, unknown>)?.id));
    return { ok: true };
  })

  /* ------------------ Providers y extractores ------------------ */
  /* Capa traducida del APK (src/providers, src/extractors). Las rutas
     devuelven 501 si el provider/extractor existe pero no está traducido. */
  .get("/api/providers", () => ({
    ok: true,
    defaultProvider: defaultProviderName(),
    results: api.listProviders().map((provider) => provider.info()),
  }))
  .get("/api/providers/status", () => ({ ok: true, ...api.status() }))
  .get("/api/provider/default", () => ({
    ok: true,
    provider: defaultProviderName(),
    available: api.listProviders().map((provider) => provider.name),
  }))
  .get("/api/provider/home", async ({ query }) => {
    const catalog = await getCatalogHome(queryString(query.provider) || undefined);
    return { ok: true, ...catalog };
  })
  .get("/api/provider/detail", async ({ query }) => {
    const provider = queryString(query.provider) || defaultProviderName();
    const kind = queryString(query.kind) === "tv" ? "tv" : "movie";
    return {
      ok: true,
      item: await getCatalogDetail(
        provider,
        kind,
        requiredId(query.id),
        queryString(query.title) || undefined,
        queryNumber(query.year),
      ),
    };
  })
  .get("/api/provider/genres", async ({ query }) => {
    const provider = queryString(query.provider) || defaultProviderName();
    return {
      ok: true,
      provider,
      genres: await getCatalogGenres(provider),
    };
  })
  .get("/api/provider/genre", async ({ query }) => {
    const provider = queryString(query.provider) || defaultProviderName();
    const genre = queryString(query.genre);
    if (!genre) return jsonError(400, "Falta ?genre= del género.");
    return {
      ok: true,
      provider,
      results: await getCatalogGenre(provider, genre, queryNumber(query.page) ?? 1),
    };
  })
  .get("/api/provider/list", async ({ query }) => {
    const provider = queryString(query.provider) || defaultProviderName();
    const kindValue = queryString(query.kind);
    const kind = kindValue === "movie" || kindValue === "anime" ? kindValue : "tv";
    return {
      ok: true,
      provider,
      kind,
      results: await getCatalogList(provider, kind, queryNumber(query.page) ?? 1),
    };
  })
  .get("/api/provider/collection", async ({ query }) => {
    const provider = queryString(query.provider) || defaultProviderName();
    const url = queryString(query.url);
    if (!url) return jsonError(400, "Falta ?url= de la sección.");
    return {
      ok: true,
      provider,
      results: await getCatalogCollection(provider, url, queryNumber(query.page) ?? 1),
    };
  })
  .get("/api/provider/episodes", async ({ query }) => {
    const provider = queryString(query.provider) || defaultProviderName();
    const seasonId = queryString(query.seasonId) || requiredId(query.id);
    return {
      ok: true,
      results: await getCatalogEpisodes(
        provider,
        seasonId,
        queryNumber(query.tmdbId),
        queryNumber(query.season),
      ),
    };
  })
  .get("/api/provider/cache/clear", () => {
    clearCatalogCache();
    homeHtmlCache = null;
    return { ok: true, cleared: true };
  })
  .get("/api/providers/:name", ({ params }) => ({
    ok: true,
    provider: api.getProvider(params.name).info(),
  }))
  .get("/api/providers/:name/home", async ({ params }) => ({
    ok: true,
    provider: params.name,
    results: await api.getHome(params.name),
  }))
  .get("/api/providers/:name/search", async ({ params, query }) => ({
    ok: true,
    provider: params.name,
    results: await api.search(
      params.name,
      queryString(query.q),
      queryNumber(query.page) ?? 1,
    ),
  }))
  .get("/api/providers/:name/movies", async ({ params, query }) => ({
    ok: true,
    provider: params.name,
    results: await api.getMovies(params.name, queryNumber(query.page) ?? 1),
  }))
  .get("/api/providers/:name/tvshows", async ({ params, query }) => ({
    ok: true,
    provider: params.name,
    results: await api.getTvShows(params.name, queryNumber(query.page) ?? 1),
  }))
  .get("/api/providers/:name/movie", async ({ params, query }) => ({
    ok: true,
    provider: params.name,
    item: await api.getMovie(params.name, requiredId(query.id)),
  }))
  .get("/api/providers/:name/tvshow", async ({ params, query }) => ({
    ok: true,
    provider: params.name,
    item: await api.getTvShow(params.name, requiredId(query.id)),
  }))
  .get("/api/providers/:name/episodes", async ({ params, query }) => ({
    ok: true,
    provider: params.name,
    results: await api.getEpisodesBySeason(
      params.name,
      requiredId(query.id),
      queryNumber(query.season),
    ),
  }))
  .get("/api/providers/:name/servers", async ({ params, query }) => {
    const id = requiredId(query.id);
    const kind = queryString(query.kind) === "episode" ? "episode" : "movie";
    const type: VideoType = kind === "episode"
      ? {
          kind: "episode",
          id,
          title: queryString(query.title) || undefined,
          number: queryNumber(query.number),
          season: queryNumber(query.season),
          tmdbId: queryString(query.tmdbId) || undefined,
        }
      : {
          kind: "movie",
          id,
          title: queryString(query.title) || undefined,
          releaseDate: queryString(query.releaseDate) || undefined,
          imdbId: queryString(query.imdbId) || undefined,
          tmdbId: queryString(query.tmdbId) || undefined,
        };
    try {
      return {
        ok: true,
        provider: params.name,
        results: await api.getServers(params.name, id, type),
      };
    } catch (error) {
      return jsonError(502, (error as Error).message);
    }
  })
  .get("/api/providers/:name/video", async ({ params, query, request }) => {
    const server = new VideoServer({
      id: queryString(query.id),
      name: queryString(query.name),
      src: queryString(query.src),
    });
    if (!server.id && !server.src) return jsonError(400, "Falta ?id= o ?src= del servidor.");
    try {
      const video = await api.getVideo(params.name, server);
      const proxied = proxyVideoUrl(video);
      logPlayback({
        event: "api-video",
        provider: params.name,
        serverId: server.id || server.src,
        serverName: server.name || null,
        title: queryString(query.title) || null,
        kind: queryString(query.kind) || null,
        type: video.type,
        codec: video.codec,
        audio: video.audio || null,
        audioIndex: video.audioIndex,
        audioCount: video.audioCount,
        source: video.source,
        proxy: proxied,
        subtitles: video.subtitles.length,
        userAgent: request.headers.get("user-agent") || null,
        referer: request.headers.get("referer") || null,
      });
      return {
        ok: true,
        provider: params.name,
        // `proxy` es la URL same-origin para HLS (y MP4 que exige
        // cabeceras). `source` sigue siendo el enlace real del provider.
        video: { ...video.toJSON(), proxy: proxied },
      };
    } catch (error) {
      logPlayback({
        event: "api-video-error",
        provider: params.name,
        serverId: server.id || server.src,
        serverName: server.name || null,
        title: queryString(query.title) || null,
        kind: queryString(query.kind) || null,
        error: (error as Error).message,
      });
      return jsonError(502, (error as Error).message);
    }
  })
  .get("/api/providers/:name/transcode", async ({ params, query, request }) => {
    const provider = api.getProvider(params.name) as unknown as {
      transcode?: (
        id: string,
        start?: number,
        mode?: "transcode" | "copy",
      ) => Promise<{
        url: string;
        start: number;
        mode: string;
        audioIndex?: number;
        audio?: string | null;
      }>;
    };
    if (typeof provider.transcode !== "function") {
      return jsonError(501, "Este provider no ofrece conversión compatible.");
    }
    const id = requiredId(query.id);
    const start = Math.max(0, queryNumber(query.start) ?? 0);
    const mode = queryString(query.mode) === "copy" ? "copy" : "transcode";
    /* Esta instancia es el backend (VPS) cuando no hay reenvío: solo la
       web (Vercel), que conoce la clave, puede abrir sesiones. Sin clave
       configurada no se exige nada, como antes. */
    if (!TRANSCODE_BACKEND && TRANSCODE_KEY) {
      const given = request.headers.get("x-dflix-transcode-key") || "";
      if (given !== TRANSCODE_KEY) {
        return jsonError(403, "Sin autorización para abrir sesiones de vídeo.");
      }
    }
    /* Con backend remoto (Vercel): no se toca ffmpeg ni el disco local.
       Se reenvía la creación al VPS y se devuelve su URL en absoluto, para
       que el navegador pida el manifiesto y los segmentos directamente al
       VPS. Si el VPS no responde, se avisa con 502 en lugar de intentar
       una conversión local que en serverless no puede funcionar. */
    if (TRANSCODE_BACKEND) {
      try {
        const forward = new URL(
          `${TRANSCODE_BACKEND}/api/providers/${encodeURIComponent(params.name)}/transcode`,
        );
        forward.searchParams.set("id", id);
        forward.searchParams.set("start", String(start));
        forward.searchParams.set("mode", mode);
        const upstream = await fetch(forward, {
          headers: TRANSCODE_KEY ? { "x-dflix-transcode-key": TRANSCODE_KEY } : {},
          /* El VPS puede tardar en resolver la fuente la primera vez
             (sesión del portal); 45 s cabe en el límite de 60 s de una
             función serverless en Vercel y da margen sin colgar al usuario. */
          signal: AbortSignal.timeout(45_000),
        });
        const data = await upstream.json().catch(() => ({})) as {
          url?: unknown;
          error?: unknown;
        };
        if (!upstream.ok || typeof data.url !== "string" || !data.url) {
          return jsonError(
            502,
            typeof data.error === "string" && data.error
              ? data.error
              : "El servidor de vídeo no respondió.",
          );
        }
        const absolute = new URL(data.url, TRANSCODE_BACKEND).href;
        return { ok: true, provider: params.name, ...data, url: absolute };
      } catch (error) {
        return jsonError(502, (error as Error).message || "El servidor de vídeo no respondió.");
      }
    }
    try {
      const result = await provider.transcode(id, start, mode);
      return { ok: true, provider: params.name, ...result };
    } catch (error) {
      return jsonError(502, (error as Error).message);
    }
  })
  .get("/api/proxy/hls", ({ request }) => handleProxy(request))
  .get("/api/xuper/*", ({ request }) => handleXuperProxy(request))
  .get("/api/providers/:name/genre", async ({ params, query }) => ({
    ok: true,
    provider: params.name,
    item: await api.getGenre(
      params.name,
      queryString(query.genre),
      queryNumber(query.page) ?? 1,
    ),
  }))
  .get("/api/providers/:name/people", async ({ params, query }) => ({
    ok: true,
    provider: params.name,
    item: await api.getPeople(
      params.name,
      requiredId(query.id),
      queryNumber(query.page) ?? 1,
    ),
  }))

  .get("/api/extractors", () => ({ ok: true, results: api.listExtractors() }))
  .get("/api/extractors/status", () => ({
    ok: true,
    results: api.extractorStatus(),
    ...api.status().extractors,
  }))
  .get("/api/extractors/:name", ({ params }) => ({
    ok: true,
    extractor: api.getExtractor(params.name).info(),
  }))
  .get("/api/extract", async ({ query }) => {
    const url = queryString(query.url);
    if (!url) return jsonError(400, "Falta ?url= del reproductor.");
    const server = new VideoServer({
      id: queryString(query.serverId),
      name: queryString(query.serverName),
      src: queryString(query.serverSrc) || url,
    });
    const hasServer = !!(server.id || server.name || server.src);
    return {
      ok: true,
      video: await api.resolve(url, hasServer ? server : null),
    };
  })

  .get("/api/catalog", async ({ query }) => {
    const catalog = await getCatalogHome(queryString(query.provider) || undefined);
    return { ok: true, ...catalog };
  })

  .get("/api/live/categories", async () => {
    const provider = api.getProvider(defaultProviderName()) as unknown as {
      liveCategoryList?: () => Promise<Array<{ id: string; name: string }>>;
    };
    if (typeof provider.liveCategoryList !== "function") {
      return { ok: true, provider: defaultProviderName(), results: [] };
    }
    try {
      return { ok: true, provider: defaultProviderName(), results: await provider.liveCategoryList() };
    } catch (error) {
      return jsonError(502, (error as Error).message);
    }
  })

  .get("/api/live/channels", async ({ query }) => {
    const provider = api.getProvider(defaultProviderName()) as unknown as {
      liveChannelList?: (
        categoryId?: string,
        page?: number,
        pageSize?: number,
      ) => Promise<Array<Record<string, unknown>>>;
    };
    if (typeof provider.liveChannelList !== "function") {
      return { ok: true, provider: defaultProviderName(), results: [] };
    }
    try {
      const results = await provider.liveChannelList(
        queryString(query.category),
        queryNumber(query.page) ?? 1,
        Math.max(1, Math.min(120, queryNumber(query.pageSize) ?? 90)),
      );
      return { ok: true, provider: defaultProviderName(), results };
    } catch (error) {
      return jsonError(502, (error as Error).message);
    }
  })

  .get("/api/trending", async ({ query }) => {
    const catalog = await getCatalogHome(queryString(query.provider) || undefined);
    return {
      ok: true,
      source: catalog.source,
      provider: catalog.provider,
      results: catalog.results,
      categories: catalog.categories,
    };
  })

  .get("/api/search", async ({ query }) => {
    const q = String(query.q || "").trim();
    const page = queryNumber(query.page) ?? 1;
    const type = String(query.type || "all");
    const genre = String(query.genre || "all");
    const year = String(query.year || "all");
    const provider = queryString(query.provider) || defaultProviderName();

    if (!q && type === "all" && genre === "all" && year === "all") {
      const catalog = await getCatalogHome(provider);
      return {
        ok: true,
        source: catalog.source,
        provider: catalog.provider,
        results: catalog.results,
        categories: catalog.categories,
      };
    }

    if (q) {
      try {
        let results = await searchCatalog(q, provider, page);
        if (type !== "all") results = results.filter((item) => item.media_type === type);
        if (genre !== "all") results = results.filter((item) => item.genres.includes(genre));
        if (year !== "all") results = results.filter((item) => item.year === Number(year));
        return { ok: true, source: "provider", provider, results };
      } catch (error) {
        console.warn("[dflix] búsqueda del provider falló:", (error as Error).message);
        return jsonError(502, (error as Error).message);
      }
    }

    return { ok: true, source: "provider", provider, results: [] };
  })

  .get("/api/movie/:id", async ({ params }) => {
    const id = Number(params.id);
    if (!Number.isFinite(id)) return jsonError(400, "ID de película no válido.");
    if (tmdbConfigured()) {
      try { return { ok: true, source: "tmdb", item: await getDetail("movie", id) }; }
      catch (e) { if (e instanceof TmdbError && e.status !== 404) throw e; }
    }
    return jsonError(404, "Película no encontrada.");
  })

  .get("/api/tv/:id", async ({ params }) => {
    const id = Number(params.id);
    if (!Number.isFinite(id)) return jsonError(400, "ID de serie no válido.");
    if (tmdbConfigured()) {
      try { return { ok: true, source: "tmdb", item: await getDetail("tv", id) }; }
      catch (e) { if (e instanceof TmdbError && e.status !== 404) throw e; }
    }
    return jsonError(404, "Serie no encontrada.");
  })

  .get("/api/tv/:id/season/:season", async ({ params }) => {
    const id = Number(params.id);
    const season = Number(params.season);
    if (!Number.isFinite(id) || !Number.isFinite(season)) return jsonError(400, "ID o temporada no válidos.");
    try {
      const episodes = await getSeasonEpisodes("tv", id, season);
      return { ok: true, source: "tmdb", season, episodes };
    } catch (e) {
      if (e instanceof TmdbError) return jsonError(e.status, e.message);
      throw e;
    }
  })

  .get("/api/:type/:id/videos", async ({ params }) => {
    const type = params.type === "movie" ? "movie" : "tv";
    const item = { id: Number(params.id), media_type: type, title: "", year: null } as any;
    return { ok: true, trailer: await getTrailerFor(item) };
  })

  .get("/api/:type/:id/images", async ({ params }) => {
    const type = params.type === "movie" ? "movie" : "tv";
    const item = { id: Number(params.id), media_type: type } as any;
    return { ok: true, logo: await getLogoFor(item) };
  })

  .get("/api/:type/:id/rating", async ({ params }) => {
    const type = params.type === "movie" ? "movie" : "tv";
    const item = { id: Number(params.id), media_type: type } as any;
    return { ok: true, rating: await getRatingFor(item) };
  })

  /* Respaldo de tráiler: si TMDB y el provider no tienen uno, se busca
     en YouTube desde el servidor y se devuelve un id reproducible. */
  .get("/api/youtube/trailer", async ({ query }) => {
    const q = queryString(query.q).trim();
    if (!q) return jsonError(400, "Falta la búsqueda del tráiler.");
    const trailer = await findYoutubeTrailer(q).catch(() => null);
    return { ok: true, trailer };
  })

  /* Proxy genérico a TMDB: /api/tmdb/trending/all/week -> TMDB /trending/all/week.
     El cliente (public/js/tmdb.js) lo usa para todo lo que antes pedía
     directo a api.themoviedb.org. La clave la añade el servidor. */
  .get("/api/tmdb/*", async ({ params, query }) => {
    const rest = (params as any)["*"] || "";
    if (!rest) return jsonError(400, "Falta la ruta de TMDB tras /api/tmdb/.");
    if (!tmdbConfigured()) {
      return jsonError(503, "TMDB_API_KEY no está configurada en el servidor. Ponla en el archivo .env y reinicia el servidor.");
    }
    const fwd: Record<string, string> = {};
    for (const [k, v] of Object.entries(query || {})) {
      if (k === "api_key") continue; // la clave del servidor manda
      if (v != null) fwd[k] = String(v);
    }
    try {
      const data = await tmdbFetch("/" + rest, fwd);
      return data;
    } catch (e) {
      if (e instanceof TmdbError) return jsonError(e.status, e.message);
      throw e;
    }
  })

  /* ------------------------- SSR ------------------------- */
  .get("/", async () => {
    if (homeHtmlCache && homeHtmlCache.expires > Date.now()) {
      return new Response(homeHtmlCache.html, {
        headers: { "content-type": MIME[".html"], "cache-control": "no-cache" },
      });
    }

    const { items, provider, categories } = await catalogForSsr();
    const hero = pickHero(items);
    // Las categorías viajan como ids: el catálogo ya lleva cada ficha
    // una sola vez. Así el HTML inicial pesa mucho menos.
    const categoryRefs = categories.map((category: any) => ({
      name: category.name,
      more_url: category.more_url || null,
      itemIds: (category.items || []).map((item: any) => String(item.id)),
    }));
    let html = await readIndex();
    html = homeMeta(html, hero[0] || null);
    html = injectSsr(html, {
      catalog: items,
      categories: categoryRefs,
      provider,
      heroIds: hero.map((h: any) => h.id),
      tmdbConfigured: tmdbConfigured(),
      source: provider ? "provider" : "none",
      generatedAt: new Date().toISOString(),
    });
    homeHtmlCache = { html, expires: Date.now() + HOME_HTML_TTL, provider };
    return new Response(html, { headers: { "content-type": MIME[".html"], "cache-control": "no-cache" } });
  })

  .get("/titulo/:type/:id", async ({ params }) => {
    const type = params.type === "movie" ? "movie" : params.type === "anime" ? "anime" : "tv";
    const id = Number(params.id);
    if (!Number.isFinite(id)) return jsonError(400, "ID de título no válido.");
    let item: any = null;
    if (tmdbConfigured()) {
      try {
        item = await getDetail(type === "movie" ? "movie" : "tv", id);
        if (type === "anime") item.media_type = "anime";
        // Episodios reales de la primera temporada (si es serie/anime).
        if (type !== "movie" && item.seasons) {
          try {
            const eps = await getSeasonEpisodes("tv", id, 1);
            item.episode_season = 1;
            item.episodes_list = eps.map((e: any) => ({ title: e.title, runtime: e.runtime, thumb: e.thumb }));
          } catch { /* sin episodios: el cliente numera por conteo */ }
        }
      } catch (e) {
        if (e instanceof TmdbError && e.status !== 404) throw e;
      }
    }
    if (!item) {
      return new Response(
        `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Título no encontrado · Dflix</title></head>` +
        `<body style="background:#0a0a0a;color:#fff;font-family:sans-serif;padding:40px">` +
        `<h1>Dflix</h1><p>Ese título no existe en el catálogo.</p>` +
        `<p><a href="/" style="color:#00d9a6">Volver al inicio</a></p></body></html>`,
        { status: 404, headers: { "content-type": MIME[".html"] } }
      );
    }
    const { items } = await catalogForSsr();
    let html = await readIndex();
    html = detailMeta(html, item);
    html = injectSsr(html, {
      catalog: items,
      detail: item,
      tmdbConfigured: tmdbConfigured(),
      source: "provider",
      generatedAt: new Date().toISOString(),
    });
    return new Response(html, { headers: { "content-type": MIME[".html"], "cache-control": "no-cache" } });
  })

  /* ------------------------- Estáticos ------------------------- */
  .get("/dashboard", async () => {
    return new Response(dashboardHtml as unknown as string, {
      headers: { "content-type": MIME[".html"], "cache-control": "no-store, max-age=0" },
    });
  })
  .get("/*", async ({ params }) => {
    const raw = (params as any)["*"] || "";
    const decoded = decodeURIComponent(raw);
    const safe = normalize(join(PUBLIC_DIR, decoded)).replace(/\\/g, "/");
    const root = normalize(PUBLIC_DIR).replace(/\\/g, "/");
    if (!safe.startsWith(root)) return new Response("No encontrado", { status: 404 });
    // /index.html también se compone con sus partials. Así el service worker,
    // los enlaces directos y la instalación PWA nunca reciben el esqueleto.
    if (decoded.replace(/^\/+/, "") === "index.html") {
      return new Response(await readIndex(), {
        headers: { "content-type": MIME[".html"], "cache-control": "no-cache" },
      });
    }
    let file = Bun.file(safe);
    if (await file.exists()) {
      const ext = extname(safe).toLowerCase();
      const headers: Record<string, string> = {
        "content-type": MIME[ext] || "application/octet-stream",
        // sw.js e index.html sin caché: así las actualizaciones llegan
        // en cuanto se despliegan. El resto, una hora.
        "cache-control": safe.endsWith("/sw.js")
          || safe.endsWith("/index.html")
          || safe.endsWith("/dashboard.html")
          ? "no-cache"
          : "public, max-age=3600",
      };
      return new Response(file, { headers });
    }
    return new Response("No encontrado", { status: 404 });
  });

export default app;

// Solo arranca el servidor cuando se ejecuta directo (`bun src/index.ts`).
// En Vercel la app se importa desde `api/index.ts` y ahí no debe escuchar.
if (import.meta.main) {
  app.listen({ port: PORT, hostname: HOST });
  console.log(`[dflix] servidor en http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT} · TMDB ${tmdbConfigured() ? "en vivo (clave del servidor)" : "sin clave: catálogo de prueba"}`);

  // Precalienta el home (provider + fichas TMDB) para que el primer usuario
  // no pague la descarga inicial completa del índice de TMDB.
  if (process.env.DFLIX_PREWARM !== "0") {
    setTimeout(() => {
      void getCatalogHome().catch(() => {});
    }, 800).unref?.();
  }
}
