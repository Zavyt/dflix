/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Provider CineCalidad
 * ----------------------------
 * Traducción de CineCalidadProvider.java (v1.7.252), un provider
 * completo en español que trabaja contra https://www.cinecalidad.am.
 *
 * Se conservan:
 *   - Las URLs y los selectores Jsoup originales.
 *   - El formato de id de temporada `"url|temporada"`.
 *   - La delegación de `getVideo` al registro de extractores.
 *   - Los géneros que devuelve la búsqueda cuando el texto está vacío.
 *
 * En Java los métodos eran coroutines; aquí son promesas normales.
 */
import type { CheerioAPI } from "cheerio";
import type { Element } from "domhandler";
import {
  Category,
  Episode,
  Genre,
  Movie,
  People,
  Season,
  TvShow,
  type Video,
  VideoServer,
  type VideoType,
} from "../models";
import { httpDoc } from "../core/http";
import { BaseProvider, type SearchResult } from "./base";
import { extractors } from "../extractors";

const BASE_URL = "https://www.cinecalidad.am";
const LOGO = "https://www.cinecalidad.am/wp-content/themes/Cinecalidad/assets/img/logo.png";
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36";

const GENRES: Genre[] = [
  ["genero-de-la-pelicula/accion", "Acción"],
  ["genero-de-la-pelicula/animacion", "Animación"],
  ["genero-de-la-pelicula/anime", "Anime"],
  ["genero-de-la-pelicula/aventura", "Aventura"],
  ["genero-de-la-pelicula/belica", "Bélico"],
  ["genero-de-la-pelicula/ciencia-ficcion", "Ciencia ficción"],
  ["genero-de-la-pelicula/crimen", "Crimen"],
  ["genero-de-la-pelicula/comedia", "Comedia"],
  ["genero-de-la-pelicula/documental", "Documental"],
  ["genero-de-la-pelicula/drama", "Drama"],
  ["genero-de-la-pelicula/familia", "Familiar"],
  ["genero-de-la-pelicula/fantasia", "Fantasía"],
  ["genero-de-la-pelicula/historia", "Historia"],
  ["genero-de-la-pelicula/musica", "Música"],
  ["genero-de-la-pelicula/misterio", "Misterio"],
  ["genero-de-la-pelicula/terror", "Terror"],
  ["genero-de-la-pelicula/suspense", "Suspenso"],
  ["genero-de-la-pelicula/romance", "Romance"],
  ["genero-de-la-pelicula/peliculas-de-dc-comics-online-cinecalidad", "Dc Comics"],
  ["genero-de-la-pelicula/universo-marvel", "Marvel"],
].map(([id, name]) => new Genre({ id, name }));

export class CineCalidadProvider extends BaseProvider {
  readonly name = "CineCalidad";
  readonly baseUrl = BASE_URL;
  readonly logo = LOGO;
  readonly language = "es";
  readonly support = { movies: true, tvShows: true };

  private async page(url: string): Promise<CheerioAPI> {
    return httpDoc(url, { headers: { "User-Agent": USER_AGENT } });
  }

  /** Equivale a `parseShows(List<Element>)` del Java. */
  parseShows($: CheerioAPI, elements: Element[]): (Movie | TvShow)[] {
    const shows: (Movie | TvShow)[] = [];
    for (const element of elements) {
      const anchor = findFirst($, element, "a");
      if (!anchor) continue;
      const href = attr(anchor, "href");
      if (!href) continue;

      const image = findFirst($, element, "div.poster img");
      if (!image) continue;

      const title = attr(image, "alt");
      let poster = attr(image, "data-src");
      if (!poster) poster = attr(image, "src");

      if (href.includes("/ver-pelicula/")) {
        shows.push(new Movie({ id: href, title, poster: poster || null }));
      } else if (href.includes("/ver-serie/")) {
        shows.push(new TvShow({ id: href, title, poster: poster || null }));
      }
    }
    return shows;
  }

  async getHome(): Promise<Category[]> {
    try {
      const [main, action, comedy] = await Promise.allSettled([
        this.page(this.baseUrl),
        this.page(`${this.baseUrl}/genero-de-la-pelicula/accion/`),
        this.page(`${this.baseUrl}/genero-de-la-pelicula/comedia/`),
      ]);

      if (main.status === "rejected") return [];
      const categories: Category[] = [];

      const featured: (Movie | TvShow)[] = [];
      main.value("aside#dtw_content_featured-3 li").each((_, element) => {
        const anchor = findFirst(main.value, element, "a");
        if (!anchor) return;
        const href = attr(anchor, "href");
        const title = attr(anchor, "title");
        const image = findFirst(main.value, anchor, "img");
        const poster = image ? attr(image, "data-src") || null : null;
        if (href.includes("/ver-pelicula/")) featured.push(new Movie({ id: href, title, poster }));
        else if (href.includes("/ver-serie/")) featured.push(new TvShow({ id: href, title, poster }));
      });
      if (featured.length) categories.push(new Category({ name: "", list: featured }));

      const latest = this.parseShows(main.value, main.value("article.item[id^=post-]").toArray());
      if (latest.length) categories.push(new Category({ name: "Últimos Estrenos", list: latest }));

      if (action.status === "fulfilled") {
        const shows = this.parseShows(action.value, action.value("article.item[id^=post-]").toArray());
        if (shows.length) categories.push(new Category({ name: "Acción", list: shows }));
      }
      if (comedy.status === "fulfilled") {
        const shows = this.parseShows(comedy.value, comedy.value("article.item[id^=post-]").toArray());
        if (shows.length) categories.push(new Category({ name: "Comedia", list: shows }));
      }
      return categories;
    } catch {
      return [];
    }
  }

  async search(query: string, page = 1): Promise<SearchResult[]> {
    try {
      if (!query.trim()) return GENRES.map((genre) => new Genre({ ...genre }));
      const doc = await this.page(`${this.baseUrl}/page/${page}?s=${query}`);
      return this.parseShows(doc, doc("article.item[id^=post-]").toArray());
    } catch {
      return [];
    }
  }

  async getMovies(page = 1): Promise<Movie[]> {
    try {
      const doc = await this.page(`${this.baseUrl}/page/${page}`);
      return this.parseShows(doc, doc("article.item[id^=post-]").toArray())
        .filter((show): show is Movie => show instanceof Movie);
    } catch {
      return [];
    }
  }

  async getTvShows(page = 1): Promise<TvShow[]> {
    try {
      const doc = await this.page(`${this.baseUrl}/ver-serie/page/${page}`);
      return this.parseShows(doc, doc("article.item[id^=post-]").toArray())
        .filter((show): show is TvShow => show instanceof TvShow);
    } catch {
      return [];
    }
  }

  async getMovie(id: string): Promise<Movie> {
    const doc = await this.page(id);
    const title = doc(".single_left h1").first().text();
    const poster = doc(".single_left table img").first().attr("data-src") ?? null;
    const info = doc(".single_left td[style*=justify]").first()[0] ?? null;
    const overviewElement = info ? findFirst(doc, info, "p:not(:has(span))") : null;
    const overview = overviewElement ? doc(overviewElement).text().trim() : null;
    const ratingText = doc("span:contains(TMDB) b").first().text().trim();
    const rating = ratingText && Number.isFinite(Number.parseFloat(ratingText))
      ? Number.parseFloat(ratingText)
      : null;

    const genres: Genre[] = [];
    const cast: People[] = [];
    const metadataElement = info ? findFirst(doc, info, "p:has(span:contains(Género))") : null;
    const metadata = metadataElement ? doc(metadataElement) : null;
    metadata?.children().each((_, element) => {
      const text = elementText(doc, element);
      if (text.startsWith("Género:")) {
        for (const link of findLinks(doc, element)) genres.push(new Genre({ id: attr(link, "href"), name: elementText(doc, link) }));
      } else if (text.startsWith("Elenco:")) {
        for (const link of findLinks(doc, element)) cast.push(new People({ id: attr(link, "href"), name: elementText(doc, link) }));
      }
    });

    const trailer = doc("#playeroptionsul li.dooplay_player_option_trailer[data-option]").first().attr("data-option") ?? null;

    return new Movie({
      id,
      title,
      overview,
      trailer,
      rating,
      poster,
      genres,
      cast,
    });
  }

  async getTvShow(id: string): Promise<TvShow> {
    const doc = await this.page(id);
    const title = doc(".single_left h1").first().text();
    const poster = doc(".single_left table img").first().attr("data-src") ?? null;
    const info = doc(".single_left td[style*=justify]").first()[0] ?? null;
    const overviewElement = info ? findFirst(doc, info, "p:not(:has(span))") : null;
    const overview = overviewElement ? doc(overviewElement).text().trim() : null;
    const ratingText = doc("span:contains(TMDB) b").first().text().trim();
    const rating = ratingText && Number.isFinite(Number.parseFloat(ratingText))
      ? Number.parseFloat(ratingText)
      : null;

    const genres: Genre[] = [];
    const cast: People[] = [];
    const metadataElement = info ? findFirst(doc, info, "p:has(span:contains(Género))") : null;
    const metadata = metadataElement ? doc(metadataElement) : null;
    metadata?.children().each((_, element) => {
      const text = elementText(doc, element);
      if (text.startsWith("Género:")) {
        for (const link of findLinks(doc, element)) genres.push(new Genre({ id: attr(link, "href"), name: elementText(doc, link) }));
      } else if (text.startsWith("Elenco:")) {
        for (const link of findLinks(doc, element)) cast.push(new People({ id: attr(link, "href"), name: elementText(doc, link) }));
      }
    });

    const seasonNumbers = new Set<number>();
    doc(".mark-1 .numerando").each((_, element) => {
      const match = /S(\d+)-/.exec(elementText(doc, element));
      if (match) seasonNumbers.add(Number(match[1]));
    });
    const seasons = [...seasonNumbers]
      .sort((a, b) => a - b)
      .map((number) => new Season({ id: `${id}|${number}`, number, title: `Temporada ${number}` }));

    let trailer: string | null = null;
    for (const script of doc("script").toArray()) {
      const data = scriptText(doc, script);
      if (!data.includes("#trailerazo") || !data.includes(".src")) continue;
      const line = data.split(/\r?\n/).find((value) => value.includes("#trailerazo") && value.includes(".src"));
      const match = line ? /['"](https?:\/\/[^'"]+)['"]/.exec(line) : null;
      if (match) {
        trailer = match[1].replace(/^["']+|["']+$/g, "");
        break;
      }
    }

    return new TvShow({
      id,
      title,
      overview,
      trailer,
      rating,
      poster,
      seasons,
      genres,
      cast,
    });
  }

  async getEpisodesBySeason(id: string, season?: number): Promise<Episode[]> {
    let url = id;
    let seasonNumber = season ?? 0;
    if (season === undefined) {
      const [rawUrl, rawSeason] = id.split("|");
      url = rawUrl;
      seasonNumber = Number.parseInt(rawSeason ?? "0", 10) || 0;
    }

    const doc = await this.page(url);
    const episodes: Episode[] = [];
    doc(".mark-1").each((_, element) => {
      const numerando = findFirst(doc, element, ".numerando");
      if (!numerando) return;
      const numerandoText = elementText(doc, numerando);
      if (!numerandoText.startsWith(`S${seasonNumber}-`)) return;

      const anchor = findFirst(doc, element, ".episodiotitle a");
      const number = Number.parseInt(numerandoText.substring(numerandoText.indexOf("-E") + 2), 10) || 0;
      const href = anchor ? attr(anchor, "href") : "";
      const title = (anchor ? elementText(doc, anchor) : "") || `Episodio ${number}`;
      const image = findFirst(doc, element, "div.imagen img");
      const poster = image ? attr(image, "data-src") || null : null;

      episodes.push(new Episode({ id: href, number, title, poster }));
    });
    return episodes;
  }

  async getServers(id: string, _type: VideoType): Promise<VideoServer[]> {
    try {
      const doc = await this.page(id);
      const servers: VideoServer[] = [];
      doc("#playeroptionsul li[data-option]").each((_, element) => {
        const className = attr(element, "class");
        if (className.split(/\s+/).includes("dooplay_player_option_trailer")) return;
        const text = elementText(doc, element);
        if (text.toLowerCase().includes("trailer")) return;
        servers.push(new VideoServer({ id: attr(element, "data-option"), name: `${text} [LAT]` }));
      });
      return servers;
    } catch {
      return [];
    }
  }

  async getVideo(server: VideoServer): Promise<Video> {
    return extractors.extract(server.id, server);
  }

  async getGenre(genre: string, page = 1): Promise<Genre> {
    try {
      const doc = await this.page(`${this.baseUrl}/${genre}/page/${page}`);
      const shows = this.parseShows(doc, doc("article.item[id^=post-]").toArray());
      const rawName = genre.substring(genre.lastIndexOf("/") + 1).replaceAll("-", " ");
      const name = rawName ? rawName[0].toUpperCase() + rawName.slice(1) : rawName;
      return new Genre({ id: genre, name, shows });
    } catch {
      return new Genre({ id: genre, name: "Error" });
    }
  }

  async getPeople(id: string, page = 1): Promise<People> {
    try {
      const trimmed = id.replace(this.baseUrl, "").replace(/^\/+|\/+$/g, "");
      let url = id.startsWith("http") ? id.replace(/\/+$/g, "") : `${this.baseUrl}/${trimmed}`;
      if (page > 1) url += `/page/${page}`;

      const doc = await this.page(url);
      const title =
        doc("#contenedor .module .content.right.normal h1 span").first().text() ||
        doc(".single_left h1").first().text() ||
        doc("h1").first().text() ||
        "";
      const filmography = this.parseShows(doc, doc("article.item[id^=post-]").toArray());
      return new People({ id, name: title, filmography });
    } catch {
      return new People({ id, name: "" });
    }
  }
}

/* ------------------------------------------------------------------ */
/* Ayudas de Cheerio (equivalentes a Element.selectFirst/attr/text)    */
/* ------------------------------------------------------------------ */

function findFirst($: CheerioAPI, element: Element, selector: string): Element | null {
  return $(element).find(selector).first()[0] ?? null;
}

function findLinks($: CheerioAPI, element: Element): Element[] {
  return $(element).find("a").toArray();
}

function attr(element: Element, name: string): string {
  return element.attribs?.[name] ?? "";
}

function elementText($: CheerioAPI, element: Element): string {
  return $(element).text().trim();
}

/** Jsoup `Element.data()` devuelve el contenido crudo de un <script>. */
function scriptText($: CheerioAPI, element: Element): string {
  return $(element).text();
}
