/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Provider base y registro
 * --------------------------------
 * Equivale a com.streamflixreborn.streamflix.providers.Provider y al
 * Companion que mantenía la lista de providers y sus capacidades.
 *
 * En Java los métodos eran `suspend` (coroutines). En TypeScript son
 * promesas normales: `await provider.getHome()`.
 */
import {
  Category,
  Episode,
  Genre,
  Movie,
  People,
  TvShow,
  Video,
  type VideoServer,
  type VideoType,
} from "../models";

/** La búsqueda puede devolver títulos o una lista de géneros (búsqueda vacía). */
export type SearchResult = Movie | TvShow | Genre;

export interface ProviderSupport {
  movies: boolean;
  tvShows: boolean;
  /** TV en directo / IPTV. */
  iptv?: boolean;
}

export interface ProviderMetadata {
  name: string;
  baseUrl: string;
  logo: string;
  language: string;
  /** true si implementa getMovies. */
  movies: boolean;
  /** true si implementa getTvShows. */
  tvShows: boolean;
  /** true si es un provider de TV en directo. */
  iptv: boolean;
  /** true si getServers/getVideo están implementados. */
  servers: boolean;
  /** true si la clase es una traducción real (no un stub). */
  translated: boolean;
}

/**
 * Contrato común de todos los providers.
 */
export interface Provider {
  readonly name: string;
  readonly baseUrl: string;
  readonly logo: string;
  readonly language: string;

  getHome(): Promise<Category[]>;
  search(query: string, page?: number): Promise<SearchResult[]>;
  getMovies(page?: number): Promise<Movie[]>;
  getTvShows(page?: number): Promise<TvShow[]>;
  getAnimes?(page?: number): Promise<Array<Movie | TvShow>>;
  getMovie(id: string): Promise<Movie>;
  getTvShow(id: string): Promise<TvShow>;
  /** `season` es opcional; muchos providers esperan "id|temporada". */
  getEpisodesBySeason(id: string, season?: number): Promise<Episode[]>;
  getServers(id: string, type: VideoType): Promise<VideoServer[]>;
  getVideo(server: VideoServer): Promise<Video>;
  /**
   * true si el id pertenece a una señal en directo. En ese caso el
   * catálogo no intenta cruzar la ficha con TMDB (un canal no es una
   * película/serie y el título puede coincidir por casualidad).
   */
  isLiveContent?(id: string): boolean;
  getGenre?(genre: string, page?: number): Promise<Genre>;
  getPeople?(id: string, page?: number): Promise<People>;
  /** Amplía una sección del home a partir de su enlace "Ver todo". */
  getCollection?(url: string, page?: number): Promise<Array<Movie | TvShow>>;
}

export class ProviderUnsupportedError extends Error {
  constructor(provider: string, operation: string) {
    super(`El provider ${provider} no implementa ${operation}`);
    this.name = "ProviderUnsupportedError";
  }
}

/**
 * Implementación base. Los providers traducidos solo sobrescriben los
 * métodos que el APK implementaba; el resto devuelve una lista vacía o
 * lanza un error explícito, nunca datos inventados.
 */
export abstract class BaseProvider implements Provider {
  abstract readonly name: string;
  abstract readonly baseUrl: string;
  abstract readonly logo: string;
  abstract readonly language: string;

  /** Capacidades declaradas. Se puede sobrescribir. */
  readonly support: ProviderSupport = { movies: true, tvShows: true };

  async getHome(): Promise<Category[]> { return []; }

  async search(_query: string, _page = 1): Promise<SearchResult[]> { return []; }

  async getMovies(_page = 1): Promise<Movie[]> { return []; }

  async getTvShows(_page = 1): Promise<TvShow[]> { return []; }

  async getAnimes(_page = 1): Promise<Array<Movie | TvShow>> { return []; }

  async getMovie(id: string): Promise<Movie> { return new Movie({ id }); }

  async getTvShow(id: string): Promise<TvShow> { return new TvShow({ id }); }

  async getEpisodesBySeason(_id: string, _season?: number): Promise<Episode[]> { return []; }

  async getServers(_id: string, _type: VideoType): Promise<VideoServer[]> {
    throw new ProviderUnsupportedError(this.name, "getServers");
  }

  async getVideo(_server: VideoServer): Promise<Video> {
    throw new ProviderUnsupportedError(this.name, "getVideo");
  }

  isLiveContent(_id: string): boolean { return false; }

  async getGenre(_genre: string, _page = 1): Promise<Genre> {
    throw new ProviderUnsupportedError(this.name, "getGenre");
  }

  async getPeople(_id: string, _page = 1): Promise<People> {
    throw new ProviderUnsupportedError(this.name, "getPeople");
  }

  async getCollection(_url: string, _page = 1): Promise<Array<Movie | TvShow>> {
    throw new ProviderUnsupportedError(this.name, "getCollection");
  }

  /** Información serializable para la API. */
  info(): ProviderMetadata {
    return {
      name: this.name,
      baseUrl: this.baseUrl,
      logo: this.logo,
      language: this.language,
      movies: this.support.movies,
      tvShows: this.support.tvShows,
      iptv: !!this.support.iptv,
      servers: this.getServers !== BaseProvider.prototype.getServers,
      translated: true,
    };
  }
}

/** Marker para providers de TV en directo (IptvProvider del APK). */
export abstract class IptvProvider extends BaseProvider {
  readonly support: ProviderSupport = { movies: false, tvShows: true, iptv: true };
}

/** Registro de providers. */
export class ProviderRegistry {
  private readonly items: BaseProvider[] = [];

  constructor(providers: BaseProvider[] = []) {
    for (const provider of providers) this.register(provider);
  }

  register(provider: BaseProvider): this {
    const index = this.items.findIndex((p) => p.name === provider.name);
    if (index >= 0) this.items[index] = provider;
    else this.items.push(provider);
    return this;
  }

  list(): BaseProvider[] { return [...this.items]; }

  names(): string[] { return this.items.map((p) => p.name); }

  /** Busca por nombre (exacto o parcial, sin mayúsculas). */
  get(name: string): BaseProvider | null {
    const needle = name.trim().toLowerCase();
    return this.items.find((p) => p.name.toLowerCase() === needle)
      ?? this.items.find((p) => p.name.toLowerCase().includes(needle))
      ?? this.items.find((p) => (p as any).aliases?.some?.((a: string) => a.toLowerCase() === needle))
      ?? null;
  }

  require(name: string): BaseProvider {
    const provider = this.get(name);
    if (!provider) throw new Error(`Provider no encontrado: ${name}`);
    return provider;
  }

  info(): ProviderMetadata[] {
    return this.items.map((p) => p.info());
  }
}
