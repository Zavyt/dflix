/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Catálogo de providers para la web
 * -----------------------------------------
 * Convierte los modelos de `src/providers` (Movie, TvShow, Category…)
 * al formato que ya consume `public/js/*` (estilo TMDB), y centraliza:
 *
 *   - el provider activo y el orden de fallback;
 *   - la caché de home, detalle y episodios;
 *   - la deduplicación de títulos entre providers.
 *
 * Así el día que se añadan más providers basta con registrarlos: la web
 * pedirá el primero disponible y, si falla o no tiene ese contenido, se
 * probará el siguiente.
 */
import { Genre, Movie, TvShow, type Category, type Episode, type People } from "./models";
import { providers } from "./providers";
import type { BaseProvider } from "./providers/base";
import { getDetail as getTmdbDetail, getSeasonEpisodes as getTmdbSeason, normalizeTmdb, tmdbConfigured, tmdbFetch } from "./tmdb";

export type CatalogMediaType = "movie" | "tv" | "anime";

export interface CatalogItem {
  id: string;
  media_type: CatalogMediaType;
  title: string;
  original_title: string;
  overview: string | null;
  tagline: string;
  year: number | null;
  release_date: string | null;
  runtime: number | null;
  rating: number | string | null;
  vote_average: number;
  vote_count: number;
  popularity: number;
  genres: string[];
  cast: string[];
  /** Reparto con foto de TMDB o del provider, para la fila de actores. */
  cast_people?: Array<{ name: string; character?: string | null; profile?: string | null }>;
  poster_path: string | null;
  backdrop_path: string | null;
  /** Imagen original del provider, para usarla si la de TMDB no carga. */
  provider_poster_path?: string | null;
  provider_backdrop_path?: string | null;
  /** Sinopsis original del provider, para no dejarla vacía si TMDB no trae. */
  provider_overview?: string | null;
  featured: boolean;
  provider: string;
  provider_id: string;
  provider_seasons?: Array<{ id: string; number: number; title: string | null; episode_count: number }>;
  /** Episodios por número de temporada (se rellena al abrir la ficha). */
  provider_episodes?: Record<number, Array<ReturnType<typeof mapEpisode>>>;
  seasons?: number;
  episodes?: number;
  trailer?: { youtube_id: string; name: string; channel: string } | null;
  /** De dónde salió la ficha del popup. */
  metadata_source?: "tmdb" | "provider";
  /** id numérico de TMDB, si la ficha se enriqueció con TMDB. */
  tmdb_id?: number | null;
  fromProvider: true;
}

export interface CatalogCategory {
  name: string;
  items: CatalogItem[];
  /** Enlace del provider para ver la sección completa. */
  more_url?: string | null;
}

export interface CatalogPayload {
  provider: string | null;
  results: CatalogItem[];
  categories: CatalogCategory[];
  source: "provider" | "tmdb" | "none";
  generatedAt: string;
}

const HOME_TTL = Math.max(5_000, Number(process.env.DFLIX_CATALOG_TTL || 90_000));
const DETAIL_TTL = Math.max(5_000, Number(process.env.DFLIX_DETAIL_TTL || 120_000));
const EPISODES_TTL = Math.max(5_000, Number(process.env.DFLIX_EPISODES_TTL || 120_000));
const PROVIDER_TIMEOUT = Math.max(5_000, Number(process.env.DFLIX_PROVIDER_TIMEOUT || 25_000));

interface CacheEntry<T> {
  value: T;
  expires: number;
}

const homeCache = new Map<string, CacheEntry<CatalogPayload>>();
const detailCache = new Map<string, CacheEntry<CatalogItem>>();
const episodesCache = new Map<string, CacheEntry<ReturnType<typeof mapEpisode>[]>>();
const searchCache = new Map<string, CacheEntry<CatalogItem[]>>();
const genreListCache = new Map<string, CacheEntry<Array<{ id: string; name: string }>>>();
const genreCache = new Map<string, CacheEntry<CatalogItem[]>>();
const collectionCache = new Map<string, CacheEntry<CatalogItem[]>>();
const listCache = new Map<string, CacheEntry<CatalogItem[]>>();
const SEARCH_TTL = Math.max(5_000, Number(process.env.DFLIX_SEARCH_TTL || 20_000));
const SEARCH_PROVIDERS = Math.max(1, Number(process.env.DFLIX_SEARCH_PROVIDERS || 4));
const GENRE_TTL = Math.max(30_000, Number(process.env.DFLIX_GENRE_TTL || 300_000));
const inflight = new Map<string, Promise<unknown>>();

function cacheGet<T>(map: Map<string, CacheEntry<T>>, key: string): T | null {
  const entry = map.get(key);
  if (!entry) return null;
  if (entry.expires <= Date.now()) {
    map.delete(key);
    return null;
  }
  return entry.value;
}

function cacheSet<T>(map: Map<string, CacheEntry<T>>, key: string, value: T, ttl: number): T {
  map.set(key, { value, expires: Date.now() + ttl });
  if (map.size > 200) {
    const oldest = map.keys().next().value;
    if (oldest) map.delete(oldest);
  }
  return value;
}

async function singleFlight<T>(key: string, task: () => Promise<T>): Promise<T> {
  const running = inflight.get(key) as Promise<T> | undefined;
  if (running) return running;
  const promise = task().finally(() => inflight.delete(key));
  inflight.set(key, promise);
  return promise;
}

function withTimeout<T>(promise: Promise<T>, ms = PROVIDER_TIMEOUT): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      const timer = setTimeout(() => reject(new Error(`Provider timeout (${ms} ms)`)), ms);
      timer.unref?.();
    }),
  ]);
}

function providerName(provider: BaseProvider): string {
  return provider.name;
}

/** Orden de providers: preferido + DFLIX_PROVIDERS + resto del registro. */
export function providerOrder(preferred?: string): BaseProvider[] {
  const byName = new Map(providers.list().map((provider) => [provider.name.toLowerCase(), provider]));
  const requested = [
    preferred || "",
    ...(process.env.DFLIX_PROVIDERS || "").split(","),
  ]
    .map((name) => name.trim())
    .filter(Boolean);

  const ordered: BaseProvider[] = [];
  const seen = new Set<string>();
  for (const name of requested) {
    const provider = byName.get(name.toLowerCase());
    if (provider && !seen.has(provider.name)) {
      ordered.push(provider);
      seen.add(provider.name);
    }
  }
  for (const provider of providers.list()) {
    if (!seen.has(provider.name)) ordered.push(provider);
  }
  return ordered;
}

export function defaultProviderName(): string {
  const configured = process.env.DFLIX_PROVIDER?.trim();
  if (configured && providers.get(configured)) return providers.get(configured)!.name;
  // El primero registrado es el activo. Hoy el registro solo contiene
  // XuperTV, así que no se fuerza ningún provider antiguo por nombre.
  return providerOrder()[0]?.name || "XuperTV";
}

function yearOf(value: string | null | undefined): number | null {
  const match = /\d{4}/.exec(value || "");
  return match ? Number(match[0]) : null;
}

function youtubeId(url: string | null | undefined): string | null {
  if (!url) return null;
  const match = /(?:v=|youtu\.be\/|embed\/)([A-Za-z0-9_-]{6,})/.exec(url);
  return match?.[1] ?? null;
}

function mapShow(show: Movie | TvShow, provider: string, categoryIndex: number, itemIndex: number): CatalogItem {
  const isMovie = show instanceof Movie || show.mediaKind === "movie";
  const isAnime = !isMovie && (show as TvShow).isAnime;
  const mediaType: CatalogMediaType = isMovie ? "movie" : isAnime ? "anime" : "tv";
  const genres = (show.genres || []).map((genre: Genre | string) =>
    typeof genre === "string" ? genre : genre.name,
  );
  const cast = ((show as any).cast || []).map((person: People | string) =>
    typeof person === "string" ? person : person.name,
  );
  const castPeople = ((show as any).cast || []).map((person: People | string) =>
    typeof person === "string"
      ? { name: person, profile: null, character: null }
      : { name: person.name, profile: person.image || null, character: person.character || null },
  ).filter((person: any) => person.name);
  const seasons = isMovie ? [] : (show as TvShow).seasons || [];
  const episodeCount = seasons.reduce(
    (total, season) => total + (season.episodes?.length || 0),
    0,
  ) || Number((show as TvShow).episodeCount) || 0;
  const trailerId = youtubeId(show.trailer);

  return {
    id: `${provider}:${show.id}`,
    media_type: mediaType,
    title: show.title || "Sin título",
    original_title: show.title || "Sin título",
    overview: show.overview || null,
    tagline: "",
    year: yearOf(show.released),
    release_date: show.released || null,
    runtime: show.runtime ?? null,
    rating: show.rating ?? null,
    vote_average: show.rating ?? 0,
    vote_count: 0,
    popularity: Math.max(0, 10_000 - categoryIndex * 100 - itemIndex),
    genres,
    cast,
    cast_people: castPeople,
    poster_path: show.poster || null,
    backdrop_path: show.banner || show.poster || null,
    provider_poster_path: show.poster || null,
    provider_backdrop_path: show.banner || show.poster || null,
    provider_overview: show.overview || null,
    featured: categoryIndex === 0 && itemIndex < 8,
    provider,
    provider_id: show.id,
    provider_seasons: seasons.map((season) => ({
      id: season.id,
      number: season.number,
      title: season.title,
      episode_count: season.episodes?.length || 0,
    })),
    seasons: seasons.length || undefined,
    episodes: episodeCount || undefined,
    trailer: trailerId
      ? { youtube_id: trailerId, name: "Tráiler", channel: "" }
      : null,
    fromProvider: true,
  };
}

function mapCategory(category: Category, provider: string, categoryIndex: number): CatalogCategory {
  const items: CatalogItem[] = [];
  const seen = new Set<string>();
  // Las secciones "Animes" del provider traen TvShow sin la marca de
  // anime. Se usa el nombre de la sección para clasificarlas bien.
  const animeSection = /anime|animaci[oó]n/i.test(category.name || "");
  for (const [itemIndex, raw] of (category.list || []).entries()) {
    if (!(raw instanceof Movie) && !(raw instanceof TvShow)) continue;
    const item = mapShow(raw, provider, categoryIndex, itemIndex);
    if (animeSection && item.media_type === "tv") item.media_type = "anime";
    const key = `${item.media_type}:${item.provider_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(item);
  }
  return {
    name: category.name || "",
    items: dedupeCatalogItems(items),
    more_url: category.moreUrl || null,
  };
}

/** Deduplica y aplana categorías para la API. */
function flatten(categories: CatalogCategory[]): CatalogItem[] {
  const result: CatalogItem[] = [];
  const seen = new Set<string>();
  for (const category of categories) {
    for (const item of category.items) {
      const key = `${item.media_type}:${item.provider}:${item.provider_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(item);
    }
  }
  return dedupeCatalogItems(result);
}

/** Cuenta cuánta información útil trae una ficha (para elegir la base al unificar). */
function itemRichness(item: CatalogItem): number {
  let score = (item.provider_seasons?.length || 0) * 10_000;
  score += (item.episodes || 0) * 10;
  score += item.overview ? 100 : 0;
  score += item.poster_path ? 20 : 0;
  score += item.tmdb_id ? 5 : 0;
  return score;
}

/** Combina dos fichas del mismo título: conserva ids de la base y rellena huecos. */
function mergeCatalogItems(base: CatalogItem, extra: CatalogItem): CatalogItem {
  base.overview = base.overview || extra.overview;
  base.tagline = base.tagline || extra.tagline;
  base.year = base.year ?? extra.year;
  base.release_date = base.release_date || extra.release_date;
  base.runtime = base.runtime ?? extra.runtime;
  base.rating = base.rating ?? extra.rating;
  base.vote_average = Math.max(base.vote_average || 0, extra.vote_average || 0);
  base.vote_count = Math.max(base.vote_count || 0, extra.vote_count || 0);
  base.popularity = Math.max(base.popularity || 0, extra.popularity || 0);
  base.genres = base.genres?.length ? base.genres : (extra.genres || []);
  base.cast = base.cast?.length ? base.cast : (extra.cast || []);
  base.cast_people = base.cast_people?.length ? base.cast_people : (extra.cast_people || []);
  base.poster_path = base.poster_path || extra.poster_path;
  base.backdrop_path = base.backdrop_path || extra.backdrop_path;
  base.provider_poster_path = base.provider_poster_path || extra.provider_poster_path || null;
  base.provider_backdrop_path = base.provider_backdrop_path || extra.provider_backdrop_path || null;
  base.provider_overview = base.provider_overview || extra.provider_overview || null;
  base.trailer = base.trailer || extra.trailer || null;
  base.tmdb_id = base.tmdb_id ?? extra.tmdb_id ?? null;
  base.featured = !!base.featured || !!extra.featured;
  base.seasons = Math.max(base.seasons || 0, extra.seasons || 0) || undefined;
  base.episodes = Math.max(base.episodes || 0, extra.episodes || 0) || undefined;

  const seasons = new Map<number, NonNullable<CatalogItem["provider_seasons"]>[number]>();
  for (const season of [...(base.provider_seasons || []), ...(extra.provider_seasons || [])]) {
    const number = Number(season.number) || 0;
    const current = seasons.get(number);
    if (!current) {
      seasons.set(number, { ...season });
      continue;
    }
    current.episode_count = Math.max(current.episode_count || 0, season.episode_count || 0);
    current.title = current.title || season.title;
    current.id = current.id || season.id;
  }
  if (seasons.size) base.provider_seasons = Array.from(seasons.values()).sort((a, b) => a.number - b.number);
  return base;
}

/** Título base para agrupar resultados repetidos («Serie T2» → «Serie»). */
function dedupeTitle(value: string): string {
  return normalizeTitle(
    String(value || "")
      .replace(/\s*\(\d{4}\)\s*$/, "")
      .replace(/\s*(?:[-–:]\s*)?(?:t|temp(?:orada)?|season|parte|part)\s*\.?\s*\d{1,3}\s*$/i, ""),
  );
}

/**
 * Une resultados repetidos del mismo título/tipo/año (distintas temporadas,
 * distintos ids del portal…). Los remakes con años distintos se mantienen
 * separados y se conserva el orden de la primera aparición.
 */
export function dedupeCatalogItems(items: CatalogItem[]): CatalogItem[] {
  const groups = new Map<string, Array<{ item: CatalogItem; index: number }>>();
  items.forEach((item, index) => {
    const key = `${item.media_type}:${dedupeTitle(item.title)}`;
    const list = groups.get(key) || [];
    list.push({ item, index });
    groups.set(key, list);
  });

  const merged: Array<{ item: CatalogItem; index: number }> = [];
  for (const group of groups.values()) {
    const buckets: Array<{ items: Array<{ item: CatalogItem; index: number }>; year: number | null }> = [];
    for (const entry of group.sort((a: { item: CatalogItem; index: number }, b: { item: CatalogItem; index: number }) => itemRichness(b.item) - itemRichness(a.item))) {
      const year = entry.item.year ?? null;
      const bucket = buckets.find((candidate) =>
        year == null || candidate.year == null || Math.abs(candidate.year - year) <= 1);
      if (bucket) {
        bucket.items.push(entry);
        if (bucket.year == null) bucket.year = year;
      } else {
        buckets.push({ items: [entry], year });
      }
    }
    for (const bucket of buckets) {
      const [first, ...rest] = bucket.items;
      if (!first) continue;
      const base = first.item;
      for (const entry of rest) mergeCatalogItems(base, entry.item);
      merged.push({ item: base, index: Math.min(...bucket.items.map((entry) => entry.index)) });
    }
  }
  return merged.sort((a, b) => a.index - b.index).map((entry) => entry.item);
}

/** Convierte resultados de búsqueda del provider al formato web. */
export function mapSearchResults(
  results: Array<Movie | TvShow | Genre>,
  providerNameValue: string,
): CatalogItem[] {
  const items: CatalogItem[] = [];
  const seen = new Set<string>();
  let index = 0;
  for (const result of results) {
    if (!(result instanceof Movie) && !(result instanceof TvShow)) continue;
    const item = mapShow(result, providerNameValue, 0, index++);
    item.featured = false;
    item.popularity = 0;
    const key = `${item.media_type}:${item.provider_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(item);
  }
  return items;
}

/**
 * Home del provider activo con fallback. Si el primero falla o no trae
 * nada, prueba el siguiente del orden configurado.
 */
export async function getCatalogHome(preferred?: string): Promise<CatalogPayload> {
  const requested = preferred?.trim() || defaultProviderName();
  const key = requested.toLowerCase();
  const cached = cacheGet(homeCache, key);
  if (cached) return cached;

  return singleFlight(`home:${key}`, async () => {
    for (const provider of providerOrder(requested)) {
      try {
        const categories = await withTimeout(provider.getHome());
        const mapped = categories
          .map((category, index) => mapCategory(category, providerName(provider), index))
          .filter((category) => category.items.length > 0);
        if (mapped.length === 0) continue;
        const enriched = await enrichHomeCategories(mapped, provider);
        if (enriched.length === 0) continue;
        return cacheSet(
          homeCache,
          key,
          {
            provider: provider.name,
            results: flatten(enriched),
            categories: enriched,
            source: "provider" as const,
            generatedAt: new Date().toISOString(),
          },
          HOME_TTL,
        );
      } catch (error) {
        console.warn(
          `[dflix] home de ${provider.name} no disponible:`,
          (error as Error).message,
        );
      }
    }
    // Sin provider: la home se arma con TMDB (tendencias y populares).
    // Así Vercel muestra contenido aunque el portal no responda.
    try {
      const tmdbCategories = await tmdbHomeCategories();
      if (tmdbCategories.length > 0) {
        return cacheSet(
          homeCache,
          key,
          {
            provider: "TMDB",
            results: flatten(tmdbCategories),
            categories: tmdbCategories,
            source: "tmdb" as const,
            generatedAt: new Date().toISOString(),
          },
          HOME_TTL,
        );
      }
    } catch (error) {
      console.warn(
        "[dflix] home de TMDB no disponible:",
        (error as Error).message,
      );
    }
    return cacheSet(
      homeCache,
      key,
      {
        provider: null,
        results: [],
        categories: [],
        source: "none" as const,
        generatedAt: new Date().toISOString(),
      },
      15_000,
    );
  });
}

function normalizeTitle(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Limpia el título del provider («Impuros T1», «Venom (2018)») para cruzarlo con TMDB. */
function titleForTmdb(value: string): string {
  return String(value || "")
    .replace(/\s*\(\d{4}\)\s*$/, "")
    .replace(/\s*(?:[-–:]\s*)?(?:t|temp(?:orada)?|season|parte|part)\s*\.?\s*\d{1,3}\s*$/i, "")
    .replace(/\s+(?:hd|sd|4k|uhd)\s*$/i, "")
    .trim();
}

/** Comprueba si una palabra/frase aparece como palabra completa, no dentro de otra. */
function containsWords(haystack: string, needle: string): boolean {
  if (!haystack || !needle) return false;
  if (haystack === needle) return true;
  return ` ${haystack} `.includes(` ${needle} `);
}

/** Puntúa parecidos de título tolerando palabras extra del provider o de TMDB («2:», «y»…). */
function titleMatchScore(target: string, name: string): number {
  if (!target || !name) return 0;
  if (target === name) return 100;
  const targetWords = target.split(" ").filter(Boolean);
  const nameWords = name.split(" ").filter(Boolean);
  if (containsWords(name, target)) return targetWords.length >= 2 ? 65 : 45;
  if (containsWords(target, name)) {
    // El candidato es un subconjunto del título del provider. Solo vale si
    // no faltan demasiadas palabras («La red social» → «Red Social» sí;
    // «See You in Time» → «You» no).
    if (targetWords.length - nameWords.length <= 2) {
      return targetWords.length >= 2 ? 65 : 45;
    }
    return 0;
  }
  const stopwords = new Set(["la", "el", "los", "las", "de", "del", "al", "y", "a", "the", "of", "and"]);
  const filteredTarget = targetWords.filter((word) => !stopwords.has(word));
  if (filteredTarget.length < 2) return 0;
  const filteredName = new Set(nameWords.filter((word) => !stopwords.has(word)));
  const hits = filteredTarget.filter((word) => filteredName.has(word)).length;
  const ratio = hits / filteredTarget.length;
  if (ratio >= 0.8 && Math.abs(filteredName.size - filteredTarget.length) <= 2) return 65;
  return 0;
}

interface TmdbIndexEntry {
  tmdb: any;
  mediaType: "movie" | "tv" | "anime";
  year: number | null;
}

/** Índice de títulos populares de TMDB (una sola descarga cada 10 min). */
let tmdbIndexCache: { at: number; entries: TmdbIndexEntry[] } | null = null;
const TMDB_INDEX_TTL = 10 * 60_000;

async function tmdbIndex(): Promise<TmdbIndexEntry[]> {
  if (!tmdbConfigured()) return [];
  if (tmdbIndexCache && Date.now() - tmdbIndexCache.at < TMDB_INDEX_TTL) {
    return tmdbIndexCache.entries;
  }

  const requests: Array<[string, number]> = [
    ["/trending/all/week", 1],
    ["/trending/all/week", 2],
    ["/trending/all/week", 3],
    ["/movie/popular", 1],
    ["/movie/popular", 2],
    ["/tv/popular", 1],
    ["/tv/popular", 2],
    ["/movie/top_rated", 1],
    ["/tv/top_rated", 1],
  ];
  const settled = await Promise.allSettled(
    requests.map(([path, page]) => tmdbFetch(path, { page })),
  );

  const entries: TmdbIndexEntry[] = [];
  const seen = new Set<string>();
  for (const result of settled) {
    if (result.status !== "fulfilled") continue;
    for (const raw of result.value?.results || []) {
      if (!raw || raw.media_type === "person") continue;
      const tmdb = normalizeTmdb(raw);
      if (tmdb.media_type !== "movie" && tmdb.media_type !== "tv" && tmdb.media_type !== "anime") continue;
      const id = `${tmdb.media_type}:${tmdb.id}`;
      if (seen.has(id)) continue;
      seen.add(id);
      entries.push({
        tmdb,
        mediaType: tmdb.media_type,
        year: Number.isFinite(Number(tmdb.year)) ? Number(tmdb.year) : null,
      });
    }
  }
  tmdbIndexCache = { at: Date.now(), entries };
  return entries;
}

/** Convierte un título normalizado de TMDB en una ficha de catálogo. */
function tmdbToCatalogItem(tmdb: any): CatalogItem {
  const mediaType: CatalogMediaType =
    tmdb.media_type === "anime" ? "anime" : tmdb.media_type === "tv" ? "tv" : "movie";
  return {
    id: `tmdb:${tmdb.id}`,
    media_type: mediaType,
    title: tmdb.title || "Sin título",
    original_title: tmdb.original_title || tmdb.title || "Sin título",
    overview: tmdb.overview || null,
    tagline: tmdb.tagline || "",
    year: tmdb.year ?? null,
    release_date: tmdb.release_date || null,
    runtime: tmdb.runtime ?? null,
    rating: tmdb.rating ?? null,
    vote_average: tmdb.vote_average || 0,
    vote_count: tmdb.vote_count || 0,
    popularity: tmdb.popularity || 0,
    genres: Array.isArray(tmdb.genres) ? tmdb.genres : [],
    cast: [],
    poster_path: tmdb.poster_path || null,
    backdrop_path: tmdb.backdrop_path || null,
    featured: false,
    provider: "tmdb",
    provider_id: String(tmdb.id),
    seasons: tmdb.seasons ?? undefined,
    episodes: tmdb.episodes ?? undefined,
    metadata_source: "tmdb",
    tmdb_id: tmdb.id ?? null,
    fromProvider: true,
  };
}

/** Home de TMDB (una sola descarga cada 10 min), para cuando el provider no responde. */
let tmdbHomeCache: { at: number; categories: CatalogCategory[] } | null = null;

async function tmdbHomeCategories(): Promise<CatalogCategory[]> {
  if (!tmdbConfigured()) return [];
  if (tmdbHomeCache && Date.now() - tmdbHomeCache.at < TMDB_INDEX_TTL) {
    return tmdbHomeCache.categories;
  }

  const lists: Array<[string, number, string]> = [
    ["/trending/all/week", 1, "Tendencias"],
    ["/movie/popular", 1, "Películas populares"],
    ["/tv/popular", 1, "Series populares"],
    ["/movie/top_rated", 1, "Películas mejor valoradas"],
    ["/tv/top_rated", 1, "Series mejor valoradas"],
  ];
  const settled = await Promise.allSettled(
    lists.map(async ([path, page, name]) => {
      const data = await tmdbFetch(path, { page });
      const items = (Array.isArray(data?.results) ? data.results : [])
        .map((raw: any) => normalizeTmdb(raw))
        .filter((item: any) => item.poster_path)
        .slice(0, 20)
        .map((item: any) => tmdbToCatalogItem(item));
      return { name, items };
    }),
  );

  const categories: CatalogCategory[] = [];
  for (const result of settled) {
    if (result.status !== "fulfilled") continue;
    if (!result.value.items.length) continue;
    categories.push({ name: result.value.name, items: result.value.items });
  }

  // Anime: se saca de lo ya descargado (tendencias y series).
  const seenAnime = new Set<string>();
  const animeItems = categories
    .flatMap((category) => category.items)
    .filter((item) => item.media_type === "anime")
    .filter((item) => {
      if (seenAnime.has(item.id)) return false;
      seenAnime.add(item.id);
      return true;
    })
    .slice(0, 20);
  if (animeItems.length >= 3) categories.push({ name: "Anime", items: animeItems });

  tmdbHomeCache = { at: Date.now(), categories };
  return categories;
}

/** Busca en el índice de TMDB la ficha que corresponde a un título del provider. */
function matchTmdbEntry(
  entries: TmdbIndexEntry[],
  item: CatalogItem,
): TmdbIndexEntry | null {
  if (!entries.length) return null;
  const wanted = item.media_type === "movie" ? "movie" : "tv";
  const titles = [item.title, item.original_title]
    .map((value) => normalizeTitle(titleForTmdb(String(value || ""))))
    .filter(Boolean);
  if (!titles.length) return null;

  let best: TmdbIndexEntry | null = null;
  let bestScore = 0;
  for (const entry of entries) {
    if (entry.mediaType !== wanted && !(wanted === "tv" && entry.mediaType === "anime")) continue;
    const names = [
      normalizeTitle(entry.tmdb.title || ""),
      normalizeTitle(entry.tmdb.original_title || ""),
    ].filter(Boolean);
    if (!names.length) continue;

    let score = 0;
    for (const target of titles) {
      for (const name of names) score = Math.max(score, titleMatchScore(target, name));
    }
    if (!score) continue;
    if (item.year && entry.year) {
      if (item.year === entry.year) score += 25;
      else if (Math.abs(item.year - entry.year) <= 1) score += 10;
      else score -= 40;
    }
    if (score > bestScore) {
      bestScore = score;
      best = entry;
    }
  }
  return best && bestScore >= 55 ? best : null;
}

/* Caché de búsquedas puntuales en TMDB: el índice de populares no
   contiene todo el catálogo, así que cada título desconocido se busca
   una vez y se recuerda durante un día. */
const tmdbSearchCache = new Map<string, { at: number; entry: TmdbIndexEntry | null }>();
const tmdbSearchInflight = new Map<string, Promise<TmdbIndexEntry | null>>();
const TMDB_MATCH_TTL = 24 * 60 * 60_000;

function tmdbSearchKey(item: CatalogItem): string {
  return [
    item.media_type === "movie" ? "movie" : "tv",
    item.year || "",
    normalizeTitle(titleForTmdb(item.title)),
  ].join("|");
}

/** Busca un título concreto en TMDB y devuelve su ficha normalizada. */
async function searchTmdbEntry(item: CatalogItem): Promise<TmdbIndexEntry | null> {
  const query = titleForTmdb(item.title) || titleForTmdb(item.original_title);
  if (!query) return null;
  const data = await tmdbFetch("/search/multi", {
    query,
    include_adult: "false",
    page: 1,
  });
  const wanted = item.media_type === "movie" ? "movie" : "tv";
  const target = normalizeTitle(query);
  let best: any = null;
  let bestScore = 0;

  for (const candidate of data.results || []) {
    const rawType = candidate.media_type;
    if (rawType !== "movie" && rawType !== "tv") continue;
    if (rawType !== wanted) continue;
    const names = [
      candidate.title,
      candidate.name,
      candidate.original_title,
      candidate.original_name,
    ]
      .map((value: string) => normalizeTitle(String(value || "")))
      .filter(Boolean);
    if (!names.length || !target) continue;

    let score = 0;
    if (names.includes(target)) score += 100;
    else if (names.some((name: string) => name.includes(target) || target.includes(name))) score += 45;
    else {
      for (const name of names) score = Math.max(score, titleMatchScore(target, name));
    }

    const candidateYear = Number.parseInt(
      String(candidate.release_date || candidate.first_air_date || "").slice(0, 4),
      10,
    );
    if (item.year && Number.isFinite(candidateYear)) {
      if (candidateYear === item.year) score += 25;
      else if (Math.abs(candidateYear - item.year) <= 1) score += 10;
      else score -= 40;
    }
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }

  if (!best || bestScore < 55) return null;
  const tmdb = normalizeTmdb(best);
  return {
    tmdb,
    mediaType: tmdb.media_type,
    year: Number.isFinite(Number(tmdb.year)) ? Number(tmdb.year) : null,
  };
}

/** Resuelve la ficha TMDB de un título: primero el índice y, si falta, una búsqueda cacheada. */
async function resolveTmdbEntry(
  entries: TmdbIndexEntry[],
  item: CatalogItem,
): Promise<TmdbIndexEntry | null> {
  const indexed = matchTmdbEntry(entries, item);
  if (indexed) return indexed;

  const key = tmdbSearchKey(item);
  const cached = tmdbSearchCache.get(key);
  if (cached && Date.now() - cached.at < TMDB_MATCH_TTL) return cached.entry;

  const running = tmdbSearchInflight.get(key);
  if (running) return running;

  const request = searchTmdbEntry(item)
    .then((entry: TmdbIndexEntry | null) => {
      tmdbSearchCache.set(key, { at: Date.now(), entry });
      if (tmdbSearchCache.size > 2_000) {
        const oldest = tmdbSearchCache.keys().next().value;
        if (oldest) tmdbSearchCache.delete(oldest);
      }
      return entry;
    })
    .catch(() => null)
    .finally(() => tmdbSearchInflight.delete(key));
  tmdbSearchInflight.set(key, request);
  return request;
}

/** Ejecuta tareas con un límite de concurrencia (TMDB no debe recibir 200 golpes a la vez). */
async function mapWithLimit<T>(items: T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = items[index++];
      await task(current);
    }
  });
  await Promise.all(workers);
}

/** Copia a la tarjeta los datos de TMDB, conservando ids y reproducción del provider. */
function applyTmdbEntry(item: CatalogItem, entry: TmdbIndexEntry): void {
  const tmdb = entry.tmdb;
  item.title = tmdb.title || item.title;
  item.original_title = tmdb.original_title || item.original_title || item.title;
  item.overview = tmdb.overview && tmdb.overview !== "Sin sinopsis disponible."
    ? tmdb.overview
    : item.overview;
  item.year = tmdb.year ?? item.year;
  item.release_date = tmdb.release_date || item.release_date;
  item.vote_average = tmdb.vote_average || item.vote_average;
  item.vote_count = tmdb.vote_count || item.vote_count;
  item.genres = Array.isArray(tmdb.genres) && tmdb.genres.length ? tmdb.genres : item.genres;
  item.poster_path = tmdb.poster_path || item.poster_path;
  item.backdrop_path = tmdb.backdrop_path || item.backdrop_path;
  item.runtime = tmdb.runtime ?? item.runtime;
  item.trailer = item.trailer || tmdb.trailer || null;
  item.tmdb_id = Number(tmdb.id) || item.tmdb_id || null;
  item.metadata_source = "tmdb";
  if (item.media_type !== "anime") item.media_type = tmdb.media_type;
}

/** Rellena una lista con TMDB; lo que TMDB no conozca conserva los datos del provider. */
async function enrichWithTmdb(items: CatalogItem[]): Promise<CatalogItem[]> {
  if (!items.length || !tmdbConfigured()) return items;
  try {
    const entries = await tmdbIndex().catch(() => []);
    await mapWithLimit(items, 6, async (item) => {
      const match = await resolveTmdbEntry(entries, item);
      if (match) applyTmdbEntry(item, match);
      else item.metadata_source = "provider";
    });
  } catch (error) {
    if (process.env.DFLIX_DEBUG) {
      console.warn("[dflix] TMDB no pudo enriquecer el catálogo:", (error as Error).message);
    }
  }
  return items;
}

/** Enriquece todas las categorías de la home y elimina cualquier canal en vivo. */
async function enrichHomeCategories(
  categories: CatalogCategory[],
  provider: BaseProvider,
): Promise<CatalogCategory[]> {
  const cleaned = categories
    .map((category) => ({
      ...category,
      items: category.items.filter((item) => !provider.isLiveContent?.(item.provider_id)),
    }))
    .filter((category) => category.items.length > 0);
  if (!cleaned.length) return cleaned;
  if (!tmdbConfigured()) return cleaned;

  const unique = new Map<string, CatalogItem>();
  for (const category of cleaned) {
    for (const item of category.items) {
      const key = `${item.media_type}:${item.provider_id}`;
      if (!unique.has(key)) unique.set(key, item);
    }
  }
  const entries = await tmdbIndex().catch(() => []);
  await mapWithLimit(Array.from(unique.values()), 6, async (item) => {
    const match = await resolveTmdbEntry(entries, item);
    if (match) applyTmdbEntry(item, match);
    else item.metadata_source = "provider";
  });
  return cleaned;
}


/** Busca la ficha de TMDB por título/año para rellenar el popup. */
async function findTmdbMatch(
  title: string,
  kind: "movie" | "tv",
  year?: number | null,
): Promise<{ id: number; type: "movie" | "tv" } | null> {
  if (!tmdbConfigured() || !title.trim()) return null;
  try {
    const data = await tmdbFetch("/search/multi", {
      query: title,
      include_adult: "false",
      page: 1,
    });
    const wanted = kind === "movie" ? "movie" : "tv";
    const target = normalizeTitle(titleForTmdb(title));
    let best: { id: number; type: "movie" | "tv"; score: number } | null = null;

    for (const item of data.results || []) {
      const type = item.media_type;
      if (type !== wanted) continue;
      const localized = normalizeTitle(item.title || item.name || "");
      const original = normalizeTitle(item.original_title || item.original_name || "");
      if (!localized && !original) continue;

      // La comparación usa tanto el título traducido como el original.
      let score = Math.max(
        titleMatchScore(target, localized),
        titleMatchScore(target, original),
      );

      const candidateYear = Number.parseInt(
        String(item.release_date || item.first_air_date || "").slice(0, 4),
        10,
      );
      if (year && Number.isFinite(candidateYear)) {
        if (candidateYear === year) score += 25;
        else if (Math.abs(candidateYear - year) <= 1) score += 12;
      }
      if (item.popularity) score += Math.min(8, Number(item.popularity) / 25);

      if (!best || score > best.score) {
        best = { id: Number(item.id), type, score };
      }
    }

    return best && best.score >= 55 ? { id: best.id, type: best.type } : null;
  } catch {
    return null;
  }
}

function tmdbTrailer(item: any): CatalogItem["trailer"] {
  if (!item?.trailer?.youtube_id) return null;
  return {
    youtube_id: String(item.trailer.youtube_id),
    name: item.trailer.name || "Tráiler",
    channel: item.trailer.channel || "",
  };
}

function providerSeasonsFor(show: any, tmdbSeasons?: any[]): CatalogItem["provider_seasons"] {
  if (!(show instanceof TvShow) || !show.seasons?.length) return undefined;
  const byNumber = new Map<number, NonNullable<CatalogItem["provider_seasons"]>[number]>();
  for (const season of show.seasons.slice().sort((a, b) => a.number - b.number)) {
    const number = Number(season.number) || 1;
    const tmdbSeason = (tmdbSeasons || []).find(
      (candidate) => Number(candidate.season_number) === number,
    );
    const current = byNumber.get(number);
    const episodeCount = season.episodes?.length || Number(tmdbSeason?.episode_count) || 0;
    if (!current) {
      byNumber.set(number, {
        id: season.id,
        number,
        title: tmdbSeason?.name || season.title,
        episode_count: episodeCount,
      });
    } else {
      current.episode_count = Math.max(current.episode_count || 0, episodeCount);
      current.title = current.title || tmdbSeason?.name || season.title;
      current.id = current.id || season.id;
    }
  }
  return Array.from(byNumber.values()).sort((a, b) => a.number - b.number);
}

function tmdbDetailToCatalog(
  tmdb: any,
  provider: string,
  providerId: string,
  providerSeasons?: CatalogItem["provider_seasons"],
  providerShow?: any,
): CatalogItem {
  // La ficha del provider se usa como red de seguridad: si TMDB no trae
  // póster, banner, sinopsis, reparto o tráiler, no se pierde lo que sí
  // tenía XuperTV.
  const fallback = providerShow ? mapShow(providerShow, provider, 0, 0) : null;
  const tmdbCast = Array.isArray(tmdb.cast_people) && tmdb.cast_people.length
    ? tmdb.cast_people
    : (Array.isArray(tmdb.cast)
      ? tmdb.cast.map((name: string) => ({ name, profile: null }))
      : []);
  const providerCast = fallback?.cast_people?.length
    ? fallback.cast_people
    : (fallback?.cast || []).map((name: string) => ({ name, profile: null }));

  return {
    id: `${provider}:${providerId}`,
    media_type: tmdb.media_type === "anime" ? "anime" : tmdb.media_type === "tv" ? "tv" : "movie",
    title: tmdb.title || fallback?.title || "Sin título",
    original_title: tmdb.original_title || tmdb.title || fallback?.original_title || "Sin título",
    overview: tmdb.overview || fallback?.overview || null,
    tagline: tmdb.tagline || fallback?.tagline || "",
    year: tmdb.year ?? fallback?.year ?? null,
    release_date: tmdb.release_date || fallback?.release_date || null,
    runtime: tmdb.runtime ?? fallback?.runtime ?? null,
    rating: tmdb.rating ?? fallback?.rating ?? null,
    vote_average: tmdb.vote_average || fallback?.vote_average || 0,
    vote_count: tmdb.vote_count || fallback?.vote_count || 0,
    popularity: 0,
    genres: Array.isArray(tmdb.genres) && tmdb.genres.length
      ? tmdb.genres
      : (fallback?.genres || []),
    cast: Array.isArray(tmdb.cast) && tmdb.cast.length
      ? tmdb.cast
      : (fallback?.cast || []),
    cast_people: tmdbCast.length ? tmdbCast : providerCast,
    poster_path: tmdb.poster_path || fallback?.poster_path || null,
    backdrop_path: tmdb.backdrop_path || fallback?.backdrop_path || null,
    provider_poster_path: fallback?.poster_path || null,
    provider_backdrop_path: fallback?.backdrop_path || null,
    provider_overview: fallback?.overview || null,
    featured: false,
    provider,
    provider_id: providerId,
    provider_seasons: providerSeasons,
    seasons: tmdb.seasons ?? providerSeasons?.length ?? fallback?.seasons ?? undefined,
    episodes: tmdb.episodes ?? fallback?.episodes ?? undefined,
    trailer: tmdbTrailer(tmdb) || fallback?.trailer || null,
    metadata_source: "tmdb",
    tmdb_id: tmdb.id ?? null,
    fromProvider: true,
  };
}

/**
 * Detalle combinado: primero TMDB por título/año; si no hay ficha,
 * se usan los datos raspados del provider. El provider solo aporta
 * las temporadas y las URLs de reproducción.
 */
export async function getCatalogDetail(
  providerNameValue: string,
  kind: "movie" | "tv",
  id: string,
  title?: string,
  year?: number | null,
): Promise<CatalogItem> {
  const key = `${providerNameValue.toLowerCase()}:${kind}:${id}`;
  const cached = cacheGet(detailCache, key);
  if (cached) return cached;

  return singleFlight(`detail:${key}`, async () => {
    const provider = providers.get(providerNameValue);
    if (!provider) throw new Error(`Provider no encontrado: ${providerNameValue}`);

    let providerShow: Movie | TvShow | null = null;
    let providerError: unknown = null;
    const loadProvider = async (): Promise<Movie | TvShow | null> => {
      try {
        return kind === "movie" ? await provider.getMovie(id) : await provider.getTvShow(id);
      } catch (error) {
        providerError = error;
        return null;
      }
    };

    // La ficha del provider se carga siempre en paralelo: aporta las
    // temporadas y, sobre todo, el póster, banner, sinopsis y tráiler
    // originales cuando TMDB no los tiene. Si tarda demasiado, la ficha
    // de TMDB se devuelve igualmente sin esperar más.
    const providerPromise: Promise<Movie | TvShow | null> = loadProvider();

    const searchTitle = title || "";
    // Los canales en directo no se cruzan con TMDB: el nombre del canal
    // no identifica una película o serie y daría una ficha equivocada.
    const liveContent = kind === "tv" && !!provider.isLiveContent?.(id);
    const match = liveContent ? null : await findTmdbMatch(searchTitle, kind, year);

    if (match) {
      try {
        const tmdb = await getTmdbDetail(match.type, match.id);
        providerShow = await withTimeout(providerPromise, 6_000).catch(() => null);
        const seasons = providerSeasonsFor(providerShow, tmdb.seasons_list);
        return cacheSet(
          detailCache,
          key,
          tmdbDetailToCatalog(tmdb, provider.name, id, seasons, providerShow),
          DETAIL_TTL,
        );
      } catch {
        // TMDB falló: se usa lo que tenga el provider.
      }
    }

    providerShow = providerPromise ? await providerPromise : await loadProvider();
    if (providerShow) {
      // Si no se pasó título, se usa el del provider para intentar TMDB.
      if (!match && !title && !liveContent) {
        const retry = await findTmdbMatch(
          providerShow.title || "",
          kind,
          year ?? yearOf(providerShow.released),
        );
        if (retry) {
          try {
            const tmdb = await getTmdbDetail(retry.type, retry.id);
            const seasons = providerSeasonsFor(providerShow, tmdb.seasons_list);
            return cacheSet(
              detailCache,
              key,
              tmdbDetailToCatalog(tmdb, provider.name, id, seasons, providerShow),
              DETAIL_TTL,
            );
          } catch {
            // Se mantiene el fallback del provider.
          }
        }
      }

      const item = mapShow(providerShow, provider.name, 0, 0);
      item.featured = false;
      item.popularity = 0;
      item.metadata_source = "provider";
      item.tmdb_id = null;
      item.provider_seasons = providerSeasonsFor(providerShow);
      if (item.provider_seasons?.length) {
        item.seasons = item.provider_seasons.length;
        item.episodes = item.provider_seasons.reduce(
          (total, season) => total + season.episode_count,
          0,
        );
      }
      return cacheSet(detailCache, key, item, DETAIL_TTL);
    }

    throw providerError ?? new Error(`No se encontró el título en ${provider.name}`);
  });
}

/** Convierte «24 min», 24 o «1:02:00» en minutos (null si no hay dato). */
function runtimeMinutes(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return Math.round(value);
  const text = String(value ?? "").trim();
  if (!text) return null;
  const clock = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (clock) {
    const first = Number(clock[1]);
    const second = Number(clock[2]);
    const third = clock[3] ? Number(clock[3]) : 0;
    return clock[3] ? first * 60 + second + Math.round(third / 60) : first;
  }
  const hours = /(\d{1,2})\s*h/i.exec(text);
  const mins = /(\d{1,3})\s*min/i.exec(text);
  if (hours || mins) return (hours ? Number(hours[1]) * 60 : 0) + (mins ? Number(mins[1]) : 0);
  const minutes = /(\d{1,3})/.exec(text);
  return minutes ? Number(minutes[1]) : null;
}

function mapEpisode(episode: Episode, seasonNumber?: number) {
  return {
    id: episode.id,
    n: episode.number,
    number: episode.number,
    title: episode.title || `Episodio ${episode.number}`,
    overview: episode.overview || null,
    thumb: episode.poster || null,
    season: episode.season?.number ?? seasonNumber ?? null,
    /** Minutos exactos del capítulo, si el provider o TMDB los conocen. */
    runtimeMin: runtimeMinutes(episode.runtime),
  };
}

/**
 * Episodios del provider. Si hay ficha de TMDB, se usan sus títulos,
 * sinopsis y miniaturas, conservando el id/URL del provider.
 */
export async function getCatalogEpisodes(
  providerNameValue: string,
  seasonId: string,
  tmdbId?: number | null,
  season?: number | null,
): Promise<ReturnType<typeof mapEpisode>[]> {
  const key = `${providerNameValue.toLowerCase()}:${seasonId}:${tmdbId || ""}:${season || ""}`;
  const cached = cacheGet(episodesCache, key);
  if (cached) return cached;

  return singleFlight(`episodes:${key}`, async () => {
    const provider = providers.get(providerNameValue);
    if (!provider) throw new Error(`Provider no encontrado: ${providerNameValue}`);

    const seasonNumber = season ?? Number.parseInt(seasonId.split("@").pop() || "", 10);
    const providerEpisodes = await provider.getEpisodesBySeason(
      seasonId,
      Number.isFinite(seasonNumber) ? seasonNumber : undefined,
    );

    let tmdbEpisodes: any[] = [];
    if (tmdbConfigured() && tmdbId && Number.isFinite(seasonNumber)) {
      try {
        tmdbEpisodes = await getTmdbSeason("tv", tmdbId, Number(seasonNumber));
      } catch {
        tmdbEpisodes = [];
      }
    }

    const byNumber = new Map(tmdbEpisodes.map((episode) => [episode.n, episode]));
    const mapped = providerEpisodes.map((episode) => {
      const base = mapEpisode(episode, seasonNumber);
      const tmdb = byNumber.get(episode.number);
      if (!tmdb) return base;
      return {
        ...base,
        title: tmdb.title || base.title,
        overview: tmdb.overview || base.overview,
        thumb: tmdb.thumb || base.thumb,
        runtimeMin: runtimeMinutes(tmdb.runtime) ?? base.runtimeMin,
      };
    });

    return cacheSet(episodesCache, key, mapped, EPISODES_TTL);
  });
}

/**
 * Completa los resultados de búsqueda con TMDB (una sola llamada por
 * consulta): géneros, póster, sinopsis y puntuación. La URL y el id del
 * provider se conservan intactos para poder abrir la ficha y reproducir.
 */
async function enrichSearchWithTmdb(
  items: CatalogItem[],
  query: string,
): Promise<CatalogItem[]> {
  if (!tmdbConfigured() || !items.length || !query.trim()) return items;
  try {
    const data = await tmdbFetch("/search/multi", {
      query,
      include_adult: "false",
      page: 1,
    });
    const candidates = (data.results || []).filter(
      (candidate: any) => candidate.media_type === "movie" || candidate.media_type === "tv",
    );
    if (!candidates.length) return items;

    for (const item of items) {
      const wanted = item.media_type === "movie" ? "movie" : "tv";
      const target = normalizeTitle(titleForTmdb(item.title));
      let best: any = null;
      let bestScore = 0;

      for (const candidate of candidates) {
        if (candidate.media_type !== wanted) continue;
        const names = [
          candidate.title,
          candidate.name,
          candidate.original_title,
          candidate.original_name,
        ]
          .map((value: string) => normalizeTitle(String(value || "")))
          .filter((name: string) => name.length > 0);
        if (!names.length || !target) continue;

        let score = 0;
        for (const name of names) score = Math.max(score, titleMatchScore(target, name));

        const candidateYear = Number.parseInt(
          String(candidate.release_date || candidate.first_air_date || "").slice(0, 4),
          10,
        );
        if (item.year && Number.isFinite(candidateYear)) {
          if (candidateYear === item.year) score += 25;
          else if (Math.abs(candidateYear - item.year) <= 1) score += 10;
        }
        if (score > bestScore) {
          bestScore = score;
          best = candidate;
        }
      }

      if (!best || bestScore < 60) continue;
      const tmdb = normalizeTmdb(best);
      item.title = tmdb.title || item.title;
      item.original_title = tmdb.original_title || item.original_title || item.title;
      item.overview = tmdb.overview && tmdb.overview !== "Sin sinopsis disponible."
        ? tmdb.overview
        : item.overview;
      item.genres = Array.isArray(tmdb.genres) && tmdb.genres.length ? tmdb.genres : item.genres;
      item.poster_path = tmdb.poster_path || item.poster_path || null;
      item.backdrop_path = tmdb.backdrop_path || item.backdrop_path || null;
      item.vote_average = tmdb.vote_average || item.vote_average || 0;
      item.vote_count = tmdb.vote_count || item.vote_count || 0;
      item.year = tmdb.year ?? item.year ?? null;
      item.release_date = tmdb.release_date || item.release_date;
      item.tmdb_id = Number(tmdb.id) || item.tmdb_id || null;
      if (!item.trailer && tmdb.trailer) item.trailer = tmdb.trailer;
      item.metadata_source = "tmdb";
      if (tmdb.media_type === "anime" && item.media_type !== "movie") item.media_type = "anime";
    }
  } catch (error) {
    if (process.env.DFLIX_DEBUG) console.warn("[dflix] TMDB no pudo enriquecer la búsqueda:", (error as Error).message);
  }
  return items;
}

/** Limpia las cachés (útil para pruebas o para un botón de recarga). */
export function clearCatalogCache(): void {
  homeCache.clear();
  detailCache.clear();
  episodesCache.clear();
  searchCache.clear();
  genreListCache.clear();
  genreCache.clear();
  collectionCache.clear();
  listCache.clear();
}

/** Géneros que ofrece el provider (id/slug + nombre visible). */
export async function getCatalogGenres(
  providerNameValue: string,
): Promise<Array<{ id: string; name: string }>> {
  const provider = providers.get(providerNameValue);
  if (!provider) throw new Error(`Provider no encontrado: ${providerNameValue}`);
  const key = provider.name.toLowerCase();
  const cached = cacheGet(genreListCache, key);
  if (cached) return cached;

  return singleFlight(`genres:${key}`, async () => {
    try {
      const results = await withTimeout(provider.search("", 1), 9_000);
      const genres = results
        .filter((result): result is Genre => result instanceof Genre)
        .map((genre) => ({ id: genre.id, name: genre.name }))
        .filter((genre) => genre.id && genre.name);
      return cacheSet(genreListCache, key, genres, GENRE_TTL);
    } catch {
      return cacheSet(genreListCache, key, [], GENRE_TTL);
    }
  });
}

/** Títulos de un género del provider, ya en formato web. */
export async function getCatalogGenre(
  providerNameValue: string,
  genre: string,
  page = 1,
): Promise<CatalogItem[]> {
  const provider = providers.get(providerNameValue);
  if (!provider) throw new Error(`Provider no encontrado: ${providerNameValue}`);
  const slug = genre.trim().toLowerCase();
  if (!slug) return [];
  const key = `${provider.name.toLowerCase()}:${slug}:${page}`;
  const cached = cacheGet(genreCache, key);
  if (cached) return cached;

  return singleFlight(`genre:${key}`, async () => {
    try {
      if (typeof provider.getGenre !== "function") return [];
      const result = await withTimeout(provider.getGenre(slug, page), 15_000);
      const items = await enrichWithTmdb(
        mapSearchResults((result.shows || []) as Array<Movie | TvShow>, provider.name),
      );
      return cacheSet(genreCache, key, dedupeCatalogItems(items), GENRE_TTL);
    } catch (error) {
      if (process.env.DFLIX_DEBUG) {
        console.warn(`[dflix] género ${slug} falló en ${provider.name}:`, (error as Error).message);
      }
      return cacheSet(genreCache, key, [], GENRE_TTL);
    }
  });
}

/** Lista completa de películas, series o animes usando las funciones del provider. */
export async function getCatalogList(
  providerNameValue: string,
  kind: "movie" | "tv" | "anime",
  page = 1,
): Promise<CatalogItem[]> {
  const provider = providers.get(providerNameValue);
  if (!provider) throw new Error(`Provider no encontrado: ${providerNameValue}`);
  const key = `${provider.name.toLowerCase()}:${kind}:${page}`;
  const cached = cacheGet(listCache, key);
  if (cached) return cached;

  return singleFlight(`list:${key}`, async () => {
    try {
      let results: Array<Movie | TvShow> = [];
      if (kind === "movie") {
        results = await withTimeout(provider.getMovies(page), 20_000);
      } else if (kind === "tv") {
        results = await withTimeout(provider.getTvShows(page), 20_000);
      } else if (typeof provider.getAnimes === "function") {
        results = await withTimeout(provider.getAnimes(page), 20_000);
      } else if (typeof provider.getCollection === "function") {
        results = await withTimeout(provider.getCollection(`${provider.baseUrl}/animes`, page), 20_000);
      }

      const items = mapSearchResults(results, provider.name);
      if (kind === "anime") {
        items.forEach((item) => {
          if (item.media_type === "tv") item.media_type = "anime";
        });
      }
      return cacheSet(listCache, key, dedupeCatalogItems(await enrichWithTmdb(items)), GENRE_TTL);
    } catch (error) {
      if (process.env.DFLIX_DEBUG) {
        console.warn(`[dflix] lista ${kind} falló en ${provider.name}:`, (error as Error).message);
      }
      return cacheSet(listCache, key, [], GENRE_TTL);
    }
  });
}

/** Amplía una sección del home con el enlace "Ver todo" del provider. */
export async function getCatalogCollection(
  providerNameValue: string,
  url: string,
  page = 1,
): Promise<CatalogItem[]> {
  const provider = providers.get(providerNameValue);
  if (!provider) throw new Error(`Provider no encontrado: ${providerNameValue}`);
  const target = url.trim();
  if (!target) return [];
  const key = `${provider.name.toLowerCase()}:${target}:${page}`;
  const cached = cacheGet(collectionCache, key);
  if (cached) return cached;

  return singleFlight(`collection:${key}`, async () => {
    try {
      if (typeof provider.getCollection !== "function") return [];
      const results = await withTimeout(provider.getCollection(target, page), 20_000);
      return cacheSet(
        collectionCache,
        key,
        dedupeCatalogItems(await enrichWithTmdb(mapSearchResults(results, provider.name))),
        GENRE_TTL,
      );
    } catch (error) {
      if (process.env.DFLIX_DEBUG) {
        console.warn(
          `[dflix] colección ${target} falló en ${provider.name}:`,
          (error as Error).message,
        );
      }
      return cacheSet(collectionCache, key, [], GENRE_TTL);
    }
  });
}

/**
 * Busca en el provider activo. Solo si este no devuelve nada se prueban
 * los demás providers registrados, para no mezclar catálogos distintos.
 * Mantiene el orden y elimina duplicados por título/tipo/año.
 */
export async function searchCatalog(
  query: string,
  preferred?: string,
  page = 1,
): Promise<CatalogItem[]> {
  const text = query.trim();
  if (!text) return [];

  const key = `${(preferred || defaultProviderName()).toLowerCase()}:${text.toLowerCase()}:${page}`;
  const cached = cacheGet(searchCache, key);
  if (cached) return cached;

  return singleFlight(`search:${key}`, async () => {
    const searchWith = async (provider: BaseProvider) => {
      const results = await withTimeout(provider.search(text, page), 9_000);
      return mapSearchResults(results, provider.name);
    };
    const ordered = providerOrder(preferred);
    const primaryName = preferred?.trim() || defaultProviderName();
    const primary = ordered.find((provider) => provider.name === primaryName) || ordered[0];

    // Primero se consulta la URL de búsqueda del provider activo.
    let batches: CatalogItem[][] = [];
    if (primary) {
      try {
        const primaryItems = await searchWith(primary);
        if (primaryItems.length) batches = [primaryItems];
      } catch {
        // Se intenta el respaldo de otros providers registrados.
      }
    }
    // Solo si el provider activo no devolvió nada se prueban los demás.
    if (!batches.length) {
      const rest = ordered
        .filter((provider) => provider !== primary)
        .slice(0, SEARCH_PROVIDERS);
      const settled = await Promise.allSettled(rest.map(searchWith));
      batches = settled
        .filter((result): result is PromiseFulfilledResult<CatalogItem[]> => result.status === "fulfilled")
        .map((result) => result.value);
    }

    const merged: CatalogItem[] = [];
    const seen = new Set<string>();
    for (const batch of batches) {
      for (const item of batch) {
        const dedupeKey = `${item.media_type}:${normalizeTitle(item.title)}:${item.year || ""}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        merged.push(item);
        if (merged.length >= 80) break;
      }
      if (merged.length >= 80) break;
    }

    const enriched = await enrichSearchWithTmdb(merged, text);
    return cacheSet(searchCache, key, dedupeCatalogItems(enriched), SEARCH_TTL);
  });
}
