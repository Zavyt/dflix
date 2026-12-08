/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Modelos de la capa de providers/extractores
 * ---------------------------------------------------
 * Traducción a TypeScript de los modelos Java de StreamFlix Reborn
 * (com/streamflixreborn/streamflix/models):
 *
 *   Movie, TvShow, Episode, Season, Category, Genre, People, Video.
 *
 * En Java estos modelos son clases Kotlin descompiladas con getters,
 * setters, copy() y equals(). En JavaScript no hacen falta getters:
 * se usan propiedades públicas. Para no perder compatibilidad con el
 * código original, cada clase ofrece además los alias `getX()`/`setX()`
 * más habituales y `toJSON()` para servir respuestas de la API.
 */

/* ------------------------------------------------------------------ */
/* Tipos básicos                                                       */
/* ------------------------------------------------------------------ */

/** Tipo de contenido que maneja la app. */
export type MediaKind = "movie" | "tv" | "anime" | "episode";

/** Una persona del reparto o del equipo. */
export interface PeopleInit {
  id?: string;
  name?: string;
  image?: string | null;
  biography?: string | null;
  placeOfBirth?: string | null;
  birthday?: string | null;
  deathday?: string | null;
  filmography?: Show[];
  role?: string | null;
  character?: string | null;
  job?: string | null;
  order?: number;
}

export class People {
  id = "";
  name = "";
  image: string | null = null;
  biography: string | null = null;
  placeOfBirth: string | null = null;
  birthday: string | null = null;
  deathday: string | null = null;
  filmography: Show[] = [];
  /** Papel interpretado (actor) o trabajo (director, guionista…). */
  role: string | null = null;
  character: string | null = null;
  job: string | null = null;
  order = 0;

  constructor(init: PeopleInit | string = {}) {
    if (typeof init === "string") init = { name: init };
    Object.assign(this, init);
    this.id = String(this.id ?? "");
  }

  getName(): string { return this.name; }
  getImage(): string | null { return this.image; }
  toJSON(): PeopleInit { return { ...this }; }
}

/** Un género (acción, comedia, drama…). */
export interface GenreInit {
  id?: string;
  name?: string;
  shows?: Show[];
}

export class Genre {
  id = "";
  name = "";
  shows: Show[] = [];

  constructor(init: GenreInit | string = {}) {
    if (typeof init === "string") init = { name: init };
    Object.assign(this, init);
    this.id = String(this.id ?? "");
  }

  getName(): string { return this.name; }
  getShows(): Show[] { return this.shows; }
  toJSON(): GenreInit { return { ...this }; }
}

/** Un subtítulo asociado a un vídeo. */
export interface SubtitleInit {
  label?: string;
  file?: string;
  /** Idioma ISO-639-1/2 (es, en, fr…). */
  language?: string;
  default?: boolean;
  initialDefault?: boolean;
}

export class Subtitle {
  label = "";
  file = "";
  language = "";
  default = false;
  initialDefault = false;

  constructor(init: SubtitleInit | string = {}) {
    if (typeof init === "string") init = { file: init };
    Object.assign(this, init);
  }

  toJSON(): SubtitleInit { return { ...this }; }
}

/* ------------------------------------------------------------------ */
/* Video                                                               */
/* ------------------------------------------------------------------ */

/**
 * Tipo de contenido que se está pidiendo a un provider para resolver
 * los servidores. Equivale a `Video.Type.Movie`, `Video.Type.Episode`
 * y compañía del código Java.
 */
export interface VideoTypeMovie {
  kind: "movie";
  id: string;
  title?: string;
  releaseDate?: string | null;
  poster?: string | null;
  imdbId?: string | null;
  tmdbId?: string | number | null;
}

export interface VideoTypeEpisode {
  kind: "episode";
  id: string;
  title?: string;
  number?: number;
  season?: number;
  poster?: string | null;
  overview?: string | null;
  tvShow?: { id?: string; title?: string; poster?: string | null; imdbId?: string | null } | null;
  tmdbId?: string | number | null;
}

export type VideoType = VideoTypeMovie | VideoTypeEpisode;

/** Un servidor de vídeo ofrecido por un provider. */
export interface VideoServerInit {
  id?: string;
  name?: string;
  /** URL del reproductor/embed que se pasa a los extractores. */
  src?: string;
  video?: Video | VideoInit | null;
}

export class VideoServer {
  id = "";
  name = "";
  src = "";
  video: Video | null = null;

  constructor(init: VideoServerInit | string = {}) {
    if (typeof init === "string") init = { src: init };
    Object.assign(this, init);
    this.id = String(this.id ?? "");
    this.name = String(this.name ?? "");
    this.src = String(this.src ?? "");
    this.video = this.video instanceof Video ? this.video : this.video ? new Video(this.video) : null;
  }

  getId(): string { return this.id; }
  getName(): string { return this.name; }
  getSrc(): string { return this.src; }
  toJSON(): VideoServerInit {
    return { id: this.id, name: this.name, src: this.src, ...(this.video ? { video: this.video.toJSON() } : {}) };
  }
}

/** Un vídeo reproducible (mp4, HLS, iframe…) con sus cabeceras. */
export interface VideoInit {
  source?: string;
  subtitles?: (Subtitle | SubtitleInit)[];
  headers?: Record<string, string> | null;
  /** "mp4", "hls", "iframe", "torrent"… */
  type?: string | null;
  /** Códec de vídeo que anuncia el provider: "H264", "H265", "HEVC"… */
  codec?: string | null;
  /** Duración conocida del vídeo en segundos (0 o null si el provider no la da). */
  duration?: number | null;
  /** Idiomas de audio en el orden de los PIDs del contenedor ("por,spa,eng"). */
  audio?: string | null;
  /** Índice de la primera pista en español; null si no se detectó ninguna. */
  audioIndex?: number | null;
  /** Cantidad de pistas de audio anunciadas por el provider. */
  audioCount?: number | null;
  extraBuffering?: boolean;
  useServerSubtitleSetting?: boolean;
  maintainToken?: boolean;
}

export class Video {
  source = "";
  subtitles: Subtitle[] = [];
  headers: Record<string, string> | null = null;
  type: string | null = null;
  codec: string | null = null;
  duration: number | null = null;
  audio: string | null = null;
  audioIndex: number | null = null;
  audioCount: number | null = null;
  extraBuffering = false;
  useServerSubtitleSetting = false;
  maintainToken = false;

  constructor(init: VideoInit | string = {}) {
    if (typeof init === "string") init = { source: init };
    Object.assign(this, init);
    this.subtitles = (this.subtitles || []).map((s) => (s instanceof Subtitle ? s : new Subtitle(s)));
  }

  getSource(): string { return this.source; }
  getType(): string | null { return this.type; }
  getHeaders(): Record<string, string> | null { return this.headers; }

  /** Devuelve una copia con los campos indicados sustituidos. */
  copy(patch: Partial<VideoInit> = {}): Video {
    return new Video({ ...this.toJSON(), ...patch });
  }

  toJSON(): VideoInit {
    return {
      source: this.source,
      subtitles: this.subtitles.map((s) => s.toJSON()),
      headers: this.headers,
      type: this.type,
      codec: this.codec,
      duration: this.duration,
      audio: this.audio,
      audioIndex: this.audioIndex,
      audioCount: this.audioCount,
      extraBuffering: this.extraBuffering,
      useServerSubtitleSetting: this.useServerSubtitleSetting,
      maintainToken: this.maintainToken,
    };
  }

  /* Atajos equivalentes a las clases internas Video.Type del Java. */
  static movie(id: string, extra: Omit<VideoTypeMovie, "kind" | "id"> = {}): VideoTypeMovie {
    return { kind: "movie", id, ...extra };
  }

  static episode(id: string, extra: Omit<VideoTypeEpisode, "kind" | "id"> = {}): VideoTypeEpisode {
    return { kind: "episode", id, ...extra };
  }
}

/* ------------------------------------------------------------------ */
/* Show / Season / Episode                                             */
/* ------------------------------------------------------------------ */

/** Interfaz común de las películas y las series. */
export interface Show {
  id: string;
  title: string;
  overview?: string | null;
  poster?: string | null;
  banner?: string | null;
  released?: string | null;
  rating?: number | null;
  providerName?: string | null;
  mediaKind?: MediaKind;
  genres?: Genre[];
  cast?: People[];
  directors?: People[];
}

/** Una temporada de una serie. */
export interface SeasonInit {
  id?: string;
  number?: number;
  title?: string | null;
  poster?: string | null;
  overview?: string | null;
  episodes?: (Episode | EpisodeInit)[];
  tvShow?: TvShow | null;
}

export class Season {
  id = "";
  number = 0;
  title: string | null = null;
  poster: string | null = null;
  overview: string | null = null;
  episodes: Episode[] = [];
  tvShow: TvShow | null = null;

  constructor(init: SeasonInit | number = {}) {
    if (typeof init === "number") init = { number: init };
    Object.assign(this, init);
    this.id = String(this.id ?? "");
    this.number = Number(this.number ?? 0);
    this.episodes = (this.episodes || []).map((e) => (e instanceof Episode ? e : new Episode(e)));
  }

  getNumber(): number { return this.number; }
  getEpisodes(): Episode[] { return this.episodes; }
  toJSON(): SeasonInit {
    return {
      id: this.id,
      number: this.number,
      title: this.title,
      poster: this.poster,
      overview: this.overview,
      episodes: this.episodes.map((e) => e.toJSON()),
    };
  }
}

/** Un episodio de una serie. */
export interface EpisodeInit {
  id?: string;
  number?: number;
  title?: string | null;
  overview?: string | null;
  poster?: string | null;
  released?: string | null;
  runtime?: number | null;
  season?: Season | number | null;
  tvShow?: TvShow | { id?: string; title?: string } | null;
  watched?: boolean;
  watchedDate?: string | null;
}

export class Episode {
  id = "";
  number = 0;
  title: string | null = null;
  overview: string | null = null;
  poster: string | null = null;
  released: string | null = null;
  runtime: number | null = null;
  season: Season | null = null;
  tvShow: TvShow | null = null;
  watched = false;
  watchedDate: string | null = null;

  constructor(init: EpisodeInit | number = {}) {
    if (typeof init === "number") init = { number: init };
    const season = typeof init.season === "number" ? new Season({ number: init.season }) : init.season ?? null;
    const tvShow = init.tvShow instanceof TvShow ? init.tvShow : init.tvShow ? new TvShow(init.tvShow) : null;
    Object.assign(this, init, { season, tvShow });
    this.id = String(this.id ?? "");
    this.number = Number(this.number ?? 0);
  }

  getNumber(): number { return this.number; }
  getTitle(): string | null { return this.title; }
  getPoster(): string | null { return this.poster; }
  getOverview(): string | null { return this.overview; }
  toJSON(): EpisodeInit {
    return {
      id: this.id,
      number: this.number,
      title: this.title,
      overview: this.overview,
      poster: this.poster,
      released: this.released,
      runtime: this.runtime,
      season: this.season ? this.season.number : null,
      tvShow: this.tvShow ? { id: this.tvShow.id, title: this.tvShow.title } : null,
      watched: this.watched,
      watchedDate: this.watchedDate,
    };
  }
}

/** Una película. */
export interface MovieInit {
  id?: string;
  title?: string;
  overview?: string | null;
  released?: string | null;
  runtime?: number | null;
  trailer?: string | null;
  quality?: string | null;
  rating?: number | null;
  poster?: string | null;
  banner?: string | null;
  imdbId?: string | null;
  tmdbId?: string | number | null;
  providerName?: string | null;
  genres?: (Genre | GenreInit | string)[];
  directors?: (People | PeopleInit | string)[];
  cast?: (People | PeopleInit | string)[];
  recommendations?: (Movie | TvShow)[];
  isFavorite?: boolean;
}

export class Movie implements Show {
  id = "";
  title = "";
  overview: string | null = null;
  released: string | null = null;
  runtime: number | null = null;
  trailer: string | null = null;
  quality: string | null = null;
  rating: number | null = null;
  poster: string | null = null;
  banner: string | null = null;
  imdbId: string | null = null;
  tmdbId: string | number | null = null;
  providerName: string | null = null;
  genres: Genre[] = [];
  directors: People[] = [];
  cast: People[] = [];
  recommendations: (Movie | TvShow)[] = [];
  isFavorite = false;
  mediaKind: MediaKind = "movie";

  constructor(init: MovieInit | string = {}) {
    if (typeof init === "string") init = { id: init };
    Object.assign(this, init);
    this.id = String(this.id ?? "");
    this.genres = (this.genres || []).map((g) => (g instanceof Genre ? g : new Genre(g)));
    this.directors = (this.directors || []).map((p) => (p instanceof People ? p : new People(p)));
    this.cast = (this.cast || []).map((p) => (p instanceof People ? p : new People(p)));
  }

  getTitle(): string { return this.title; }
  getOverview(): string | null { return this.overview; }
  getPoster(): string | null { return this.poster; }
  getBanner(): string | null { return this.banner; }
  getReleased(): string | null { return this.released; }
  getGenres(): Genre[] { return this.genres; }
  getCast(): People[] { return this.cast; }
  toJSON(): MovieInit { return { ...this, mediaKind: undefined } as MovieInit; }
}

/** Una serie (incluye anime: `isAnime`). */
export interface TvShowInit {
  id?: string;
  title?: string;
  overview?: string | null;
  released?: string | null;
  runtime?: number | null;
  trailer?: string | null;
  quality?: string | null;
  rating?: number | null;
  poster?: string | null;
  banner?: string | null;
  imdbId?: string | null;
  tmdbId?: string | number | null;
  providerName?: string | null;
  seasons?: (Season | SeasonInit | number)[];
  genres?: (Genre | GenreInit | string)[];
  directors?: (People | PeopleInit | string)[];
  cast?: (People | PeopleInit | string)[];
  recommendations?: (Movie | TvShow)[];
  isFavorite?: boolean;
  isWatching?: boolean;
  isAnime?: boolean;
  /** Total de episodios que anuncia el provider (volumeCount en Xuper). */
  episodeCount?: number | null;
  lastPlayedEpisode?: Episode | null;
  lastPlayedEpisodeId?: string | null;
}

export class TvShow implements Show {
  id = "";
  title = "";
  overview: string | null = null;
  released: string | null = null;
  runtime: number | null = null;
  trailer: string | null = null;
  quality: string | null = null;
  rating: number | null = null;
  poster: string | null = null;
  banner: string | null = null;
  imdbId: string | null = null;
  tmdbId: string | number | null = null;
  providerName: string | null = null;
  seasons: Season[] = [];
  genres: Genre[] = [];
  directors: People[] = [];
  cast: People[] = [];
  recommendations: (Movie | TvShow)[] = [];
  isFavorite = false;
  isWatching = true;
  isAnime = false;
  lastPlayedEpisode: Episode | null = null;
  lastPlayedEpisodeId: string | null = null;
  episodeCount: number | null = null;
  mediaKind: MediaKind = "tv";

  constructor(init: TvShowInit | string = {}) {
    if (typeof init === "string") init = { id: init };
    Object.assign(this, init);
    this.id = String(this.id ?? "");
    this.seasons = (this.seasons || []).map((s) => (typeof s === "number" ? new Season({ number: s }) : s instanceof Season ? s : new Season(s)));
    this.genres = (this.genres || []).map((g) => (g instanceof Genre ? g : new Genre(g)));
    this.directors = (this.directors || []).map((p) => (p instanceof People ? p : new People(p)));
    this.cast = (this.cast || []).map((p) => (p instanceof People ? p : new People(p)));
    if (this.isAnime) this.mediaKind = "anime";
  }

  getTitle(): string { return this.title; }
  getOverview(): string | null { return this.overview; }
  getPoster(): string | null { return this.poster; }
  getBanner(): string | null { return this.banner; }
  getSeasons(): Season[] { return this.seasons; }
  getEpisodes(): Episode[] { return this.seasons.flatMap((s) => s.episodes); }
  getGenres(): Genre[] { return this.genres; }
  getCast(): People[] { return this.cast; }
  toJSON(): TvShowInit { return { ...this, mediaKind: undefined } as TvShowInit; }
}

/* ------------------------------------------------------------------ */
/* Categoría (fila de la pantalla de inicio)                           */
/* ------------------------------------------------------------------ */

export interface CategoryInit {
  name?: string;
  list?: (Movie | TvShow | Genre | People)[];
  selectedIndex?: number;
  itemSpacing?: number;
  /** Enlace "Ver todo" que ofrece el provider para ampliar la sección. */
  moreUrl?: string | null;
}

export class Category {
  /** Cadena vacía = fila destacada. */
  name = "";
  list: (Movie | TvShow | Genre | People)[] = [];
  selectedIndex = 0;
  itemSpacing = 0;
  moreUrl: string | null = null;

  constructor(init: CategoryInit | string = {}) {
    if (typeof init === "string") init = { name: init };
    Object.assign(this, init);
  }

  getName(): string { return this.name; }
  getList(): (Movie | TvShow | Genre | People)[] { return this.list; }
  toJSON(): CategoryInit { return { ...this }; }

  static readonly FEATURED = "";
  static readonly CONTINUE_WATCHING = "Continue Watching";
  static readonly FAVORITE_MOVIES = "Favorite movies";
  static readonly FAVORITE_TV_SHOWS = "Favorite TV shows";
  static readonly RECENTLY_WATCHED = "Recently Watched";
}

/** Alias histórico usado por el código Java (AppAdapter.Item). */
export type AppItem = Movie | TvShow | Genre | People | Category;

export default {
  Movie,
  TvShow,
  Episode,
  Season,
  Category,
  Genre,
  People,
  Video,
  VideoServer,
  Subtitle,
};
