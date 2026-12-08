/**
 * Autor: Antonio Mirabal · Creado: 2026-11-26
 * Dflix · Provider AnimeBum
 * -------------------------
 * Reescritura propia de AnimeBumProvider.java (v1.7.252) contra el
 * sitio actual https://animebum.org. Mantiene el contrato completo de
 * la app: home, búsqueda, listados, géneros, ficha, episodios,
 * servidores y resolución del vídeo con los extractores de Dflix.
 *
 * Los ids que se guardan en el catálogo son rutas del propio sitio
 * (`/anime/<slug>` para una ficha y `/ver/<slug>-<n>` para un
 * episodio), de modo que el reproductor siempre puede reconstruir la
 * URL real sin inventar enlaces.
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
import { absoluteUrl, httpDoc, httpText } from "../core/http";
import { decodeEntities, parseNumber, stripTags } from "../core/utils";
import { extractors } from "../extractors";
import { BaseProvider, type SearchResult } from "./base";

const NAME = "AnimeBum";
const BASE_URL = "https://animebum.org";
const LOGO = "https://i.imgur.com/S7jPXXu.png";
const LANGUAGE = "es";
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/118.0.0.0 Safari/537.36";

interface CardInfo {
  kind: "anime" | "movie";
  id: string;
  title: string;
  poster: string;
  overview: string;
}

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

export class AnimeBumProvider extends BaseProvider {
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
      if (url.hostname.endsWith("animebum.org")) {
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

  private posterFrom($: CheerioAPI, scope: any): string {
    const img = scope.find("img").first();
    const raw = img.attr("data-src") || img.attr("src") || "";
    if (!raw || /(?:^|\/)(?:anime|episode)\.png$/i.test(raw)) return "";
    return absoluteUrl(raw, BASE_URL + "/");
  }

  private cardFrom($: CheerioAPI, element: any): CardInfo | null {
    const card = $(element);
    const link = card.find('a[href*="/anime/"], a[href*="/ver/"]').first();
    const href = link.attr("href") || "";
    if (!href) return null;

    const id = this.animeIdFromHref(href);
    if (!id) return null;

    const title =
      card.find("h3").first().text().trim() ||
      card.find("span").last().text().trim() ||
      link.attr("title")?.replace(/^Ver\s+(?:Anime\s+)?/i, "").trim() ||
      link.find("img").attr("alt") ||
      card.find("img").attr("alt") ||
      "";

    const badge = card.find("b.t").first();
    const badgeText = badge.text().trim().toLowerCase();
    const kind: "anime" | "movie" =
      badge.hasClass("p") || /pel[ií]cula/.test(badgeText) ? "movie" : "anime";

    return {
      kind,
      id,
      title: decodeEntities(title).trim(),
      poster: this.posterFrom($, card),
      overview: stripTags(card.find("p").first().text()) || "",
    };
  }

  private cardShow(info: CardInfo): Movie | TvShow {
    if (info.kind === "movie") {
      return new Movie({
        id: info.id,
        title: info.title,
        overview: info.overview || null,
        poster: info.poster || null,
        banner: info.poster || null,
      });
    }
    return new TvShow({
      id: info.id,
      title: info.title,
      overview: info.overview || null,
      poster: info.poster || null,
      banner: info.poster || null,
      isAnime: true,
    });
  }

  private parseCards($: CheerioAPI, root?: Cheerio<any>): Array<Movie | TvShow> {
    const result: Array<Movie | TvShow> = [];
    const seen = new Set<string>();
    const cards = root ? root.find("article.li, article.serie") : $("article.li, article.serie");
    cards.each((_, element) => {
      const info = this.cardFrom($, element);
      if (!info || !info.title || seen.has(info.id)) return;
      seen.add(info.id);
      result.push(this.cardShow(info));
    });
    return result;
  }

  private async fetchDetail(id: string): Promise<DetailInfo> {
    const animeId = this.normalizeId(id);
    const url = this.absolute(animeId);
    const $ = await httpDoc(url, { headers: { "User-Agent": USER_AGENT }, referer: BASE_URL + "/" });

    const title =
      $("h1 strong").first().text().trim() ||
      $("h1").first().text().trim().replace(/\s+Online.*$/i, "").trim();
    const infoText = $(".info.b .dt").text().replace(/\s+/g, " ").trim();
    const yearValue = parseNumber(/Año:\s*(\d{4})/i.exec(infoText)?.[1] || "");
    const type = /Tipo:\s*([^:]+?)(?:\s{2,}|$)/i.exec(infoText)?.[1]?.trim() || "";
    const genres = $(".gn a").toArray().map((anchor) => $(anchor).text().trim()).filter(Boolean);
    const overview = stripTags($(".info.b .tx").text());
    const poster = this.posterFrom($, $(".info.a"));
    const slug = animeId.replace(/^\/anime\//, "");
    const episodes = this.parseEpisodeNumbers($);

    return {
      id: animeId,
      slug,
      title: decodeEntities(title),
      overview,
      poster,
      genres,
      year: yearValue,
      type,
      episodes,
    };
  }

  private parseEpisodeNumbers($: CheerioAPI): number[] {
    const script = $("script[data-sl]").first();
    const html = script.html() || "";
    const match = /var\s+eps\s*=\s*\[([\s\S]*?)\]/i.exec(html);
    const numbers: number[] = [];
    if (match) {
      for (const part of match[1].split(",")) {
        const number = Number(part.replace(/["'\s]/g, ""));
        if (Number.isFinite(number) && number > 0) numbers.push(number);
      }
    }
    if (!numbers.length) {
      const first = Number(script.attr("data-zr")) || 1;
      const last = Number(script.attr("data-ep")) || first;
      for (let number = first; number <= last; number++) numbers.push(number);
    }
    return [...new Set(numbers)].sort((a, b) => a - b);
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

  async getHome(): Promise<Category[]> {
    const $ = await httpDoc(BASE_URL + "/", {
      headers: { "User-Agent": USER_AGENT },
      referer: BASE_URL + "/",
    });
    const categories: Category[] = [];

    $("main > section").each((_, section) => {
      const element = $(section);
      const heading = element.find(".th .h, .th h2, h2.h").first().text().trim();
      const cards = this.parseCards($, element);
      if (!cards.length) return;
      const name = heading || "Animes destacados";
      const isEpisodes = /episodio/i.test(name);
      categories.push(new Category({
        name,
        list: cards.slice(0, 30),
        moreUrl: isEpisodes
          ? `${BASE_URL}/animes?estado=estreno&orden=desc`
          : `${BASE_URL}/animes?orden=desc`,
      }));
    });

    return categories;
  }

  async search(query: string, page = 1): Promise<SearchResult[]> {
    const text = query.trim();
    if (!text) {
      const genres = await this.getGenres();
      return genres.map((genre) => new Genre({ id: genre.id, name: genre.name }));
    }
    const url = `${BASE_URL}/animes?buscar=${encodeURIComponent(text)}&pag=${Math.max(1, page)}`;
    const $ = await httpDoc(url, { headers: { "User-Agent": USER_AGENT }, referer: BASE_URL + "/" });
    return this.parseCards($);
  }

  async getMovies(page = 1): Promise<Movie[]> {
    const items = await this.parseList(`${BASE_URL}/animes?tipo=pelicula&pag=${Math.max(1, page)}`);
    return items.filter((item): item is Movie => item instanceof Movie);
  }

  async getTvShows(page = 1): Promise<TvShow[]> {
    const items = await this.parseList(`${BASE_URL}/animes?tipo=anime&pag=${Math.max(1, page)}`);
    return items
      .filter((item): item is TvShow => item instanceof TvShow)
      .map((item) => {
        item.isAnime = true;
        return item;
      });
  }

  async getAnimes(page = 1): Promise<Array<Movie | TvShow>> {
    return this.parseList(`${BASE_URL}/animes?pag=${Math.max(1, page)}`);
  }

  async getGenre(genre: string, page = 1): Promise<Genre> {
    const slug = String(genre || "").trim();
    const items = await this.parseList(
      `${BASE_URL}/animes?genero=${encodeURIComponent(slug)}&pag=${Math.max(1, page)}`,
    );
    return new Genre({ id: slug, name: slug.replace(/-/g, " "), shows: items });
  }

  async getCollection(url: string, page = 1): Promise<Array<Movie | TvShow>> {
    const target = this.withPageParam(url, "pag", Math.max(1, page));
    return this.parseList(target);
  }

  private async parseList(url: string): Promise<Array<Movie | TvShow>> {
    const $ = await httpDoc(url, { headers: { "User-Agent": USER_AGENT }, referer: BASE_URL + "/" });
    return this.parseCards($);
  }

  private withPageParam(value: string, param: string, page: number): string {
    const url = new URL(this.absolute(String(value || "/animes")), BASE_URL + "/");
    url.searchParams.set(param, String(page));
    return url.toString();
  }

  private async getGenres(): Promise<Array<{ id: string; name: string }>> {
    if (this.genresCache) return this.genresCache;
    try {
      const $ = await httpDoc(`${BASE_URL}/animes`, {
        headers: { "User-Agent": USER_AGENT },
        referer: BASE_URL + "/",
      });
      const selector = $("#filter .fil-select").filter((_, element) =>
        ($(element).find("span").data("name") || "").toString() === "genero",
      );
      const genres = selector.find("li[data-value]").toArray()
        .map((li) => ({
          id: String($(li).data("value") || "").trim(),
          name: $(li).text().trim(),
        }))
        .filter((genre) => genre.id && genre.name);
      this.genresCache = genres;
      return genres;
    } catch {
      this.genresCache = [];
      return [];
    }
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

  /** Convierte una ficha o un episodio en la URL real del reproductor. */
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
    const encrypt = $("ul.opt").attr("data-encrypt") || $("[data-encrypt]").first().attr("data-encrypt");
    if (!encrypt) return [];

    const response = await httpText(`${BASE_URL}/bum`, {
      method: "POST",
      headers: {
        "User-Agent": USER_AGENT,
        "X-Requested-With": "XMLHttpRequest",
        "Accept": "*/*",
      },
      referer: episodeUrl,
      form: { acc: "opt", i: encrypt },
    });
    if (!response.ok) return [];

    const servers: VideoServer[] = [];
    const seen = new Set<string>();
    const options = cheerio.load(response.body)("li[encrypt]");
    options.each((_, element) => {
      const li = cheerio.load(response.body)(element);
      const hex = li.attr("encrypt") || "";
      const src = decodeHex(hex);
      if (!src || !/^https?:/i.test(src) || seen.has(src)) return;
      seen.add(src);
      const title = (li.attr("title") || li.find("span").first().text() || "Servidor").trim();
      const label = title.replace(/^Opción\s+/i, "").replace(/\s+\d+$/, "").trim() || "Servidor";
      servers.push(new VideoServer({
        id: src,
        name: canonicalServerName(label),
        src,
      }));
    });
    return servers;
  }

  async getVideo(server: VideoServer): Promise<Video> {
    return extractors.extract(server.src, server);
  }
}

/** Convierte el hexadecimal que usa AnimeBum en la URL del iframe. */
function decodeHex(value: string): string {
  const hex = String(value || "").trim();
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length % 2 !== 0) return "";
  let result = "";
  for (let index = 0; index < hex.length; index += 2) {
    result += String.fromCharCode(Number.parseInt(hex.slice(index, index + 2), 16));
  }
  return result;
}

/** Nombre canónico para que el registro de extractores reconozca el host. */
function canonicalServerName(name: string): string {
  const value = name.toLowerCase();
  if (value.includes("byse") || value.includes("filemoon")) return "Filemoon";
  if (value.includes("dood")) return "DoodStream";
  if (value.includes("streamwish") || value.includes("swish")) return "Streamwish";
  if (value.includes("vidhide") || value.includes("filelion")) return "VidHide";
  if (value.includes("uqload")) return "Uqload";
  if (value.includes("yourupload")) return "YourUpload";
  if (value.includes("okru") || value === "ok") return "Okru";
  if (value.includes("maru") || value.includes("mail")) return "MailRu";
  if (value.includes("streamtape")) return "Streamtape";
  if (value.includes("mixdrop")) return "MixDrop";
  return name;
}
