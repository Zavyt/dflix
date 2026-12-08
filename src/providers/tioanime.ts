/**
 * Autor: Antonio Mirabal · Creado: 2026-11-26
 * Dflix · Provider TioAnime
 * -------------------------
 * Reescritura propia de TioAnimeProvider.java (v1.7.252) contra el
 * sitio actual https://tioanime.com. Sigue el contrato completo de la
 * app: home por secciones, búsqueda/directorio, géneros, ficha,
 * episodios reales (`var episodes`) y servidores reales (`var videos`).
 *
 * Los ids son rutas del sitio (`/anime/<slug>` y `/ver/<slug>-<n>`),
 * así que abrir una ficha o reproducir un episodio siempre conserva la
 * URL original del provider.
 */
import * as cheerio from "cheerio";
import type { Cheerio, CheerioAPI } from "cheerio";
import {
  Category,
  Episode,
  Genre,
  Movie,
  Season,
  TvShow,
  type Video,
  VideoServer,
  type VideoType,
} from "../models";
import { absoluteUrl, httpDoc } from "../core/http";
import { decodeEntities, parseNumber, stripTags } from "../core/utils";
import { extractors } from "../extractors";
import { BaseProvider, type SearchResult } from "./base";

const NAME = "TioAnime";
const BASE_URL = "https://tioanime.com";
const LOGO = "https://tioanime.com/favicon.ico";
const LANGUAGE = "es";
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/118.0.0.0 Safari/537.36";

interface DetailInfo {
  id: string;
  slug: string;
  title: string;
  overview: string;
  poster: string;
  genres: string[];
  year: number | null;
  type: string;
  episodes: number[];
}

export class TioAnimeProvider extends BaseProvider {
  readonly name = NAME;
  readonly baseUrl = BASE_URL;
  readonly logo = LOGO;
  readonly language = LANGUAGE;
  readonly support = { movies: true, tvShows: true };

  private genresCache: Array<{ id: string; name: string }> | null = null;

  private normalizeId(value: string): string {
    const clean = String(value || "").trim();
    if (!clean) return "";
    try {
      const url = new URL(clean, BASE_URL + "/");
      if (url.hostname.endsWith("tioanime.com")) {
        return url.pathname.replace(/\/+$/, "") || "/";
      }
    } catch {
      /* se usa tal cual */
    }
    return clean.startsWith("/") ? clean.replace(/\/+$/, "") : `/${clean.replace(/^\.?\//, "")}`;
  }

  private animeIdFromHref(href: string): string {
    const raw = String(href || "").trim();
    if (!raw) return "";
    const animeMatch = /\/anime\/([^/?#]+)/.exec(raw);
    if (animeMatch) return `/anime/${animeMatch[1]}`;
    const episodeMatch = /\/ver\/(.+?)-(\d+)(?:[/?#]|$)/.exec(raw);
    if (episodeMatch) return `/anime/${episodeMatch[1]}`;
    return "";
  }

  private episodeSlugFromHref(href: string): { slug: string; number: number } | null {
    const match = /\/ver\/(.+?)-(\d+)(?:[/?#]|$)/.exec(String(href || ""));
    if (!match) return null;
    return { slug: match[1], number: Number(match[2]) };
  }

  private absolute(path: string): string {
    return absoluteUrl(path, BASE_URL + "/");
  }

  private imageFrom($: CheerioAPI, scope: any): string {
    const img = scope.find("img").first();
    const raw = img.attr("data-src") || img.attr("src") || "";
    if (!raw) return "";
    return absoluteUrl(raw, BASE_URL + "/");
  }

  private animeFromCard($: CheerioAPI, element: any, forceMovie = false): Movie | TvShow | null {
    const card = $(element);
    const link = card.find('a[href*="/anime/"]').first();
    const href = link.attr("href") || "";
    if (!href) return null;

    const id = this.animeIdFromHref(href);
    if (!id) return null;

    const title = decodeEntities(
      card.find("h3.title").first().text().trim() ||
      link.attr("title") ||
      link.find("img").attr("alt") ||
      "",
    ).trim();
    if (!title) return null;

    const poster = this.imageFrom($, card);
    const typeText = card.find(".anime-type-peli").first().text().trim();
    const isMovie = forceMovie || /pel[ií]cula/i.test(typeText);

    if (isMovie) {
      return new Movie({
        id,
        title,
        overview: stripTags(card.find("p.description").first().text()) || null,
        poster: poster || null,
        banner: poster || null,
      });
    }
    return new TvShow({
      id,
      title,
      overview: stripTags(card.find("p.description").first().text()) || null,
      poster: poster || null,
      banner: poster || null,
      isAnime: true,
    });
  }

  private episodeFromCard($: CheerioAPI, element: any): TvShow | null {
    const card = $(element);
    const link = card.find('a[href*="/ver/"]').first();
    const href = link.attr("href") || "";
    const episode = this.episodeSlugFromHref(href);
    if (!episode) return null;

    const id = `/anime/${episode.slug}`;
    const title = decodeEntities(
      card.find("h3.title").first().text().trim() ||
      card.find("img").attr("alt") ||
      "",
    ).replace(/\s+\d+$/, "").trim();
    if (!title) return null;

    return new TvShow({
      id,
      title,
      poster: this.imageFrom($, card) || null,
      banner: this.imageFrom($, card) || null,
      isAnime: true,
    });
  }

  private parseAnimeCards($: CheerioAPI, forceMovie = false, root?: Cheerio<any>): Array<Movie | TvShow> {
    const items: Array<Movie | TvShow> = [];
    const seen = new Set<string>();
    const cards = root ? root.find("article.anime") : $("article.anime");
    cards.each((_, element) => {
      const item = this.animeFromCard($, element, forceMovie);
      if (!item || seen.has(item.id)) return;
      seen.add(item.id);
      items.push(item);
    });
    return items;
  }

  private parseEpisodeCards($: CheerioAPI, root?: Cheerio<any>): TvShow[] {
    const items: TvShow[] = [];
    const seen = new Set<string>();
    const cards = root ? root.find("article.episode") : $("article.episode");
    cards.each((_, element) => {
      const item = this.episodeFromCard($, element);
      if (!item || seen.has(item.id)) return;
      seen.add(item.id);
      items.push(item);
    });
    return items;
  }

  async getHome(): Promise<Category[]> {
    const $ = await httpDoc(BASE_URL + "/", {
      headers: { "User-Agent": USER_AGENT },
      referer: BASE_URL + "/",
    });
    const categories: Category[] = [];

    $("section").each((_, section) => {
      const element = $(section);
      const name = element.find(".header .title, .header h1, .header h2").first().text().trim();
      if (!name) return;

      const isEpisodes = /episodio/i.test(name);
      const list = isEpisodes ? this.parseEpisodeCards($, element) : this.parseAnimeCards($, false, element);
      if (!list.length) return;

      let moreUrl = "/directorio";
      if (/pel[ií]cula/i.test(name)) moreUrl = "/directorio?type[]=1";
      else if (/ova/i.test(name)) moreUrl = "/directorio?type[]=2";
      else if (/especial/i.test(name)) moreUrl = "/directorio?type[]=3";
      else if (isEpisodes) moreUrl = "/directorio?type[]=0";

      categories.push(new Category({ name, list: list.slice(0, 30), moreUrl }));
    });

    return categories;
  }

  async search(query: string, page = 1): Promise<SearchResult[]> {
    const text = query.trim();
    if (!text) {
      const genres = await this.getGenres();
      return genres.map((genre) => new Genre({ id: genre.id, name: genre.name }));
    }
    const url = `${BASE_URL}/directorio?q=${encodeURIComponent(text)}&p=${Math.max(1, page)}`;
    const $ = await httpDoc(url, { headers: { "User-Agent": USER_AGENT }, referer: BASE_URL + "/" });
    return this.parseAnimeCards($).map((item) => {
      if (item instanceof TvShow) item.isAnime = true;
      return item;
    });
  }

  async getMovies(page = 1): Promise<Movie[]> {
    const items = await this.parseList(`/directorio?type[]=1&p=${Math.max(1, page)}`, true);
    return items.filter((item): item is Movie => item instanceof Movie);
  }

  async getTvShows(page = 1): Promise<TvShow[]> {
    const items = await this.parseList(`/directorio?type[]=0&p=${Math.max(1, page)}`);
    return items.filter((item): item is TvShow => item instanceof TvShow);
  }

  async getAnimes(page = 1): Promise<Array<Movie | TvShow>> {
    return this.parseList(`/directorio?p=${Math.max(1, page)}`);
  }

  async getGenre(genre: string, page = 1): Promise<Genre> {
    const slug = String(genre || "").trim();
    const items = await this.parseList(
      `/directorio?genero[]=${encodeURIComponent(slug)}&p=${Math.max(1, page)}`,
    );
    return new Genre({
      id: slug,
      name: slug.replace(/-/g, " "),
      shows: items.map((item) => {
        if (item instanceof TvShow) item.isAnime = true;
        return item;
      }),
    });
  }

  async getCollection(url: string, page = 1): Promise<Array<Movie | TvShow>> {
    const target = this.withPageParam(url, page);
    const parsed = new URL(target);
    const types = [
      ...parsed.searchParams.getAll("type[]"),
      ...parsed.searchParams.getAll("type"),
    ];
    const forceMovie = types.includes("1");
    return this.parseList(target, forceMovie);
  }

  private async parseList(value: string, forceMovie = false): Promise<Array<Movie | TvShow>> {
    const url = this.absolute(value);
    const $ = await httpDoc(url, { headers: { "User-Agent": USER_AGENT }, referer: BASE_URL + "/" });
    return this.parseAnimeCards($, forceMovie).map((item) => {
      if (!forceMovie && item instanceof TvShow) item.isAnime = true;
      return item;
    });
  }

  private withPageParam(value: string, page: number): string {
    const url = new URL(this.absolute(String(value || "/directorio")), BASE_URL + "/");
    url.searchParams.set("p", String(Math.max(1, page)));
    return url.toString();
  }

  private async getGenres(): Promise<Array<{ id: string; name: string }>> {
    if (this.genresCache) return this.genresCache;
    try {
      const $ = await httpDoc(`${BASE_URL}/directorio`, {
        headers: { "User-Agent": USER_AGENT },
        referer: BASE_URL + "/",
      });
      const genres = $("select#genero option, select[name='genero[]'] option")
        .toArray()
        .map((option) => ({
          id: String($(option).attr("value") || "").trim(),
          name: $(option).text().trim(),
        }))
        .filter((genre) => genre.id && genre.name);
      this.genresCache = genres;
      return genres;
    } catch {
      this.genresCache = [];
      return [];
    }
  }

  private parseDetail($: CheerioAPI, id: string): DetailInfo {
    const animeId = this.normalizeId(id);
    const article = $("article.anime-single").first();
    const title = decodeEntities(article.find("h1.title").first().text().trim()).trim();
    const overview = stripTags(article.find("p.sinopsis").first().text());
    const poster = this.imageFrom($, article.find(".thumb"));
    const genres = article.find("p.genres a").toArray()
      .map((anchor) => $(anchor).text().trim())
      .filter(Boolean);
    const type = article.find(".meta .anime-type-peli").first().text().trim();
    const year = parseNumber(article.find(".meta .year").first().text().trim()) ??
      parseNumber(/(?:Año|year)[:\s]*(\d{4})/i.exec(article.text())?.[1] || "");

    const scripts = $("script").toArray().map((script) => $(script).html() || "").join("\n");
    const animeInfoRaw = /var\s+anime_info\s*=\s*(\[[^\]]*\])/i.exec(scripts)?.[1];
    let slug = animeId.replace(/^\/anime\//, "");
    if (animeInfoRaw) {
      try {
        const info = JSON.parse(animeInfoRaw);
        if (Array.isArray(info) && typeof info[1] === "string" && info[1].trim()) {
          slug = info[1].trim();
        }
      } catch {
        /* se conserva el slug de la ruta */
      }
    }

    const episodesRaw = /var\s+episodes\s*=\s*(\[[^\]]*\])/i.exec(scripts)?.[1];
    const episodes: number[] = [];
    if (episodesRaw) {
      try {
        const parsed = JSON.parse(episodesRaw);
        if (Array.isArray(parsed)) {
          for (const value of parsed) {
            const number = Number(value);
            if (Number.isFinite(number) && number > 0) episodes.push(number);
          }
        }
      } catch {
        /* sin episodios legibles */
      }
    }

    return {
      id: `/anime/${slug}`,
      slug,
      title: title || slug.replace(/-/g, " "),
      overview,
      poster,
      genres,
      year,
      type,
      episodes: [...new Set(episodes)].sort((a, b) => a - b),
    };
  }

  private async fetchDetail(id: string): Promise<DetailInfo> {
    const url = this.absolute(this.normalizeId(id));
    const $ = await httpDoc(url, { headers: { "User-Agent": USER_AGENT }, referer: BASE_URL + "/" });
    return this.parseDetail($, id);
  }

  private episodeFrom(detail: DetailInfo, number: number): Episode {
    return new Episode({
      id: `/ver/${detail.slug}-${number}`,
      number,
      title: `Episodio ${number}`,
      season: 1,
      poster: detail.poster || null,
    });
  }

  async getMovie(id: string): Promise<Movie> {
    const detail = await this.fetchDetail(id);
    return new Movie({
      id: detail.id,
      title: detail.title,
      overview: detail.overview || null,
      poster: detail.poster || null,
      banner: detail.poster || null,
      released: detail.year ? String(detail.year) : null,
      genres: detail.genres,
    });
  }

  async getTvShow(id: string): Promise<TvShow> {
    const detail = await this.fetchDetail(id);
    const episodes = detail.episodes.map((number) => this.episodeFrom(detail, number));
    return new TvShow({
      id: detail.id,
      title: detail.title,
      overview: detail.overview || null,
      poster: detail.poster || null,
      banner: detail.poster || null,
      released: detail.year ? String(detail.year) : null,
      genres: detail.genres,
      isAnime: true,
      seasons: [new Season({
        id: detail.id,
        number: 1,
        title: "Temporada 1",
        poster: detail.poster || null,
        episodes,
      })],
    });
  }

  async getEpisodesBySeason(id: string, _season?: number): Promise<Episode[]> {
    const clean = this.normalizeId(id);
    const episodeInfo = this.episodeSlugFromHref(clean);
    if (episodeInfo) {
      return [new Episode({
        id: clean,
        number: episodeInfo.number,
        title: `Episodio ${episodeInfo.number}`,
      })];
    }
    const detail = await this.fetchDetail(clean);
    return detail.episodes.map((number) => this.episodeFrom(detail, number));
  }

  private async resolveEpisodeUrl(id: string): Promise<string> {
    const clean = this.normalizeId(id);
    if (clean.startsWith("/ver/")) return this.absolute(clean);

    const detail = await this.fetchDetail(clean);
    const first = detail.episodes[0] ?? 1;
    return `${BASE_URL}/ver/${detail.slug}-${first}`;
  }

  async getServers(id: string, _type: VideoType): Promise<VideoServer[]> {
    const episodeUrl = await this.resolveEpisodeUrl(id);
    const $ = await httpDoc(episodeUrl, {
      headers: { "User-Agent": USER_AGENT },
      referer: BASE_URL + "/",
    });
    const scripts = $("script").toArray().map((script) => $(script).html() || "").join("\n");
    const raw = /var\s+videos\s*=\s*(\[[\s\S]*?\]);/i.exec(scripts)?.[1];
    if (!raw) return [];

    let list: unknown;
    try {
      list = JSON.parse(raw);
    } catch {
      return [];
    }
    if (!Array.isArray(list)) return [];

    const servers: VideoServer[] = [];
    const seen = new Set<string>();
    for (const entry of list) {
      if (!Array.isArray(entry) || typeof entry[1] !== "string") continue;
      const src = entry[1].trim();
      if (!/^https?:/i.test(src) || seen.has(src)) continue;
      seen.add(src);
      const label = String(entry[0] || "Servidor").trim();
      servers.push(new VideoServer({
        id: src,
        name: canonicalServerName(label),
        src,
      }));
    }
    return servers;
  }

  async getVideo(server: VideoServer): Promise<Video> {
    return extractors.extract(server.src, server);
  }
}

/** Nombre canónico para que el registro de extractores reconozca el host. */
function canonicalServerName(name: string): string {
  const value = name.toLowerCase();
  if (value.includes("yourupload")) return "YourUpload";
  if (value.includes("okru") || value === "ok") return "Okru";
  if (value.includes("maru") || value.includes("mail")) return "MailRu";
  if (value.includes("streamsb")) return "StreamSB";
  if (value.includes("dood")) return "DoodStream";
  if (value.includes("filemoon")) return "Filemoon";
  if (value.includes("streamwish") || value.includes("swish")) return "Streamwish";
  if (value.includes("vidhide")) return "VidHide";
  if (value.includes("uqload")) return "Uqload";
  if (value.includes("mega")) return "Mega";
  return name;
}
