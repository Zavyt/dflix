/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Cliente TMDB para providers
 * ----------------------------------
 * Versión ligera de TMDb3/TmdbUtils del APK. Reutiliza la clave del
 * servidor (TMDB_API_KEY) y expone las consultas que usan los providers.
 * La API pública es `tmdb3`, con métodos crudos y ayudas de mapeo.
 */
import { tmdbConfigured, tmdbFetch } from "../tmdb";
import { Movie, TvShow, Episode, Genre, People, Season } from "../models";

export const TMDB_IMAGE_BASE = "https://image.tmdb.org/t/p/";

/** Añade la base de imágenes a un poster_path (null si no hay path). */
export function imageUrl(path: string | null | undefined, size = "original"): string | null {
  if (!path) return null;
  if (/^https?:/i.test(path)) return path;
  return `${TMDB_IMAGE_BASE}${size}${path.startsWith("/") ? "" : "/"}${path}`;
}

export interface TmdbPage<T = any> {
  page: number;
  results: T[];
  total_pages: number;
  total_results: number;
}

function toGenreList(ids: number[] | undefined, names?: { id: number; name: string }[]): Genre[] {
  if (names) return names.map((g) => new Genre({ id: String(g.id), name: g.name }));
  return (ids || []).map((id) => new Genre({ id: String(id), name: String(id) }));
}

/** Convierte un resultado de TMDB (movie) a nuestro modelo Movie. */
export function mapTmdbMovie(item: any, providerName?: string): Movie {
  const genres: Genre[] = (item.genres || []).map((g: any) => new Genre({ id: String(g.id), name: g.name }));
  const cast: People[] = (item.credits?.cast || []).slice(0, 20).map((p: any) => new People({
    id: String(p.id), name: p.name, image: imageUrl(p.profile_path, "w500"),
    character: p.character, order: p.order,
  }));
  const directors: People[] = (item.credits?.crew || [])
    .filter((p: any) => p.job === "Director")
    .map((p: any) => new People({ id: String(p.id), name: p.name, image: imageUrl(p.profile_path, "w500"), job: "Director" }));
  return new Movie({
    id: String(item.id),
    tmdbId: item.id,
    title: item.title || item.original_title || "",
    overview: item.overview || null,
    released: item.release_date || null,
    runtime: item.runtime ?? null,
    rating: item.vote_average ? Math.round(item.vote_average * 10) / 10 : null,
    poster: imageUrl(item.poster_path, "w500"),
    banner: imageUrl(item.backdrop_path, "original"),
    imdbId: item.imdb_id || item.external_ids?.imdb_id || null,
    providerName: providerName || null,
    genres,
    cast,
    directors,
    recommendations: (item.recommendations?.results || []).slice(0, 20).map((r: any) => mapTmdbMovie(r, providerName)),
    trailer: youtubeTrailer(item.videos?.results),
  });
}

/** Convierte un resultado de TMDB (tv) a nuestro modelo TvShow. */
export function mapTmdbTv(item: any, providerName?: string): TvShow {
  const genres: Genre[] = (item.genres || []).map((g: any) => new Genre({ id: String(g.id), name: g.name }));
  const cast: People[] = (item.credits?.cast || []).slice(0, 20).map((p: any) => new People({
    id: String(p.id), name: p.name, image: imageUrl(p.profile_path, "w500"), character: p.character, order: p.order,
  }));
  const seasons: Season[] = (item.seasons || []).map((s: any) => new Season({
    id: `${item.id}|${s.season_number}`,
    number: s.season_number,
    title: s.name || null,
    poster: imageUrl(s.poster_path, "w500"),
    overview: s.overview || null,
  }));
  return new TvShow({
    id: String(item.id),
    tmdbId: item.id,
    title: item.name || item.original_name || "",
    overview: item.overview || null,
    released: item.first_air_date || null,
    runtime: item.episode_run_time?.[0] ?? null,
    rating: item.vote_average ? Math.round(item.vote_average * 10) / 10 : null,
    poster: imageUrl(item.poster_path, "w500"),
    banner: imageUrl(item.backdrop_path, "original"),
    imdbId: item.external_ids?.imdb_id || null,
    providerName: providerName || null,
    seasons,
    genres,
    cast,
    trailer: youtubeTrailer(item.videos?.results),
    isAnime: (item.genres || []).some((g: any) => g.id === 16) && item.original_language === "ja",
  });
}

export function mapTmdbEpisode(item: any, tvShow?: TvShow, season?: number): Episode {
  return new Episode({
    id: `${tvShow?.id || item.show_id || ""}|${season ?? item.season_number}|${item.episode_number}`,
    number: item.episode_number ?? 0,
    title: item.name || null,
    overview: item.overview || null,
    poster: imageUrl(item.still_path, "w500"),
    released: item.air_date || null,
    runtime: item.runtime ?? null,
    season: season ?? item.season_number ?? null,
    tvShow: tvShow || null,
  });
}

export function youtubeTrailer(videos: any[] | undefined): string | null {
  if (!videos?.length) return null;
  const video = videos.find((v) => v.site === "YouTube" && (v.type === "Trailer" || v.type === "Teaser"))
    || videos.find((v) => v.site === "YouTube") || videos[0];
  return video ? `https://www.youtube.com/watch?v=${video.key}` : null;
}

/* ------------------------------- Cliente ------------------------------ */

export interface TmdbQuery {
  [key: string]: string | number | boolean | undefined | null;
}

const GENRES_MOVIE: Record<number, string> = {
  28: "Acción", 12: "Aventura", 16: "Animación", 35: "Comedia", 80: "Crimen", 99: "Documental",
  18: "Drama", 10751: "Familia", 14: "Fantasía", 36: "Historia", 27: "Terror", 10402: "Música",
  9648: "Misterio", 10749: "Romance", 878: "Ciencia ficción", 10770: "Película de TV",
  53: "Suspenso", 10752: "Bélica", 37: "Western",
};

const GENRES_TV: Record<number, string> = {
  10759: "Acción y aventura", 16: "Animación", 35: "Comedia", 80: "Crimen", 99: "Documental",
  18: "Drama", 10751: "Familia", 10762: "Infantil", 9648: "Misterio", 10763: "Noticias",
  10764: "Reality", 10765: "Sci-Fi y fantasía", 10766: "Telenovela", 10767: "Talk show",
  10768: "Guerra y política", 37: "Western",
};

/** Ayudante que imita las llamadas habituales a TMDb3 del APK. */
export const tmdb3 = {
  configured: tmdbConfigured,

  /** GET crudo a TMDB. */
  raw<T = any>(path: string, params: TmdbQuery = {}): Promise<T> {
    const clean: Record<string, string | number> = {};
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== "") clean[key] = value as string | number;
    }
    return tmdbFetch(path, clean);
  },

  getOriginal(path: string | null | undefined): string | null { return imageUrl(path, "original"); },
  getW500(path: string | null | undefined): string | null { return imageUrl(path, "w500"); },
  getW780(path: string | null | undefined): string | null { return imageUrl(path, "w780"); },
  getW1280(path: string | null | undefined): string | null { return imageUrl(path, "w1280"); },

  async discoverMovies(params: TmdbQuery = {}): Promise<TmdbPage> {
    return this.raw("/discover/movie", { language: "es-MX", ...params });
  },
  async discoverTv(params: TmdbQuery = {}): Promise<TmdbPage> {
    return this.raw("/discover/tv", { language: "es-MX", ...params });
  },
  async popularMovies(page = 1, language = "es-MX"): Promise<TmdbPage> {
    return this.raw("/movie/popular", { page, language });
  },
  async topRatedMovies(page = 1, language = "es-MX"): Promise<TmdbPage> {
    return this.raw("/movie/top_rated", { page, language });
  },
  async upcomingMovies(page = 1, language = "es-MX"): Promise<TmdbPage> {
    return this.raw("/movie/upcoming", { page, language });
  },
  async nowPlayingMovies(page = 1, language = "es-MX"): Promise<TmdbPage> {
    return this.raw("/movie/now_playing", { page, language });
  },
  async popularTv(page = 1, language = "es-MX"): Promise<TmdbPage> {
    return this.raw("/tv/popular", { page, language });
  },
  async topRatedTv(page = 1, language = "es-MX"): Promise<TmdbPage> {
    return this.raw("/tv/top_rated", { page, language });
  },
  async airingTodayTv(page = 1, language = "es-MX"): Promise<TmdbPage> {
    return this.raw("/tv/airing_today", { page, language });
  },
  async trendingAll(window: "day" | "week" = "week", page = 1, language = "es-MX"): Promise<TmdbPage> {
    return this.raw(`/trending/all/${window}`, { page, language });
  },
  async trendingMovies(window: "day" | "week" = "week", page = 1): Promise<TmdbPage> {
    return this.raw(`/trending/movie/${window}`, { page });
  },
  async trendingTv(window: "day" | "week" = "week", page = 1): Promise<TmdbPage> {
    return this.raw(`/trending/tv/${window}`, { page });
  },
  async searchMulti(query: string, page = 1, language = "es-MX"): Promise<TmdbPage> {
    return this.raw("/search/multi", { query, page, language });
  },
  async searchMovie(query: string, year?: number, page = 1, language = "es-MX"): Promise<TmdbPage> {
    return this.raw("/search/movie", { query, year, page, language });
  },
  async searchTv(query: string, year?: number, page = 1, language = "es-MX"): Promise<TmdbPage> {
    return this.raw("/search/tv", { query, year, page, language });
  },
  async movieDetails(id: number | string, append = "credits,videos,recommendations,external_ids"): Promise<any> {
    return this.raw(`/movie/${id}`, { language: "es-MX", append_to_response: append });
  },
  async tvDetails(id: number | string, append = "credits,videos,recommendations,external_ids"): Promise<any> {
    return this.raw(`/tv/${id}`, { language: "es-MX", append_to_response: append });
  },
  async seasonDetails(tvId: number | string, season: number): Promise<any> {
    return this.raw(`/tv/${tvId}/season/${season}`, { language: "es-MX" });
  },
  async personDetails(id: number | string, append = "combined_credits,external_ids"): Promise<any> {
    return this.raw(`/person/${id}`, { language: "es-MX", append_to_response: append });
  },
  async findMovieByImdb(imdbId: string): Promise<any> {
    return this.raw(`/find/${imdbId}`, { external_source: "imdb_id", language: "es-MX" });
  },
  async genreMovieList(language = "es-MX"): Promise<{ genres: { id: number; name: string }[] }> {
    return this.raw("/genre/movie/list", { language });
  },
  async genreTvList(language = "es-MX"): Promise<{ genres: { id: number; name: string }[] }> {
    return this.raw("/genre/tv/list", { language });
  },
  genresMovie: GENRES_MOVIE,
  genresTv: GENRES_TV,
};

/** TmdbUtils ligero: busca por título/año y devuelve nuestros modelos. */
export const tmdbUtils = {
  async searchMovieCandidates(title: string, year?: number | null): Promise<any[]> {
    if (!tmdbConfigured()) return [];
    const res = year
      ? await tmdb3.searchMovie(title, year)
      : await tmdb3.searchMovie(title);
    return res.results || [];
  },
  async searchTvCandidates(title: string, year?: number | null): Promise<any[]> {
    if (!tmdbConfigured()) return [];
    const res = year
      ? await tmdb3.searchTv(title, year)
      : await tmdb3.searchTv(title);
    return res.results || [];
  },
  async findBestMovieMatch(title: string, year?: number | null, providerName?: string): Promise<Movie | null> {
    const candidates = await this.searchMovieCandidates(title, year);
    const best = pickBest(candidates, title, year, "title", "release_date");
    return best ? mapTmdbMovie(best, providerName) : null;
  },
  async findBestTvMatch(title: string, year?: number | null, providerName?: string): Promise<TvShow | null> {
    const candidates = await this.searchTvCandidates(title, year);
    const best = pickBest(candidates, title, year, "name", "first_air_date");
    return best ? mapTmdbTv(best, providerName) : null;
  },
  async getMovieById(id: number | string, providerName?: string): Promise<Movie | null> {
    if (!tmdbConfigured()) return null;
    return mapTmdbMovie(await tmdb3.movieDetails(id), providerName);
  },
  async getTvShowById(id: number | string, providerName?: string): Promise<TvShow | null> {
    if (!tmdbConfigured()) return null;
    return mapTmdbTv(await tmdb3.tvDetails(id), providerName);
  },
  async getEpisodesBySeason(tvId: number | string, season: number, providerName?: string): Promise<Episode[]> {
    if (!tmdbConfigured()) return [];
    const detail = await tmdb3.seasonDetails(tvId, season);
    return (detail.episodes || []).map((e: any) => mapTmdbEpisode(e, undefined, season));
  },
};

/** Elige el resultado de TMDB más parecido (título normalizado + año). */
export function pickBest(
  candidates: any[],
  title: string,
  year: number | null | undefined,
  titleKey: string,
  dateKey: string,
): any | null {
  if (!candidates.length) return null;
  const needle = title.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
  let best: any = null;
  let bestScore = -1;
  for (const candidate of candidates) {
    const name = String(candidate[titleKey] || candidate.original_title || candidate.original_name || "")
      .toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    let score = 0;
    if (name === needle) score += 100;
    else if (name.includes(needle) || needle.includes(name)) score += 50;
    const candidateYear = Number.parseInt(String(candidate[dateKey] || "").slice(0, 4), 10);
    if (year && candidateYear === year) score += 40;
    else if (year && Math.abs((candidateYear || 0) - year) <= 1) score += 15;
    score += Number(candidate.popularity || 0) / 100;
    if (score > bestScore) { best = candidate; bestScore = score; }
  }
  return best;
}

/** Devuelve los géneros de TMDB con nombre legible a partir de ids. */
export function genreNames(ids: number[], kind: "movie" | "tv" = "movie"): Genre[] {
  const table = kind === "movie" ? GENRES_MOVIE : GENRES_TV;
  return ids.map((id) => new Genre({ id: String(id), name: table[id] || String(id) }));
}

export default tmdb3;
