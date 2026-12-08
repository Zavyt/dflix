/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Cliente TMDB del lado del servidor (Bun + Elysia)
 * ----------------------------------------------------------
 * Toda la comunicación con api.themoviedb.org ocurre AQUÍ, en el
 * servidor. La clave TMDB_API_KEY se lee solo de process.env y
 * NUNCA se envía al navegador: el cliente (public/js/tmdb.js) llama
 * a /api/* en el mismo origen y este módulo añade la clave.
 *
 * Incluye la misma lógica de normalización y elección de tráiler,
 * logo y clasificación por edad que la librería del cliente, para
 * que el SSR y los endpoints /api devuelvan los títulos ya en el
 * formato que Dflix usa en pantalla.
 */

const TMDB_BASE = "https://api.themoviedb.org/3";
const IMG_BASE = "https://image.tmdb.org/t/p/";

export const TMDB_KEY = process.env.TMDB_API_KEY?.trim() || "";
export const tmdbConfigured = () => TMDB_KEY.length > 0;

export class TmdbError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const GENRES: Record<number, string> = {
  28: "Acción", 12: "Aventura", 16: "Animación", 35: "Comedia",
  80: "Crimen", 99: "Documental", 18: "Drama", 10751: "Familia",
  14: "Fantasía", 36: "Historia", 27: "Terror", 10402: "Música",
  9648: "Misterio", 10749: "Romance", 878: "Ciencia ficción",
  53: "Suspenso", 10752: "Bélica", 37: "Western",
  10759: "Acción y aventura", 10762: "Infantil", 10763: "Noticias",
  10764: "Reality", 10765: "Sci-Fi y fantasía", 10766: "Telenovela",
  10767: "Talk show", 10768: "Guerra y política",
};

/** Petición a TMDB con la clave del servidor. Sin clave -> 503 claro. */
export async function tmdbFetch(path: string, params: Record<string, string | number> = {}): Promise<any> {
  if (!tmdbConfigured()) {
    throw new TmdbError(503, "TMDB_API_KEY no está configurada en el servidor. Ponla en el archivo .env y reinicia el servidor.");
  }
  // TMDB acepta dos formatos: la API key v3 (parámetro api_key) y el
  // Read Access Token v4 (JWT, cabecera Authorization: Bearer). El token
  // v4 empieza por "eyJ" y tiene tres partes separadas por puntos.
  const isBearer = TMDB_KEY.startsWith("eyJ") || TMDB_KEY.split(".").length === 3;
  const qs = new URLSearchParams({
    language: "es-MX",
    ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])),
  });
  if (!isBearer) qs.set("api_key", TMDB_KEY);
  const res = await fetch(`${TMDB_BASE}${path}?${qs.toString()}`, {
    headers: {
      Accept: "application/json",
      ...(isBearer ? { Authorization: `Bearer ${TMDB_KEY}` } : {}),
    },
  });
  if (!res.ok) {
    let detail = "";
    try { detail = (await res.json() as any)?.status_message || ""; } catch { /* sin cuerpo JSON */ }
    throw new TmdbError(res.status, `TMDB respondió con error ${res.status}${detail ? ": " + detail : ""}. Revisa la API key del servidor.`);
  }
  return res.json();
}

/** Normaliza un resultado crudo de TMDB al formato que usa Dflix. */
export function normalizeTmdb(item: any): any {
  const type = item.media_type === "tv" ? "tv" : item.media_type === "movie" ? "movie" : item.first_air_date ? "tv" : "movie";
  // /search y /trending traen genre_ids; el detalle trae genres[{id,name}].
  const genreIds: number[] = Array.isArray(item.genre_ids)
    ? item.genre_ids
    : Array.isArray(item.genres)
      ? item.genres.map((genre: any) => Number(genre?.id)).filter(Boolean)
      : [];
  const isAnime = genreIds.includes(16) && item.original_language === "ja";
  const date = item.release_date || item.first_air_date || "";
  return {
    id: item.id,
    adult: !!item.adult,
    rating: item.rating || null,
    rating_country: item.rating_country || null,
    media_type: isAnime ? "anime" : type,
    title: item.title || item.name || "Sin título",
    original_title: item.original_title || item.original_name || "",
    year: date ? parseInt(date.slice(0, 4), 10) : null,
    release_date: date,
    overview: item.overview || "Sin sinopsis disponible.",
    tagline: item.tagline || "",
    genres: genreIds.map((id: number) => GENRES[id]).filter(Boolean),
    vote_average: item.vote_average ? Math.round(item.vote_average * 10) / 10 : 0,
    vote_count: item.vote_count || 0,
    popularity: item.popularity || 0,
    runtime: item.runtime ?? null,
    seasons: item.number_of_seasons ?? null,
    episodes: item.number_of_episodes ?? null,
    poster_path: item.poster_path ? IMG_BASE + "w500" + item.poster_path : null,
    backdrop_path: item.backdrop_path ? IMG_BASE + "w1280" + item.backdrop_path : null,
    cast: [],
    logo_path: item.logo_path || null,
    trailer: item.trailer && item.trailer.youtube_id ? item.trailer : null,
    featured: false,
    fromTMDB: true,
  };
}

/* ------------------------- Tráilers ------------------------- */
/** Devuelve el texto de búsqueda en YouTube para el tráiler de un título («Nombre Año tráiler oficial»). */
function trailerQuery(item: any): string {
  const base = item.original_title && item.original_title !== item.title ? item.original_title : item.title || "";
  return `${base}${item.year ? " " + item.year : ""} official trailer`.trim();
}
/** Devuelve la URL de búsqueda en YouTube para el tráiler de un título (respaldo cuando TMDB no trae ninguno). */
function youtubeSearchUrl(item: any): string {
  return "https://www.youtube.com/results?search_query=" + encodeURIComponent(trailerQuery(item));
}
/** Elige el mejor tráiler de la lista de videos de TMDB: primero el oficial en español, luego el oficial en inglés, luego cualquier tráiler o teaser. */
function pickTrailer(results: any[]): any | null {
  const score = (v: any): number => {
    let s = 0;
    if (v.type === "Trailer") s += 100;
    else if (v.type === "Teaser") s += 60;
    else if (v.type === "Clip") s += 20;
    else return -1;
    if (v.official) s += 40;
    if (/official/i.test(v.name || "")) s += 10;
    if (v.size) s += Math.min(v.size, 2160) / 1000;
    return s;
  };
  const candidates = (results || []).filter((v) => v.site === "YouTube" && v.key);
  if (!candidates.length) return null;
  candidates.sort((a, b) => score(b) - score(a));
  return score(candidates[0]) < 0 ? null : candidates[0];
}
/** Devuelve el tráiler de un título con esta prioridad: TMDB, tráiler del provider y búsqueda en YouTube. */
export async function getTrailerFor(item: any): Promise<any> {
  const search = youtubeSearchUrl(item);
  // 1) TMDB manda: es la fuente más fiable y la que se usa de fondo.
  if (tmdbConfigured()) {
    try {
      const type = item.media_type === "movie" ? "movie" : "tv";
      const tmdbId = Number(item.tmdb_id) || Number(item.id) || null;
      if (tmdbId) {
        for (const lang of ["es-MX", "en-US"]) {
          const data = await tmdbFetch(`/${type}/${tmdbId}/videos`, { language: lang });
          const picked = pickTrailer(data.results);
          if (picked) {
            return {
              kind: "youtube", youtube_id: picked.key, name: picked.name || "Tráiler",
              channel: "", source: "tmdb",
              watch_url: `https://www.youtube.com/watch?v=${picked.key}`,
              embed_url: `https://www.youtube-nocookie.com/embed/${picked.key}?rel=0`,
              search_url: search,
            };
          }
        }
      }
    } catch { /* sin tráiler en TMDB: se prueba el del provider */ }
  }
  // 2) Tráiler enlazado por XuperTV u otro provider.
  if (item.trailer?.youtube_id) {
    return {
      kind: "youtube", youtube_id: item.trailer.youtube_id,
      name: item.trailer.name || "Tráiler oficial", channel: item.trailer.channel || "",
      source: "provider", watch_url: `https://www.youtube.com/watch?v=${item.trailer.youtube_id}`,
      embed_url: `https://www.youtube-nocookie.com/embed/${item.trailer.youtube_id}?rel=0`,
      search_url: search,
    };
  }
  // 3) Respaldo final: búsqueda en YouTube.
  return { kind: "search", youtube_id: null, name: "", channel: "", source: "youtube-search", watch_url: search, embed_url: null, search_url: search };
}

/* ------------------------- Logos sin fondo ------------------------- */
/** Elige el mejor logo de la lista de imágenes de TMDB: primero el PNG en español y, si no hay, el de inglés. */
function pickLogo(logos: any[]): any | null {
  const list = (logos || []).filter((l) => l.file_path && /\.png$/i.test(l.file_path));
  if (!list.length) return null;
  const langRank = (l: any) => (l.iso_639_1 === "es" ? 0 : l.iso_639_1 === "en" ? 1 : l.iso_639_1 == null ? 2 : 3);
  list.sort((a, b) =>
    langRank(a) - langRank(b) ||
    (b.vote_average || 0) - (a.vote_average || 0) ||
    (b.vote_count || 0) - (a.vote_count || 0) ||
    (b.width || 0) - (a.width || 0));
  return list[0];
}
/** Devuelve la URL del logo oficial sin fondo de un título (primero el guardado en el catálogo y, si no hay, el de TMDB). */
export async function getLogoFor(item: any): Promise<string | null> {
  if (item.logo_path) return item.logo_path;
  if (!tmdbConfigured()) return null;
  try {
    const type = item.media_type === "movie" ? "movie" : "tv";
    const data = await tmdbFetch(`/${type}/${item.id}/images`, { include_image_language: "es,en,null" });
    const picked = pickLogo(data.logos);
    return picked ? IMG_BASE + "w500" + picked.file_path : null;
  } catch {
    return null;
  }
}

/* ------------------- Clasificación por edad ------------------- */
/** Elige la clasificación de una película de la lista de release_dates: primero México (MX) y, si no hay, Estados Unidos (US). */
function pickMovieRating(results: any[]): { rating: string; country: string } | null {
  const byCountry = (c: string) => (results || []).find((r) => r.iso_3166_1 === c);
  for (const country of ["MX", "US"]) {
    const entry = byCountry(country);
    if (!entry?.release_dates) continue;
    const withCert = entry.release_dates.filter((d: any) => d.certification && String(d.certification).trim());
    if (!withCert.length) continue;
    const theatrical = withCert.find((d: any) => d.type === 3);
    return { rating: String((theatrical || withCert[0]).certification).trim(), country };
  }
  return null;
}
/** Elige la clasificación de una serie de la lista de content_ratings: primero Estados Unidos (US). */
function pickTvRating(results: any[]): { rating: string; country: string } | null {
  for (const country of ["MX", "US"]) {
    const entry = (results || []).find((r) => r.iso_3166_1 === country && r.rating && String(r.rating).trim());
    if (entry) return { rating: String(entry.rating).trim(), country };
  }
  return null;
}
/** Devuelve la clasificación por edad de un título (MX primero, US de respaldo) usando TMDB; sin clave, usa la guardada en el catálogo. */
export async function getRatingFor(item: any): Promise<{ rating: string; country: string | null } | null> {
  if (item.rating) return { rating: item.rating, country: item.rating_country || (item.media_type === "movie" ? "MX" : null) };
  if (!tmdbConfigured()) return null;
  try {
    if (item.media_type === "movie") {
      const data = await tmdbFetch(`/movie/${item.id}/release_dates`);
      return pickMovieRating(data.results);
    }
    const data = await tmdbFetch(`/tv/${item.id}/content_ratings`);
    return pickTvRating(data.results);
  } catch {
    return null;
  }
}

/* ------------------------- Catálogo ------------------------- */
/** Devuelve las tendencias de la semana de TMDB ya normalizadas al formato Dflix. */
export async function getTrendingLive(): Promise<any[]> {
  const data = await tmdbFetch("/trending/all/week", { page: 1 });
  return (data.results || []).filter((x: any) => x.poster_path).map(normalizeTmdb);
}

/** Devuelve la ficha completa de una película o serie de TMDB (con reparto, tráiler, logo y clasificación) ya normalizada. */
export async function getDetail(type: "movie" | "tv", id: number): Promise<any> {
  const [detail, credits] = await Promise.all([
    tmdbFetch(`/${type}/${id}`),
    tmdbFetch(`/${type}/${id}/credits`).catch(() => null),
  ]);
  const item = normalizeTmdb({ ...detail, media_type: type });
  item.tagline = detail.tagline || "";
  item.genres = (detail.genres || []).map((g: any) => g.name);
  item.runtime = detail.runtime ?? detail.episode_run_time?.[0] ?? null;
  item.seasons = detail.number_of_seasons ?? null;
  item.episodes = detail.number_of_episodes ?? null;
  item.cast = (credits?.cast || []).slice(0, 8).map((c: any) => c.name);
  item.cast_people = (credits?.cast || []).slice(0, 12).map((c: any) => ({
    name: String(c.name || ""),
    character: String(c.character || ""),
    profile: c.profile_path ? IMG_BASE + "w185" + c.profile_path : null,
  }));
  item.seasons_list = (detail.seasons || []).map((s: any) => ({
    season_number: s.season_number, name: s.name, episode_count: s.episode_count, air_date: s.air_date,
  }));
  const [trailer, logo, rating] = await Promise.all([
    getTrailerFor(item), getLogoFor(item), getRatingFor(item),
  ]);
  item.trailer = trailer;
  if (logo) item.logo_path = logo;
  if (rating) { item.rating = rating.rating; item.rating_country = rating.country; }
  return item;
}

/** Devuelve los episodios reales de una temporada de una serie de TMDB (nombre, sinopsis, duración e imagen de cada capítulo). */
export async function getSeasonEpisodes(type: "movie" | "tv", id: number, season: number): Promise<any[]> {
  const data = await tmdbFetch(`/tv/${id}/season/${season}`, { language: "es-MX" });
  return (data.episodes || []).map((ep: any) => ({
    n: ep.episode_number,
    title: ep.name || `Episodio ${ep.episode_number}`,
    overview: ep.overview || "",
    runtime: ep.runtime ? `${ep.runtime} min` : "",
    air_date: ep.air_date || null,
    thumb: ep.still_path ? IMG_BASE + "w500" + ep.still_path : null,
  }));
}
