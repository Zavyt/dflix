/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Provider SoloLatino
 * ---------------------------
 * Traducción de SoloLatinoProvider.java (v1.7.252).
 *
 * Se conservan:
 *   - `https://sololatino.net`, logo e idioma `es`.
 *   - Los selectores de home, tarjetas, detalle, temporadas y episodios.
 *   - El formato de id de temporada `"url@temporada"`.
 *   - Los endpoints `/api/player-url` y `/api/player-url/<modelo>/<id>`.
 *   - El reto PoW y el descifrado AES de los embeds.
 *
 * El APK resolvía Cloudflare con un WebView (`WebViewResolver`). En Bun no
 * hay WebView: si la respuesta es un challenge se lanza un error explícito
 * en lugar de devolver datos falsos.
 */
import type { CheerioAPI } from "cheerio";
import type { Element } from "domhandler";
import { createDecipheriv, createHash } from "node:crypto";
import {
  Category,
  Episode,
  Genre,
  Movie,
  People,
  Season,
  TvShow,
  Video,
  VideoServer,
  type VideoType,
} from "../models";
import { absoluteUrl, getCookieHeader, httpText, loadHtml } from "../core/http";
import {
  BROWSER_USER_AGENT,
  browserHtml,
  resolveMediaFromDetail,
} from "../core/browser";
import { capitalize, matchGroup, substringAfter, substringBefore } from "../core/utils";
import { BaseProvider, type SearchResult } from "./base";
import { extractors } from "../extractors";

const BASE_URL = "https://sololatino.net";
const USER_AGENT = BROWSER_USER_AGENT;

const ACCEPT_HTML = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
const ACCEPT_LANGUAGE = "es-ES,es;q=0.9,en;q=0.8";
const PLAYER_TIMEOUT = Math.max(8_000, Number(process.env.DFLIX_PLAYER_TIMEOUT || 25_000));
/** Tiempo que se comparte un enlace ya resuelto entre varios usuarios. */
const VIDEO_CACHE_TTL = Math.max(30_000, Number(process.env.DFLIX_VIDEO_TTL || 180_000));

const GENRES: Array<[string, string]> = [
  ["accion", "Acción"],
  ["action-adventure", "Action & Adventure"],
  ["animacion", "Animación"],
  ["aventura", "Aventura"],
  ["belica", "Bélica"],
  ["ciencia-ficcion", "Ciencia Ficción"],
  ["comedia", "Comedia"],
  ["crimen", "Crimen"],
  ["disney", "Disney"],
  ["documental", "Documental"],
  ["drama", "Drama"],
  ["familia", "Familia"],
  ["fantasia", "Fantasía"],
  ["hbo", "HBO"],
  ["historia", "Historia"],
  ["kids", "Kids"],
  ["misterio", "Misterio"],
  ["musica", "Música"],
  ["romance", "Romance"],
  ["sci-fi-fantasy", "Sci-Fi & Fantasy"],
  ["soap", "Soap"],
  ["suspense", "Suspense"],
  ["talk", "Talk"],
  ["terror", "Terror"],
  ["war-politics", "War & Politics"],
  ["western", "Western"],
];

/** Error específico para distinguir Cloudflare de un fallo de red normal. */
export class SoloLatinoChallengeError extends Error {
  constructor(url: string) {
    super(
      `SoloLatino: Cloudflare challenge detectado en ${url}. ` +
        "El APK lo resolvía con WebView; en Bun no está disponible.",
    );
    this.name = "SoloLatinoChallengeError";
  }
}

type Root = CheerioAPI | Element;

function isDocumentRoot(root: Root): root is CheerioAPI {
  return typeof (root as CheerioAPI).root === "function";
}

function select($: CheerioAPI, root: Root, selector: string): Element[] {
  return (isDocumentRoot(root)
    ? root(selector).toArray()
    : $(root).find(selector).toArray()) as Element[];
}

function first($: CheerioAPI, root: Root, selector: string): Element | null {
  return select($, root, selector)[0] ?? null;
}

function attr(element: Element | null, name: string): string {
  return element?.attribs?.[name]?.trim() ?? "";
}

function textOf($: CheerioAPI, element: Element | null): string {
  return element ? $(element).text().trim() : "";
}

function absolute(value: string): string {
  return value ? absoluteUrl(value, BASE_URL) : "";
}

function titleCase(value: string): string {
  return capitalize(value.replaceAll("-", " "));
}

function audioLabel(value: string): string {
  switch (value.toUpperCase()) {
    case "LAT": return "[LAT]";
    case "ESP": return "[CAST]";
    case "JAP": return "[JAP]";
    case "SUB": return "[SUB]";
    default: return "";
  }
}

interface PlayerResponse {
  url?: string;
  type?: string;
}

interface EmbedItem {
  video_language?: string;
  sortedEmbeds?: Array<{ servername?: string; link?: string }> | null;
}

export class SoloLatinoProvider extends BaseProvider {
  readonly name = "SoloLatino";
  readonly baseUrl = BASE_URL;
  readonly logo = `${BASE_URL}/images/logo.png`;
  readonly language = "es";
  readonly support = { movies: true, tvShows: true };

  /** Caché breve de vídeos resueltos por navegador para no abrir páginas de más. */
  private readonly mediaCache = new Map<string, { url: string; expires: number }>();
  /** Caché breve del vídeo resuelto por el player (compartida entre usuarios). */
  private readonly videoCache = new Map<string, { video: Video; expires: number }>();
  /** Peticiones de vídeo en curso: evita duplicar trabajo con varios usuarios. */
  private readonly videoInflight = new Map<string, Promise<Video>>();
  /** Relaciona cada player con la ficha desde la que se abrió. */
  private readonly playerPages = new Map<string, string>();

  /* ------------------------------- HTTP ------------------------------- */

  private headers(referer = `${BASE_URL}/`): Record<string, string> {
    return {
      "User-Agent": USER_AGENT,
      "Accept": ACCEPT_HTML,
      "Accept-Language": ACCEPT_LANGUAGE,
      "Referer": referer,
    };
  }

  private isChallenge(html: string, _finalUrl: string): boolean {
    const sample = html.slice(0, 8000);
    return /just a moment|cf-chl|attention required|enable javascript and cookies|cf_chl_opt/i.test(sample);
  }

  /** Equivale a SoloLatinoProvider.httpGet/fetchDirect. */
  async httpGet(url: string, referer?: string): Promise<string> {
    const target = absolute(url);
    const ref = referer ?? `${BASE_URL}/`;
    const response = await httpText(target, {
      headers: this.headers(ref),
    });

    if (this.isChallenge(response.body, response.url || target)) {
      // Igual que el WebView del APK: se resuelve con un navegador real.
      try {
        return await browserHtml(target, ref);
      } catch {
        throw new SoloLatinoChallengeError(target);
      }
    }
    if (!response.ok) {
      throw new Error(`SoloLatino HTTP ${response.status} en ${target}`);
    }
    return response.body;
  }

  private async getPage(url: string): Promise<CheerioAPI> {
    return loadHtml(await this.httpGet(url));
  }

  /* ------------------------------ Home -------------------------------- */

  async getHome(): Promise<Category[]> {
    const categories: Category[] = [];
    try {
      const $ = await this.getPage(this.baseUrl);
      const featured = this.parseBannerShows($).slice(0, 12);
      if (featured.length) categories.push(new Category({ name: "", list: featured }));

      for (const section of $("section").toArray()) {
        const title = textOf($, first($, section, ".section-title"));
        if (!title) continue;
        const mixed = this.parseMixed($, section);
        if (mixed.length) {
          // El provider ofrece "Ver todo" en la cabecera de sus secciones.
          // Se conserva para que Dflix pueda ampliar la misma sección.
          const moreLink = select($, section, "a").find((anchor) =>
            /ver todo|ver todos|ver más|ver mas/i.test(textOf($, anchor)),
          );
          const moreUrl = moreLink ? absolute(attr(moreLink, "href")) : null;
          categories.push(
            new Category({ name: title, list: mixed.slice(0, 12), moreUrl }),
          );
        }
      }
    } catch {
      return categories;
    }
    return categories;
  }

  /** Equivale a SoloLatinoProvider.parseMixed. */
  parseMixed($: CheerioAPI, root: Root): Array<Movie | TvShow> {
    const shows: Array<Movie | TvShow> = [];

    for (const card of select($, root, "div.card")) {
      let anchor = first($, card, "a");
      if (!anchor) {
        let parent = (card as any).parent as Element | null;
        while (parent && (parent as any).name !== "a") {
          parent = (parent as any).parent as Element | null;
        }
        anchor = parent;
      }

      const href = absolute(attr(anchor, "href"));
      if (!href) continue;

      const image = first($, card, "img.card__poster");
      let poster = attr(image, "src");
      if (!poster) poster = attr(image, "data-src");
      if (!poster) poster = attr(image, "data-srcset");
      if (!poster) poster = attr(image, "srcset");
      poster = poster.split(/\s+/)[0];
      if (poster && !poster.startsWith("http") && !poster.startsWith("data:")) {
        poster = `${BASE_URL}${poster.startsWith("/") ? "" : "/"}${poster}`;
      }
      const title = textOf($, first($, card, ".card__title"));
      const year = textOf($, first($, card, ".card__year")) || null;

      if (first($, card, ".badge-movie") || href.includes("/pelicula/")) {
        shows.push(new Movie({ id: href, title, released: year, poster: poster || null }));
      } else {
        shows.push(new TvShow({ id: href, title, released: year, poster: poster || null }));
      }
    }
    return shows;
  }

  /** Equivale a SoloLatinoProvider.parseBannerShows. */
  parseBannerShows($: CheerioAPI): Array<Movie | TvShow> {
    const shows: Array<Movie | TvShow> = [];

    for (const slide of $(".hero__slide").toArray()) {
      const anchor = first($, slide, "a.btn-accent");
      const href = absolute(attr(anchor, "href"));
      if (!href) continue;

      // El banner puede venir en data-bg (carga diferida) o dentro del
      // style como url('...') / url("..."). Se aceptan ambos formatos.
      const bgEl = first($, slide, ".hero__bg");
      let banner = attr(bgEl, "data-bg") || null;
      if (!banner) {
        const style = attr(bgEl, "style");
        const match = /url\(\s*(['"]?)(.*?)\1\s*\)/.exec(style);
        banner = match && match[2] ? match[2] : null;
      }
      if (banner && !/^https?:\/\//i.test(banner) && !banner.startsWith("data:")) {
        banner = `${BASE_URL}${banner.startsWith("/") ? "" : "/"}${banner}`;
      }

      let title = attr(first($, slide, ".hero__logo-img"), "alt");
      if (!title) {
        title = textOf($, first($, slide, ".hero__content p.font-display"));
      }

      const yearText = textOf($, first($, slide, "div.flex.items-center span"));
      const year = /^\d{4}$/.test(yearText) ? yearText : null;
      const overview = textOf($, first($, slide, ".text-sm.leading-relaxed.line-clamp-4")) || null;

      if (href.includes("/pelicula/")) {
        shows.push(new Movie({ id: href, title, overview, released: year, banner }));
      } else {
        shows.push(new TvShow({ id: href, title, overview, released: year, banner }));
      }
    }
    return shows;
  }

  private parseMovies($: CheerioAPI, root: Root): Movie[] {
    return this.parseMixed($, root).filter((show): show is Movie => show instanceof Movie);
  }

  private parseTvShows($: CheerioAPI, root: Root): TvShow[] {
    return this.parseMixed($, root).filter((show): show is TvShow => show instanceof TvShow);
  }

  /* ---------------------------- Búsquedas ----------------------------- */

  async search(query: string, page = 1): Promise<SearchResult[]> {
    if (!query.trim()) {
      return GENRES.map(([id, name]) => new Genre({ id, name }));
    }

    try {
      const url = `${this.baseUrl}/buscar?q=${encodeURIComponent(query)}${page > 1 ? `&page=${page}` : ""}`;
      const $ = await this.getPage(url);
      return this.parseMixed($, $);
    } catch {
      return [];
    }
  }

  async getMovies(page = 1): Promise<Movie[]> {
    try {
      const url = `${this.baseUrl}/peliculas${page > 1 ? `?page=${page}` : ""}`;
      const $ = await this.getPage(url);
      return this.parseMovies($, $);
    } catch {
      return [];
    }
  }

  async getTvShows(page = 1): Promise<TvShow[]> {
    try {
      const url = `${this.baseUrl}/series${page > 1 ? `?page=${page}` : ""}`;
      const $ = await this.getPage(url);
      return this.parseTvShows($, $);
    } catch {
      return [];
    }
  }

  async getAnimes(page = 1): Promise<Array<Movie | TvShow>> {
    try {
      const url = `${this.baseUrl}/animes${page > 1 ? `?page=${page}` : ""}`;
      const $ = await this.getPage(url);
      return this.parseMixed($, $);
    } catch {
      return [];
    }
  }

  async getGenre(genre: string, page = 1): Promise<Genre> {
    const name = titleCase(genre);
    try {
      const url = `${this.baseUrl}/genero/${genre}${page > 1 ? `?page=${page}` : ""}`;
      const $ = await this.getPage(url);
      return new Genre({ id: genre, name, shows: this.parseMixed($, $) });
    } catch {
      return new Genre({ id: genre, name, shows: [] });
    }
  }

  /** Amplía una sección del home usando su enlace "Ver todo". */
  async getCollection(url: string, page = 1): Promise<Array<Movie | TvShow>> {
    const target = absolute(url);
    // Solo se aceptan enlaces del propio provider (evita SSRF).
    if (!target.startsWith(`${this.baseUrl}/`) && target !== this.baseUrl) {
      throw new Error("SoloLatino: colección fuera del dominio del provider.");
    }
    const path = new URL(target).pathname;
    // Se usan las funciones específicas del provider cuando existen.
    if (path === "/peliculas") return this.getMovies(page);
    if (path === "/series") return this.getTvShows(page);
    if (path === "/animes") return this.getAnimes(page);
    const genreMatch = /^\/genero\/([^/]+)\/?$/.exec(path);
    if (genreMatch) return (await this.getGenre(genreMatch[1], page)).shows as Array<Movie | TvShow>;

    let pageUrl = target;
    if (page > 1) {
      pageUrl += `${pageUrl.includes("?") ? "&" : "?"}page=${page}`;
    }
    const $ = await this.getPage(pageUrl);
    return this.parseMixed($, $);
  }

  /* ---------------------------- Detalles ------------------------------ */

  async getMovie(id: string): Promise<Movie> {
    const pageUrl = absolute(id);
    const $ = await this.getPage(pageUrl);

    const title =
      textOf($, first($, $, "h1")) ||
      textOf($, first($, $, "nav[aria-label=breadcrumb] span:last-child"));

    let poster = attr(
      first($, $, "div.-mt-28 img, div.flex-shrink-0.mx-auto img, img.card__poster"),
      "src",
    );

    const overview =
      textOf($, first($, $, ".description")) ||
      textOf($, first($, $, ".storyline")) ||
      textOf($, first($, $, "p.leading-relaxed")) ||
      textOf($, first($, $, "p.text-sm"));

    const style = attr(first($, $, ".hero__bg, .detail-hero__bg"), "style");
    const banner = style.includes("url('")
      ? substringBefore(substringAfter(style, "url('"), "')")
      : null;

    const ratingText = textOf($, first($, $, ".rating-badge--tmdb"));
    const rating = ratingText ? Number.parseFloat(matchGroup(ratingText, /(\d+\.?\d*)/) ?? "") : null;

    let runtime: number | null = null;
    for (const span of $("div.flex.flex-wrap.items-center.gap-4.text-sm.mb-5 span").toArray()) {
      const value = textOf($, span);
      if (!/hls|manifest/i.test(value)) continue;
      const hours = Number.parseInt(matchGroup(value, /(\d+)h/) ?? "0", 10) || 0;
      const minutes = Number.parseInt(matchGroup(value, /(\d+)m/) ?? "0", 10) || 0;
      runtime = hours || minutes ? hours * 60 + minutes : null;
      break;
    }

    const released =
      textOf($, first($, $, "span.date")) ||
      textOf($, first($, $, ".card__year")) ||
      null;

    const trailerId = attr(first($, $, "button[data-trailer]"), "data-trailer");
    const trailer = trailerId ? `https://www.youtube.com/watch?v=${trailerId}` : null;

    const genres = $("div.flex-1.min-w-0 a[href*=/genero/]").toArray().map(
      (element) => new Genre({ id: "", name: textOf($, element) }),
    );

    const cast = $("div.cast-card").toArray().map((element) => {
      const anchor = first($, element, "a");
      const image = first($, element, "img");
      return new People({
        id: attr(anchor, "href"),
        name: textOf($, first($, element, "p.font-semibold")),
        image: attr(image, "src") || null,
      });
    });

    const recommendations: Movie[] = [];
    for (const element of $("div.card, article.card").toArray()) {
      const anchor = first($, element, "a");
      const image = first($, element, "img");
      if (!anchor || !image) continue;
      const recommendationId = absolute(attr(anchor, "href"));
      if (!recommendationId) continue;
      let recommendationPoster = attr(image, "src") || attr(image, "data-srcset");
      recommendationPoster = absolute(recommendationPoster);
      recommendations.push(
        new Movie({
          id: recommendationId,
          title: attr(image, "alt"),
          poster: recommendationPoster || null,
        }),
      );
    }

    poster = absolute(poster);

    return new Movie({
      id: pageUrl,
      title,
      overview: overview || null,
      released,
      runtime,
      trailer,
      rating: Number.isFinite(rating as number) ? rating : null,
      poster: poster || null,
      banner,
      genres,
      cast,
      recommendations,
    });
  }

  async getTvShow(id: string): Promise<TvShow> {
    const pageUrl = absolute(id);
    const $ = await this.getPage(pageUrl);

    const title =
      textOf($, first($, $, "h1")) ||
      textOf($, first($, $, "nav[aria-label=breadcrumb] span:last-child"));

    let poster = attr(
      first($, $, "div.-mt-28 img, div.flex-shrink-0.mx-auto img, img.card__poster"),
      "src",
    );

    const overview =
      textOf($, first($, $, ".description")) ||
      textOf($, first($, $, ".storyline")) ||
      textOf($, first($, $, "p.leading-relaxed")) ||
      textOf($, first($, $, "p.text-sm"));

    const seasons: Season[] = [];
    for (const panel of $("div[data-season-panel]").toArray()) {
      const number = Number.parseInt(attr(panel, "data-season-panel"), 10) || 0;
      if (number === 0) continue;
      seasons.push(
        new Season({
          id: `${pageUrl}@${number}`,
          number,
          title: `Temporada ${number}`,
        }),
      );
    }
    seasons.sort((a, b) => a.number - b.number);

    const style = attr(first($, $, ".hero__bg, .detail-hero__bg"), "style");
    const banner = style.includes("url('")
      ? substringBefore(substringAfter(style, "url('"), "')")
      : null;

    const ratingText = textOf($, first($, $, ".rating-badge--tmdb"));
    const rating = ratingText ? Number.parseFloat(matchGroup(ratingText, /(\d+\.?\d*)/) ?? "") : null;

    const released = matchGroup($.root().text(), /\d{4}/);
    const trailerId = attr(first($, $, "button[data-trailer]"), "data-trailer");
    const trailer = trailerId ? `https://www.youtube.com/watch?v=${trailerId}` : null;

    const genres = $("div.flex-1.min-w-0 a[href*=/genero/]").toArray().map(
      (element) => new Genre({ id: "", name: textOf($, element) }),
    );

    const cast = $("div.cast-card, div.sbox.srepart div.person").toArray().map((element) => {
      const anchor = first($, element, "a");
      const image = first($, element, "img");
      return new People({
        id: attr(anchor, "href"),
        name: textOf($, first($, element, "p.font-semibold, .name a")),
        image: attr(image, "src") || null,
      });
    });

    const recommendations: TvShow[] = [];
    for (const element of $("div.card, article.card").toArray()) {
      const anchor = first($, element, "a");
      const image = first($, element, "img");
      if (!anchor || !image) continue;
      const recommendationId = absolute(attr(anchor, "href"));
      if (!recommendationId) continue;
      let recommendationPoster = attr(image, "src") || attr(image, "data-srcset");
      recommendationPoster = absolute(recommendationPoster);
      recommendations.push(
        new TvShow({
          id: recommendationId,
          title: attr(image, "alt"),
          poster: recommendationPoster || null,
        }),
      );
    }

    poster = absolute(poster);

    return new TvShow({
      id: pageUrl,
      title,
      overview: overview || null,
      released,
      trailer,
      rating: Number.isFinite(rating as number) ? rating : null,
      poster: poster || null,
      banner,
      seasons,
      genres,
      cast,
      recommendations,
    });
  }

  async getEpisodesBySeason(id: string, season?: number): Promise<Episode[]> {
    try {
      const pageUrl = substringBefore(id, "@");
      const seasonValue = id.includes("@")
        ? substringAfter(id, "@")
        : String(season ?? 1);
      const $ = await this.getPage(pageUrl);

      const panel = first($, $, `div[data-season-panel="${seasonValue}"]`);
      if (!panel) return [];

      const episodes: Episode[] = [];
      for (const item of select($, panel, "a.ep-item")) {
        const numberText = textOf($, first($, item, "p.ep-num"));
        const number = Number.parseInt(numberText.replace(/\D/g, ""), 10) || 0;
        const title =
          textOf($, first($, item, "p.leading-tight")) ||
          `Episodio ${number}`;
        const overview =
          textOf($, first($, item, "p.text-xs.line-clamp-2")) ||
          textOf($, first($, item, "p[style*='color:#5050a0']"));

        episodes.push(
          new Episode({
            id: attr(item, "href"),
            number,
            title,
            overview: overview || null,
            poster: attr(first($, item, "img.ep-thumb"), "src") || null,
          }),
        );
      }
      return episodes;
    } catch {
      return [];
    }
  }

  /* ---------------------------- Servidores ----------------------------- */

  async getServers(id: string, _type: VideoType): Promise<VideoServer[]> {
    const pageUrl = absolute(id);
    let $: CheerioAPI;
    try {
      $ = await this.getPage(pageUrl);
    } catch {
      return [];
    }

    const html = $.html();
    const csrf = this.csrfToken($, html);
    const servers: VideoServer[] = [];
    const seen = new Set<string>();

    // Algunos detalles incluyen URLs directas.
    for (const element of $("[data-server-url]").toArray()) {
      const url = absolute(attr(element, "data-server-url"));
      if (url) this.addServer(servers, seen, { id: url, name: "SoloLatino", src: url });
    }
    if (servers.length) return servers;

    // Botones con token de player.
    const seenTokens = new Set<string>();
    for (const element of $("[data-player-token]").toArray()) {
      if (/premium/i.test(textOf($, element))) continue;
      const token = attr(element, "data-player-token");
      if (!token || seenTokens.has(token)) continue;
      seenTokens.add(token);

      const group = attr(element, "data-lang-group") ||
        attr($(element).closest("[data-lang-group]").get(0) as Element | null, "data-lang-group");
      const lang = attr(element, "data-lang") ||
        attr(element, "data-language") ||
        attr(element, "data-idioma");
      const audio = this.audioFromGroup(group) || audioLabel(lang);
      const name = `${textOf($, element)} ${audio}`.trim() || "SoloLatino";

      await this.resolvePlayerToken(token, pageUrl, name, csrf, servers, seen);
    }

    // Botones con modelo e id de player.
    const seenModels = new Set<string>();
    for (const element of $("[data-player-model][data-player-id]").toArray()) {
      if (/premium/i.test(textOf($, element))) continue;
      const model = attr(element, "data-player-model");
      const playerId = attr(element, "data-player-id");
      const key = `${model}:${playerId}`;
      if (!model || !playerId || seenModels.has(key)) continue;
      seenModels.add(key);

      const name = textOf($, element) || "SoloLatino";
      await this.resolvePlayerModel(model, playerId, pageUrl, name, servers, seen);
    }

    // Último recurso: resolver el primer servidor con un navegador real.
    if (servers.length === 0) {
      const direct = await this.resolveWithBrowser(pageUrl).catch(() => null);
      if (direct) {
        servers.push(
          new VideoServer({
            id: direct,
            name: "SoloLatino",
            src: direct,
            video: this.videoFromBrowser(direct, pageUrl),
          }),
        );
      }
    }

    return servers;
  }

  private audioFromGroup(value: string): string {
    switch (value.trim().toLowerCase()) {
      case "mx":
      case "lat":
      case "latino":
      case "419":
      case "es-419":
      case "es-mx":
        return "[LAT]";
      case "es":
      case "esp":
      case "cast":
      case "castellano":
        return "[CAST]";
      case "sub":
      case "vose":
      case "en":
      case "eng":
        return "[SUB]";
      default:
        return "";
    }
  }

  private csrfToken($: CheerioAPI, html: string): string {
    const meta = attr(first($, $, 'meta[name="csrf-token"]'), "content");
    if (meta) return meta;

    for (const part of getCookieHeader(this.baseUrl).split(";")) {
      const [name, value] = part.trim().split("=");
      if (name === "XSRF-TOKEN" && value) return decodeURIComponent(value);
    }
    void html;
    return "";
  }

  private apiHeaders(pageUrl: string, csrf: string, json = false): Record<string, string> {
    const headers: Record<string, string> = {
      "User-Agent": USER_AGENT,
      "Referer": pageUrl,
      "Origin": this.baseUrl,
      "X-Requested-With": "XMLHttpRequest",
      "Accept": json ? "application/json" : ACCEPT_HTML,
      "Accept-Language": ACCEPT_LANGUAGE,
    };
    if (csrf) {
      headers["X-CSRF-TOKEN"] = csrf;
      headers["X-XSRF-TOKEN"] = csrf;
    }
    return headers;
  }

  /**
   * Cabecera dinámica del reproductor actual:
   * SHA-256(token + minuto + "sololatino_render_shield_2026")[0..16].
   */
  private renderShield(token: string): string {
    return createHash("sha256")
      .update(`${token}:${Math.floor(Date.now() / 60_000)}:sololatino_render_shield_2026`, "utf8")
      .digest("hex")
      .slice(0, 16);
  }

  private async refreshCsrf(): Promise<string> {
    try {
      await httpText(`${this.baseUrl}/sanctum/csrf-cookie`, {
        headers: this.headers(`${this.baseUrl}/`),
      });
    } catch {
      // Se continúa con la cookie existente.
    }
    for (const part of getCookieHeader(this.baseUrl).split(";")) {
      const [name, value] = part.trim().split("=");
      if (name === "XSRF-TOKEN" && value) return decodeURIComponent(value);
    }
    return "";
  }

  private async postPlayerToken(
    token: string,
    pageUrl: string,
    csrf: string,
  ): Promise<PlayerResponse | null> {
    const render = this.renderShield(token);
    const perform = async (tokenCsrf: string) => httpText(`${this.baseUrl}/api/player-url`, {
      method: "POST",
      body: JSON.stringify({ t: token }),
      headers: {
        ...this.apiHeaders(pageUrl, tokenCsrf, true),
        "Content-Type": "application/json",
        "X-SL-Render": render,
      },
    });

    // El JS actual llama primero a /sanctum/csrf-cookie en métodos no GET.
    const refreshedCsrf = (await this.refreshCsrf()) || csrf;
    let response = await perform(refreshedCsrf);
    if (response.status === 419 || response.status === 403) {
      const retryCsrf = (await this.refreshCsrf()) || refreshedCsrf;
      response = await perform(retryCsrf);
    }
    if (!response.ok) return null;

    try {
      return JSON.parse(response.body) as PlayerResponse;
    } catch {
      return null;
    }
  }

  private async resolvePlayerToken(
    token: string,
    pageUrl: string,
    name: string,
    csrf: string,
    servers: VideoServer[],
    seen: Set<string>,
  ): Promise<void> {
    try {
      const data = await this.postPlayerToken(token, pageUrl, csrf);
      if (!data?.url) return;
      const url = absolute(data.url);

      if (data.type === "mp4") {
        this.addServer(servers, seen, {
          id: url,
          name,
          src: url,
          video: new Video({
            source: url,
            headers: { "Referer": `${this.baseUrl}/`, "User-Agent": USER_AGENT },
          }),
        });
        return;
      }

      for (const server of await this.processIframe(url, pageUrl)) {
        this.addServer(servers, seen, server);
      }
    } catch {
      // Se ignora un token que ya no responde, como el APK.
    }
  }

  private async resolvePlayerModel(
    model: string,
    playerId: string,
    pageUrl: string,
    name: string,
    servers: VideoServer[],
    seen: Set<string>,
  ): Promise<void> {
    try {
      const response = await httpText(
        `${this.baseUrl}/api/player-url/${encodeURIComponent(model)}/${encodeURIComponent(playerId)}`,
        { headers: this.apiHeaders(pageUrl, "") },
      );
      if (!response.ok) return;

      const data = JSON.parse(response.body) as PlayerResponse;
      if (!data.url) return;
      const url = absolute(data.url);

      for (const server of await this.processIframe(url, pageUrl)) {
        this.addServer(servers, seen, {
          ...server,
          name: server.name || name,
        });
      }
    } catch {
      // Sin servidor para este modelo.
    }
  }

  private addServer(
    servers: VideoServer[],
    seen: Set<string>,
    server: VideoServerInitLike,
  ): void {
    const normalized = server instanceof VideoServer
      ? server
      : new VideoServer(server);
    const key = normalized.id || normalized.src;
    if (!key || seen.has(key)) return;
    seen.add(key);
    servers.push(normalized);
  }

  /* ----------------------------- Iframe ------------------------------- */

  async processIframe(url: string, referer: string): Promise<VideoServer[]> {
    let $: CheerioAPI;
    try {
      $ = loadHtml(await this.httpGet(url, referer));
    } catch {
      return [];
    }

    const html = $.html();
    const servers: VideoServer[] = [];
    const seen = new Set<string>();

    const key = this.solvePowFromPage(html);

    const dataLink = matchGroup(html, /dataLink\s*=\s*(\[[\s\S]*?\]);/);
    if (dataLink) {
      try {
        const items = JSON.parse(dataLink) as EmbedItem[];
        for (const item of items) {
          const language = audioLabel(item.video_language ?? "");
          for (const embed of item.sortedEmbeds ?? []) {
            if ((embed.servername ?? "").toLowerCase() === "download") continue;
            const link = embed.link ?? "";
            if (!link) continue;

            let decrypted: string | null = null;
            if (link.includes(".") && link.split(".").length === 3) {
              decrypted = this.decodeBase64Link(link);
            } else if (key) {
              decrypted = this.decryptAes(link, key);
            }
            if (!decrypted) continue;

            const source = absolute(decrypted);
            const name = `${embed.servername ?? "Player"} ${language}`.trim();
            this.addServer(servers, seen, { id: source, name, src: source });
          }
        }
      } catch {
        // Se mantiene el fallback de iframe/legacy.
      }
    }

    // Enlaces legacy go_to_playerVast.
    for (const element of $(".ODDIV .OD_1 li[onclick]").toArray()) {
      const onclick = attr(element, "onclick");
      const link = matchGroup(onclick, /go_to_playerVast\(\s*'([^']+)'/);
      if (!link) continue;
      const name = textOf($, first($, element, "span"));
      if (/^(1fichier|download)$/i.test(name)) continue;
      this.addServer(servers, seen, { id: absolute(link), name, src: absolute(link) });
    }

    const iframe = attr(first($, $, "iframe"), "src");
    if (iframe) {
      const source = absolute(iframe);
      if (source && !seen.has(source)) {
        const host = substringBefore(
          substringAfter(source, "//").replace(/^www\./i, ""),
          ".",
        );
        const name = titleCase(host);
        this.addServer(servers, seen, { id: source, name, src: source });
      }
    }

    // Reproductor embed69 actual: servidores resueltos por /s.php.
    for (const server of await this.resolveEmbed69Servers(url, html, referer)) {
      this.addServer(servers, seen, server);
    }

    return servers;
  }

  /** Servidores del reproductor embed69 actual (`const _t` + `/s.php`). */
  private async resolveEmbed69Servers(
    playerUrl: string,
    html: string,
    pageUrl: string,
  ): Promise<VideoServer[]> {
    const token = matchGroup(html, /const\s+_t\s*=\s*'([^']+)'/);
    if (!token) return [];

    this.playerPages.set(playerUrl.split("#")[0], pageUrl);

    let origin = "";
    try {
      origin = new URL(playerUrl).origin;
    } catch {
      return [];
    }

    try {
      const response = await httpText(`${origin}/s.php`, {
        method: "POST",
        body: `a=scan&tok=${encodeURIComponent(token)}`,
        headers: {
          "User-Agent": USER_AGENT,
          "Referer": playerUrl,
          "Origin": origin,
          "Content-Type": "application/x-www-form-urlencoded",
          "Accept": "application/json, text/plain, */*",
        },
      });
      if (!response.ok) return [];

      const data = JSON.parse(response.body) as { s?: Array<[string, string]> };
      const servers: VideoServer[] = [];
      for (const [name, serverToken] of data.s ?? []) {
        if (!serverToken) continue;
        const id = `${playerUrl}#${serverToken}`;
        servers.push(new VideoServer({ id, name, src: id }));
      }
      return servers;
    } catch {
      return [];
    }
  }

  /** Hash FNV-1a que usa el player para validar el clic. */
  private embed69ClickHash(value: string): string {
    let hash = 2166136261 >>> 0;
    for (let index = 0; index < value.length; index++) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 16777619) >>> 0;
    }
    return (hash >>> 0).toString(16);
  }

  /**
   * Extrae del HTML del player el token de sesión y los valores `rt`/`tk`
   * que el JavaScript añade a `/s.php`. El player rechaza las peticiones
   * que no los llevan con el aviso de "visita sololatino.net".
   */
  private embed69Tokens(html: string): { token: string; rt: string; tk: string; ao: string } | null {
    const token = matchGroup(html, /const\s+_t\s*=\s*'([^']+)'/);
    if (!token) return null;
    const rawParts = matchGroup(html, /var\s+_qk\s*=\s*(\[[^\]]*\])/);
    const challenge = matchGroup(html, /var\s+_qc\s*=\s*"([^"]+)"/);
    if (!rawParts || !challenge) return null;

    let parts: string[] = [];
    try {
      parts = JSON.parse(rawParts) as string[];
    } catch {
      return null;
    }
    if (!Array.isArray(parts) || parts.length < 4) return null;

    // _qv = _qk[1] + _qk[3] + _qk[0] + _qk[2]
    const rt = `${parts[1]}${parts[3]}${parts[0]}${parts[2]}`;
    const tk = this.embed69ClickHash(`${rt}|clk|${challenge}`);
    return { token, rt, tk, ao: this.baseUrl };
  }

  /** Resuelve un servidor embed69 guardado como `playerUrl#token`. */
  private async resolveEmbed69Video(playerUrl: string, serverToken: string): Promise<Video> {
    const html = await this.httpGet(playerUrl, `${this.baseUrl}/`);
    const values = this.embed69Tokens(html);
    if (!values) throw new Error("SoloLatino: el player no entregó los tokens de sesión");

    const origin = new URL(playerUrl).origin;
    const headers: Record<string, string> = {
      "User-Agent": USER_AGENT,
      "Referer": playerUrl,
      "Origin": origin,
      "Content-Type": "application/x-www-form-urlencoded",
      "Accept": "application/json, text/plain, */*",
    };

    // Mismos campos que envía el JavaScript del player: tok, rt, tk y ao.
    const base = new URLSearchParams({
      tok: values.token,
      rt: values.rt,
      tk: values.tk,
      ao: values.ao,
    });

    // 1) Clic válido (habilita la sesión del servidor).
    await httpText(`${origin}/s.php`, {
      method: "POST",
      body: new URLSearchParams({ ...Object.fromEntries(base), a: "click", ts: "1" }).toString(),
      headers,
    }).catch(() => null);

    // 2) Resolver la fuente del servidor elegido.
    const response = await httpText(`${origin}/s.php`, {
      method: "POST",
      body: new URLSearchParams({
        ...Object.fromEntries(base),
        a: "2",
        v: serverToken,
      }).toString(),
      headers,
    });

    let data: Record<string, any> = {};
    try {
      data = JSON.parse(response.body) as Record<string, any>;
    } catch {
      throw new Error("SoloLatino: el player devolvió una respuesta no JSON");
    }

    if (data.error) {
      const message = typeof data.msg === "string" ? data.msg : String(data.error);
      throw new Error(`SoloLatino: el player rechazó la petición (${message})`);
    }

    const source =
      (typeof data.u === "string" && data.u) ||
      (typeof data.url === "string" && data.url) ||
      (typeof data.file === "string" && data.file) ||
      (typeof data.src === "string" && data.src);

    if (!source) {
      const message = typeof data.msg === "string" ? data.msg : "sin fuente";
      throw new Error(`SoloLatino: no se pudo resolver el servidor (${message})`);
    }

    return new Video({
      source: absoluteUrl(source, `${origin}/`),
      headers: {
        "User-Agent": USER_AGENT,
        "Referer": playerUrl,
        "Origin": origin,
      },
    });
  }

  /** Resuelve el primer servidor abriendo la ficha en Chromium. */
  private async resolveWithBrowser(pageUrl: string): Promise<string | null> {
    const cacheKey = pageUrl;
    const cached = this.mediaCache.get(cacheKey);
    if (cached && cached.expires > Date.now()) return cached.url;

    const media = await resolveMediaFromDetail(pageUrl, {
      referer: `${this.baseUrl}/`,
      timeout: PLAYER_TIMEOUT,
    });
    if (!media.url) return null;

    this.mediaCache.set(cacheKey, {
      url: media.url,
      expires: Date.now() + 5 * 60_000,
    });
    if (this.mediaCache.size > 100) {
      const oldest = this.mediaCache.keys().next().value;
      if (oldest) this.mediaCache.delete(oldest);
    }
    return media.url;
  }

  private videoFromBrowser(source: string, playerUrl: string): Video {
    let origin = this.baseUrl;
    try {
      origin = new URL(playerUrl).origin;
    } catch {
      origin = this.baseUrl;
    }
    return new Video({
      source,
      headers: {
        "User-Agent": USER_AGENT,
        "Referer": `${origin}/`,
        "Origin": origin,
      },
    });
  }

  /** Equivale a SoloLatinoProvider.solvePoW: devuelve SHA-256(challenge+i+salt). */
  private solvePow(challenge: string, difficulty: number, salt: string): Buffer | null {
    const prefix = "0".repeat(Math.max(0, difficulty));
    for (let nonce = 0; nonce < 20_000_000; nonce++) {
      const first = createHash("sha256").update(`${challenge}${nonce}`, "utf8").digest("hex");
      if (first.startsWith(prefix)) {
        return createHash("sha256").update(`${challenge}${nonce}${salt}`, "utf8").digest();
      }
    }
    return null;
  }

  private solvePowFromPage(html: string): Buffer | null {
    const challenge = matchGroup(html, /const\s+POW_CHALLENGE\s*=\s*'([^']+)';/);
    const difficulty = Number.parseInt(
      matchGroup(html, /const\s+POW_DIFFICULTY\s*=\s*(\d+);/) ?? "",
      10,
    );
    const salt = matchGroup(html, /const\s+POW_SALT\s*=\s*'([^']+)';/);
    if (!challenge || !Number.isFinite(difficulty) || !salt) return null;
    try {
      return this.solvePow(challenge, difficulty, salt);
    } catch {
      return null;
    }
  }

  /** Equivale a SoloLatinoProvider.decryptAES. */
  private decryptAes(encrypted: string, key: Buffer): string | null {
    try {
      const raw = Buffer.from(encrypted, "base64");
      const iv = raw.subarray(0, 16);
      const ciphertext = raw.subarray(16);
      const decipher = createDecipheriv("aes-256-cbc", key, iv);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    } catch {
      return null;
    }
  }

  /** Equivale a SoloLatinoProvider.decodeBase64Link. */
  private decodeBase64Link(encrypted: string): string | null {
    try {
      const parts = encrypted.split(".");
      if (parts.length !== 3) return null;

      let payload = parts[1];
      const remainder = payload.length % 4;
      if (remainder !== 0) payload += "=".repeat(4 - remainder);

      const decoded = Buffer.from(payload, "base64").toString("utf8");
      const marker = decoded.indexOf('"link":"');
      if (marker === -1) return null;
      const start = marker + 8;
      const end = decoded.indexOf('"', start);
      if (end === -1) return null;
      return decoded.slice(start, end);
    } catch {
      return null;
    }
  }

  /* ------------------------------ Vídeo ------------------------------- */

  async getVideo(server: VideoServer): Promise<Video> {
    if (server.video) return server.video;
    const link = server.id || server.src;
    if (!link) throw new Error("SoloLatino: servidor sin enlace");

    // Servidor del reproductor embed69: `playerUrl#token`.
    let playerError: unknown = null;
    if (link.includes("#")) {
      const [playerUrl, serverToken] = link.split("#");
      if (playerUrl.startsWith("http") && serverToken) {
        const cacheKey = `embed:${playerUrl}#${serverToken}`;
        const cached = this.videoCache.get(cacheKey);
        if (cached && cached.expires > Date.now()) return cached.video;

        const running = this.videoInflight.get(cacheKey);
        if (running) return running;

        const request = (async () => {
          try {
            const video = await this.resolveEmbed69Video(playerUrl, serverToken);
            this.videoCache.set(cacheKey, { video, expires: Date.now() + VIDEO_CACHE_TTL });
            if (this.videoCache.size > 120) {
              const oldest = this.videoCache.keys().next().value;
              if (oldest) this.videoCache.delete(oldest);
            }
            return video;
          } catch (error) {
            // Respaldo con navegador solo si el player directo falló.
            const detailUrl = this.playerPages.get(playerUrl);
            if (detailUrl) {
              const source = await this.resolveWithBrowser(detailUrl).catch(() => null);
              if (source) {
                const video = this.videoFromBrowser(source, detailUrl);
                this.videoCache.set(cacheKey, { video, expires: Date.now() + VIDEO_CACHE_TTL });
                return video;
              }
            }
            throw error;
          }
        })();

        this.videoInflight.set(cacheKey, request);
        try {
          return await request;
        } catch (error) {
          playerError = error;
        } finally {
          if (this.videoInflight.get(cacheKey) === request) this.videoInflight.delete(cacheKey);
        }
      }
    }

    try {
      return await extractors.extract(link, server);
    } catch (error) {
      throw playerError || error;
    }
  }

  async getPeople(id: string, page = 1): Promise<People> {
    if (page > 1) return new People({ id, name: "" });

    const $ = await this.getPage(absolute(id));
    const name = textOf($, first($, $, ".data h1"));
    let image = attr(first($, $, ".poster img"), "src");
    image = absolute(image);
    const filmography = this.parseMixed($, $);

    return new People({
      id,
      name,
      image: image || null,
      filmography,
    });
  }
}

/** Tipo auxiliar para aceptar objetos al añadir servidores. */
type VideoServerInitLike = VideoServer | ConstructorParameters<typeof VideoServer>[0];
