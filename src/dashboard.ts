/**
 * Autor: Antonio Mirabal · Creado: 2026-12-08
 * Dflix · Telemetría del panel de control
 * ---------------------------------------
 * Este módulo guarda en memoria dos cosas que el resto de la API no
 * expone por sí sola:
 *
 *   1. Presencia de espectadores. El reproductor envía un latido cada
 *      10 s con el título, el modo de reproducción, el estado y la
 *      posición. El servidor lo limpia solo si deja de llegar (TTL).
 *   2. Métricas de consultas. Cada petición interesante de la API se
 *      cuenta, se cronometra y, si falla o tarda demasiado, se guarda
 *      en un pequeño historial reciente.
 *
 * No escribe nada en disco ni guarda datos personales más allá del
 * user-agent y una IP enmascarada. El panel se sirve en /dashboard.
 */
import { cpus, freemem, loadavg, totalmem } from "node:os";

const STARTED_AT = Date.now();
const SLOW_MS = Math.max(1_000, Number(process.env.DFLIX_DASHBOARD_SLOW_MS || 5_000));
const VIEWER_TTL_MS = Math.max(15_000, Number(process.env.DFLIX_PRESENCE_TTL || 90_000));
const INFLIGHT_TTL_MS = Math.max(
  60_000,
  Number(process.env.DFLIX_DASHBOARD_INFLIGHT_TTL || 10 * 60_000),
);
const MAX_VIEWERS = Math.max(10, Math.min(2_000, Number(process.env.DFLIX_PRESENCE_MAX || 300)));
const MAX_ROUTES = 80;
const MAX_EVENTS = 40;

type Data = Record<string, unknown>;

interface ViewerRecord {
  id: string;
  title: string;
  subtitle: string;
  provider: string;
  kind: string;
  mode: string;
  state: string;
  live: boolean;
  position: number;
  duration: number;
  quality: string;
  codec: string;
  serverId: string;
  screen: string;
  url: string;
  transcodeToken: string;
  command: string;
  stoppedAt: number;
  device: string;
  browser: string;
  os: string;
  ip: string;
  ua: string;
  startedAt: number;
  lastSeen: number;
}

interface InFlightRecord {
  started: number;
  at: number;
  method: string;
  path: string;
  search: string;
}

interface RouteStat {
  route: string;
  count: number;
  errors: number;
  slow: number;
  totalMs: number;
  maxMs: number;
  lastMs: number;
  lastStatus: number;
  lastAt: number;
  /** Query de la última petición, para poder abrir su detalle desde el panel. */
  lastSearch: string;
}

interface RequestEvent {
  at: string;
  method: string;
  path: string;
  search: string;
  status: number;
  durationMs: number;
  message: string;
}

const viewers = new Map<string, ViewerRecord>();
const inFlight = new Map<Request, InFlightRecord>();
const routes = new Map<string, RouteStat>();
const recentErrors: RequestEvent[] = [];
const recentSlow: Array<Omit<RequestEvent, "message">> = [];
let totalRequests = 0;
let totalErrors = 0;
let totalSlow = 0;

function text(value: unknown, max = 200): string {
  return String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function finite(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function maskIp(ip: string): string {
  const value = text(ip, 80);
  if (!value || value === "local") return "local";
  if (value.includes(":")) {
    // IPv6: se conservan los primeros grupos.
    return value.split(":").slice(0, 4).join(":") + "::";
  }
  const parts = value.split(".");
  return parts.length === 4 ? `${parts.slice(0, 3).join(".")}.x` : value;
}

/** Cliente real detrás del proxy inverso (Caddy/Nginx) o la propia conexión. */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return request.headers.get("cf-connecting-ip")
    || request.headers.get("x-real-ip")
    || "local";
}

/**
 * Convierte el user-agent en etiquetas legibles. No pretende ser un
 * parser completo: distingue móvil/tablet/TV/escritorio y los
 * navegadores habituales, que es lo que necesita el panel.
 */
function deviceFromUa(userAgent: string): { device: string; browser: string; os: string } {
  const ua = userAgent || "";
  const tv = /SmartTV|Smart-TV|GoogleTV|Android TV|AppleTV|tvOS|webOS|Tizen|Roku|CrKey|FireTV|BRAVIA|HbbTV/i.test(ua);
  const consoleDevice = /PlayStation|Xbox|Nintendo/i.test(ua);
  // iPadOS 13+ se presenta como «Macintosh … Mobile», sin la palabra iPad.
  const iPadDesktop = /Macintosh/i.test(ua) && /Mobile/i.test(ua);
  const tablet = /iPad|Tablet|PlayBook|Silk/i.test(ua)
    || iPadDesktop
    || (/Android/i.test(ua) && !/Mobile/i.test(ua));
  const mobile = /iPhone|iPod|Android.*Mobile|Windows Phone|IEMobile|Opera Mini|Mobile/i.test(ua)
    && !iPadDesktop;

  const device = consoleDevice
    ? "Consola"
    : tv
      ? "TV"
      : tablet
        ? "Tablet"
        : mobile
          ? "Móvil"
          : /Windows|Macintosh|Linux|CrOS/i.test(ua)
            ? "Escritorio"
            : "Desconocido";

  const browser = /Edg[A-Z]?\//i.test(ua)
    ? "Edge"
    : /OPR\/|Opera/i.test(ua)
      ? "Opera"
      : /SamsungBrowser/i.test(ua)
        ? "Samsung Internet"
        : /CriOS|Chrome\//i.test(ua)
          ? "Chrome"
          : /FxiOS|Firefox\//i.test(ua)
            ? "Firefox"
            : /Safari\//i.test(ua)
              ? "Safari"
              : "Otro";

  const os = iPadDesktop
    ? "iPadOS"
    : /iPhone|iPad|iPod/i.test(ua)
      ? "iOS"
      : /Android/i.test(ua)
        ? "Android"
        : /Windows/i.test(ua)
          ? "Windows"
          : /Macintosh|Mac OS X/i.test(ua)
            ? "macOS"
          : /CrOS/i.test(ua)
            ? "ChromeOS"
            : /tvOS|AppleTV/i.test(ua)
              ? "tvOS"
              : /webOS/i.test(ua)
                ? "webOS"
                : /Tizen/i.test(ua)
                  ? "Tizen"
                  : /Linux/i.test(ua)
                    ? "Linux"
                    : "Otro";

  return { device, browser, os };
}

/** Limpia espectadores que dejaron de enviar latidos. */
function pruneViewers(now = Date.now()): void {
  for (const [id, viewer] of viewers) {
    if (now - viewer.lastSeen > VIEWER_TTL_MS) viewers.delete(id);
  }
}

/**
 * Crea o actualiza un espectador con el latido del reproductor.
 * `closed: true` lo elimina inmediatamente.
 */
export function updateViewer(data: Data, request: Request): ViewerRecord | null {
  const id = text(data.id, 80);
  if (!id) return null;
  if (data.closed === true || data.closed === "true") {
    viewers.delete(id);
    return null;
  }

  const now = Date.now();
  const previous = viewers.get(id);
  const userAgent = text(request.headers.get("user-agent") || "", 320);
  const labels = deviceFromUa(userAgent);
  // Si el panel ya ordenó detener esta reproducción, se mantiene la
  // orden hasta que el reproductor envíe el cierre. Así el siguiente
  // latido vuelve a recibir stop y la URL no reaparece.
  const stopped = previous?.command === "stop";

  const viewer: ViewerRecord = {
    id,
    title: text(data.title, 180) || "Sin título",
    subtitle: text(data.subtitle, 180),
    provider: text(data.provider, 60) || "XuperTV",
    kind: text(data.kind, 20) || "movie",
    mode: text(data.mode, 30) || "direct",
    state: stopped
      ? "stopped"
      : ["playing", "paused", "buffering", "idle"].includes(String(data.state))
        ? String(data.state)
        : "playing",
    live: data.live === true,
    position: Math.max(0, finite(data.position)),
    duration: Math.max(0, finite(data.duration)),
    quality: text(data.quality, 30),
    codec: text(data.codec, 30),
    serverId: text(data.serverId, 160),
    screen: text(data.screen, 30),
    url: stopped ? "" : text(data.url, 1_500),
    transcodeToken: stopped
      ? (previous?.transcodeToken || "")
      : text(data.transcodeToken, 24),
    command: stopped ? "stop" : "",
    stoppedAt: previous?.stoppedAt || 0,
    device: labels.device,
    browser: labels.browser,
    os: labels.os,
    ip: maskIp(clientIp(request)),
    ua: userAgent,
    startedAt: previous?.startedAt || now,
    lastSeen: now,
  };

  if (!previous && viewers.size >= MAX_VIEWERS) {
    const oldest = Array.from(viewers.values()).sort((a, b) => a.lastSeen - b.lastSeen)[0];
    if (oldest) viewers.delete(oldest.id);
  }
  viewers.set(id, viewer);
  return viewer;
}

/** Elimina un espectador cuando el reproductor se cierra. */
export function removeViewer(id: unknown): void {
  const key = text(id, 80);
  if (key) viewers.delete(key);
}

/**
 * Ordena detener una reproducción desde el panel. La URL se borra en el
 * acto y el reproductor recibe `stop` en su siguiente latido (10 s).
 */
export function stopViewer(id: unknown): {
  stopped: boolean;
  id: string;
  title: string;
} {
  const key = text(id, 80);
  const viewer = key ? viewers.get(key) : null;
  if (!viewer) return { stopped: false, id: key, title: "" };
  viewer.command = "stop";
  viewer.state = "stopped";
  viewer.url = "";
  viewer.stoppedAt = Date.now();
  viewer.lastSeen = Date.now();
  return { stopped: true, id: key, title: viewer.title };
}

/** Foto de los espectadores activos para el dashboard. */
export function viewerSnapshot(): {
  count: number;
  playing: number;
  paused: number;
  list: Array<ViewerRecord & { ageMs: number; elapsedMs: number; percent: number }>;
} {
  pruneViewers();
  const now = Date.now();
  const list = Array.from(viewers.values())
    .sort((a, b) => b.lastSeen - a.lastSeen)
    .map((viewer) => ({
      ...viewer,
      ageMs: now - viewer.lastSeen,
      elapsedMs: now - viewer.startedAt,
      percent: viewer.duration > 0
        ? Math.max(0, Math.min(100, (viewer.position / viewer.duration) * 100))
        : 0,
    }));
  return {
    count: list.length,
    playing: list.filter((viewer) => viewer.state === "playing").length,
    paused: list.filter((viewer) => viewer.state === "paused").length,
    list,
  };
}

/** Decide si una ruta merece una fila en las métricas (se omiten medios y estáticos). */
function shouldTrack(pathname: string): boolean {
  if (!pathname) return false;
  if (pathname === "/" || pathname.startsWith("/titulo/")) return true;
  if (pathname === "/healthz" || pathname === "/dashboard" || pathname === "/dashboard.html") return false;
  if (pathname.startsWith("/api/dashboard") || pathname.startsWith("/api/presence")) return false;
  if (/\.(?:ts|m4s|mp4|m3u8|vtt|css|js|json|png|jpe?g|svg|webp|ico|woff2?)$/i.test(pathname)) return false;
  if (pathname.startsWith("/api/xuper/media/")
    || pathname.startsWith("/api/xuper/transcode/")
    || pathname.startsWith("/api/xuper/sub/")
    || pathname.startsWith("/api/proxy/")) return false;
  return pathname.startsWith("/api/");
}

/** Agrupa rutas dinámicas para que /api/pelicula/550 y /601 no sean filas distintas. */
function routeKey(method: string, pathname: string): string {
  const clean = pathname
    .replace(/\/[a-f0-9]{24}(?=\/|$)/gi, "/:token")
    .replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}(?=\/|$)/gi, "/:uuid")
    .replace(/\/\d{2,}(?=\/|$)/g, "/:n");
  return `${method} ${clean}`;
}

function pushEvent<T>(list: T[], value: T): void {
  list.unshift(value);
  if (list.length > MAX_EVENTS) list.length = MAX_EVENTS;
}

/** Marca el inicio de una petición (solo las rutas que interesan). */
export function beginRequest(request: Request): void {
  try {
    const url = new URL(request.url);
    if (!shouldTrack(url.pathname)) return;
    if (inFlight.size >= 2_000) return;
    inFlight.set(request, {
      started: performance.now(),
      at: Date.now(),
      method: request.method,
      path: url.pathname,
      search: url.search.slice(0, 600),
    });
  } catch {
    // Una URL malformada no debe romper la petición.
  }
}

/** Cierra la petición y actualiza contadores, errores y tiempos lentos. */
export function endRequest(request: Request, status = 200, message = ""): void {
  const entry = inFlight.get(request);
  if (!entry) return;
  inFlight.delete(request);

  const durationMs = Math.max(0, Math.round(performance.now() - entry.started));
  const route = routeKey(entry.method, entry.path);
  let stat = routes.get(route);
  if (!stat) {
    stat = {
      route,
      count: 0,
      errors: 0,
      slow: 0,
      totalMs: 0,
      maxMs: 0,
      lastMs: 0,
      lastStatus: status,
      lastAt: Date.now(),
      lastSearch: "",
    };
    routes.set(route, stat);
  }

  totalRequests++;
  stat.count++;
  stat.totalMs += durationMs;
  stat.maxMs = Math.max(stat.maxMs, durationMs);
  stat.lastMs = durationMs;
  stat.lastStatus = status;
  stat.lastAt = Date.now();
  stat.lastSearch = entry.search;

  if (status >= 400) {
    totalErrors++;
    stat.errors++;
    pushEvent(recentErrors, {
      at: new Date().toISOString(),
      method: entry.method,
      path: entry.path,
      search: entry.search,
      status,
      durationMs,
      message: text(message || `HTTP ${status}`, 240).replace(/https?:\/\/\S+/gi, "[url]"),
    });
  }
  if (durationMs >= SLOW_MS) {
    totalSlow++;
    stat.slow++;
    pushEvent(recentSlow, {
      at: new Date().toISOString(),
      method: entry.method,
      path: entry.path,
      search: entry.search,
      status,
      durationMs,
    });
  }

  if (routes.size > MAX_ROUTES) {
    const smallest = Array.from(routes.values()).sort((a, b) => a.count - b.count)[0];
    if (smallest) routes.delete(smallest.route);
  }
}

/** Registra una petición que terminó en error antes de que Elysia responda. */
export function failRequest(request: Request, status = 500, message = ""): void {
  endRequest(request, status, message);
}

function requestSnapshot() {
  const now = Date.now();
  for (const [request, entry] of inFlight) {
    if (now - entry.at > INFLIGHT_TTL_MS) inFlight.delete(request);
  }
  const inFlightList = Array.from(inFlight.values())
    .map((entry) => ({
      method: entry.method,
      path: entry.path,
      search: entry.search,
      elapsedMs: Math.max(0, Math.round(performance.now() - entry.started)),
      at: new Date(entry.at).toISOString(),
    }))
    .sort((a, b) => b.elapsedMs - a.elapsedMs);

  const routeList = Array.from(routes.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 30)
    .map((stat) => ({
      ...stat,
      avgMs: stat.count ? Math.round(stat.totalMs / stat.count) : 0,
      lastAt: new Date(stat.lastAt).toISOString(),
    }));

  return {
    total: totalRequests,
    errors: totalErrors,
    slow: totalSlow,
    inFlight: inFlightList.length,
    routes: routeList,
    recentErrors: recentErrors.slice(0, 25),
    recentSlow: recentSlow.slice(0, 25),
    inFlightList,
  };
}

/** Limpia el historial de métricas sin tocar las peticiones en curso. */
export function clearRequestMetrics(target: "all" | "errors" | "slow" = "all"): void {
  if (target === "errors") {
    recentErrors.length = 0;
    return;
  }
  if (target === "slow") {
    recentSlow.length = 0;
    return;
  }
  totalRequests = 0;
  totalErrors = 0;
  totalSlow = 0;
  routes.clear();
  recentErrors.length = 0;
  recentSlow.length = 0;
}

/** Datos completos del dashboard (sin provider/TMDB: eso lo añade la ruta). */
export function dashboardSnapshot() {
  const memory = process.memoryUsage();
  const load = loadavg();
  return {
    ok: true,
    at: new Date().toISOString(),
    startedAt: new Date(STARTED_AT).toISOString(),
    uptimeMs: Math.round(process.uptime() * 1000),
    process: {
      pid: process.pid,
      bun: Bun.version,
      platform: process.platform,
      arch: process.arch,
      node: process.version,
    },
    memory: {
      rss: memory.rss,
      heapUsed: memory.heapUsed,
      heapTotal: memory.heapTotal,
      external: memory.external,
    },
    system: {
      cpus: cpus().length,
      load1: load[0] || 0,
      load5: load[1] || 0,
      load15: load[2] || 0,
      totalMem: totalmem(),
      freeMem: freemem(),
    },
    requests: requestSnapshot(),
    viewers: viewerSnapshot(),
  };
}
