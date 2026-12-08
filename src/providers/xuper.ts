/**
 * Autor: Antonio Mirabal · Creado: 2026-12-03
 * Dflix · Provider XuperTV
 * -----------------------
 * Adaptador del portal XuperTV (Magis) al contrato de providers de Dflix.
 *
 * La lógica de negocio vive en los módulos MIT de Xuper dentro de
 * `./xuper/lib`: sesión/portal (magis), DNS-over-HTTPS (dnsx), resolución
 * de CDN (upstream), MovieZone, TvPlus y el proxy HLS/TS. Este archivo
 * traduce sus respuestas al modelo de Dflix y conserva los ids del portal
 * para que catálogo, búsqueda, fichas, episodios y reproducción usen
 * siempre el mismo contenido real.
 *
 * Los ids que expone Dflix son:
 *   xuper:m:<contentId>          película
 *   xuper:s:<contentId>          serie
 *   xuper:e:<serie>:<episodio>   episodio
 *   xuper:l:<code>~<nombre>      canal en vivo
 *   xuper:season:<serie>:<n>     temporada
 */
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
  Subtitle,
  type VideoType,
} from "../models";
import { BaseProvider, type SearchResult } from "./base";
import {
  addSubtitle,
  addVideo,
  call,
  ensureProxy,
  magis,
  moviezone,
  tvplus,
  type XuperRecord,
} from "./xuper/runtime";
import { spanishAudioIndex, startTranscode } from "./xuper/transcode";
import { logPlayback } from "../playback-log";

const NAME = "XuperTV";
const BASE_URL = "https://github.com/cristianco7/XUPER-HYDRA-PORT-WEBOS";
const LOGO = "https://raw.githubusercontent.com/cristianco7/XUPER-HYDRA-PORT-WEBOS/main/webos/fidelity/images/icon-large.png";
const LANGUAGE = "es";

const MOVIE_PREFIX = "xuper:m:";
const SERIES_PREFIX = "xuper:s:";
const EPISODE_PREFIX = "xuper:e:";
const LIVE_PREFIX = "xuper:l:";
const SEASON_PREFIX = "xuper:season:";
const MZ_PREFIX = "xuper:mz:";

const HOME_TTL = 90_000;

/**
 * Normaliza la lista de idiomas de audio que publica Magis. El orden es
 * importante: es el mismo que usan los PIDs del TS y `-map 0:a:<índice>`.
 */
function audioTrackList(audio: unknown): string[] {
  const values = Array.isArray(audio) ? audio : String(audio || "").split(",");
  return values
    .map((value) => String(value || "").trim())
    .filter((value) => value.length > 0);
}

interface DetailResult {
  item: XuperRecord;
  episodes: XuperRecord[];
  seasons: XuperRecord[];
}

interface LiveChannel {
  channelCode?: string;
  name?: string;
  logo?: string;
  now?: string;
  next?: string;
  time?: string;
  uhd?: boolean;
  fav?: boolean;
}

export class XuperTvProvider extends BaseProvider {
  readonly name = NAME;
  readonly baseUrl = BASE_URL;
  readonly logo = LOGO;
  readonly language = LANGUAGE;
  readonly support = { movies: true, tvShows: true, iptv: true };

  private homeCache: { at: number; categories: Category[] } | null = null;
  private vodCache: { at: number; items: XuperRecord[] } | null = null;
  private liveCategoriesCache: Array<{ id: string; name: string; code?: string }> | null = null;
  private liveChannelsCache = new Map<string, { at: number; items: LiveChannel[] }>();
  private liveById = new Map<string, LiveChannel>();
  private detailCache = new Map<string, { at: number; value: DetailResult }>();
  private seasonEpisodesCache = new Map<string, { at: number; items: XuperRecord[] }>();
  private titles = new Map<string, { title?: string; kind?: string; season?: number; number?: number }>();
  private movieZoneCache = new Map<string, { at: number; item: XuperRecord | null }>();

  /* ---------------------------- utilidades ---------------------------- */

  private async detail(contentId: string): Promise<DetailResult> {
    const cached = this.detailCache.get(contentId);
    if (cached && Date.now() - cached.at < 120_000) return cached.value;
    const value = await call<DetailResult>(magis.detail, contentId);
    this.detailCache.set(contentId, { at: Date.now(), value });
    return value;
  }

  private async seasonEpisodes(seriesId: string, season: XuperRecord): Promise<XuperRecord[]> {
    const key = `${seriesId}:${String(season.id || season.number || "")}`;
    const cached = this.seasonEpisodesCache.get(key);
    if (cached && Date.now() - cached.at < 120_000) return cached.items;
    const detail = await this.detail(String(season.id || seriesId));
    const items = Array.isArray(detail.episodes) ? detail.episodes : [];
    this.seasonEpisodesCache.set(key, { at: Date.now(), items });
    return items;
  }

  private movieId(id: XuperRecord): string {
    return MOVIE_PREFIX + String(id.id || "");
  }

  private seriesId(id: XuperRecord): string {
    return SERIES_PREFIX + String(id.id || "");
  }

  private episodeId(seriesId: string, episode: XuperRecord): string {
    return `${EPISODE_PREFIX}${seriesId}:${String(episode.id || "")}`;
  }

  private seasonId(seriesId: string, number: number): string {
    return `${SEASON_PREFIX}${seriesId}:${number}`;
  }

  private liveId(channel: LiveChannel): string {
    const code = String(channel.channelCode || "");
    const name = String(channel.name || "").trim();
    // El nombre viaja en el id para que una ficha abierta directamente
    // (sin pasar por la home) muestre el canal real, no el código interno.
    const suffix = name && name !== code ? `~${encodeURIComponent(name)}` : "";
    return LIVE_PREFIX + code + suffix;
  }

  private parseLiveId(value: string): { code: string; name: string } {
    const raw = value.startsWith(LIVE_PREFIX) ? value.slice(LIVE_PREFIX.length) : value;
    const separator = raw.indexOf("~");
    if (separator < 0) return { code: raw, name: "" };
    let name = raw.slice(separator + 1);
    try {
      name = decodeURIComponent(name);
    } catch {
      // Se conserva el texto tal cual si el id trae una codificación rota.
    }
    return { code: raw.slice(0, separator), name };
  }

  private rawId(id: string, prefix: string): string {
    return id.startsWith(prefix) ? id.slice(prefix.length) : id;
  }

  /** Guarda el título/kind que acompañan a un id para poder identificarlo en los logs. */
  private rememberTitle(id: string, type: VideoType): void {
    if (!id) return;
    if (this.titles.size > 300) {
      const oldest = this.titles.keys().next().value;
      if (oldest) this.titles.delete(oldest);
    }
    this.titles.set(id, {
      title: type.title || undefined,
      kind: type.kind,
      season: type.kind === "episode" ? type.season : undefined,
      number: type.kind === "episode" ? type.number : undefined,
    });
  }

  private titleInfo(id: string): { title?: string; kind?: string; season?: number; number?: number } {
    return this.titles.get(id) || {};
  }

  /** Normaliza títulos para cruzar XuperTV con MovieZone sin falsos positivos. */
  private matchTitle(value: string): string {
    return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/\s*\(\d{4}\)\s*$/, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  private matchYear(value: unknown): number | null {
    const match = /\d{4}/.exec(String(value || ""));
    return match ? Number(match[0]) : null;
  }

  /**
   * Busca el mismo título en MovieZone (fallback H.264 incluido en Xuper).
   * Solo se acepta una coincidencia exacta de título y, si hay año, de año.
   */
  private async movieZoneMatch(type: VideoType): Promise<XuperRecord | null> {
    if (type.kind !== "movie" || process.env.DFLIX_XUPER_MOVIEZONE === "0") return null;
    const title = String(type.title || "").trim();
    if (!title) return null;
    const year = this.matchYear(type.releaseDate);
    const key = `${this.matchTitle(title)}|${year || ""}`;
    const cached = this.movieZoneCache.get(key);
    if (cached && Date.now() - cached.at < 10 * 60_000) return cached.item;

    try {
      const result = await Promise.race([
        call<{ items?: XuperRecord[] }>(moviezone.search, title, 1),
        new Promise<{ items: XuperRecord[] }>((resolve) => {
          const timer = setTimeout(() => resolve({ items: [] }), 7_000);
          timer.unref?.();
        }),
      ]);
      const wanted = this.matchTitle(title);
      const item = (Array.isArray(result?.items) ? result.items : []).find((candidate) => {
        if (!candidate || (candidate.type && !/movie/i.test(String(candidate.type)))) return false;
        if (this.matchTitle(String(candidate.title || "")) !== wanted) return false;
        const candidateYear = this.matchYear(candidate.year || candidate.title);
        if (year && candidateYear && year !== candidateYear) return false;
        return true;
      }) || null;
      if (this.movieZoneCache.size > 200) {
        const oldest = this.movieZoneCache.keys().next().value;
        if (oldest) this.movieZoneCache.delete(oldest);
      }
      this.movieZoneCache.set(key, { at: Date.now(), item });
      return item;
    } catch {
      this.movieZoneCache.set(key, { at: Date.now(), item: null });
      return null;
    }
  }

  /** Resuelve una fuente H.264 de MovieZone y la publica por el proxy de Dflix. */
  private async movieZoneVideo(mzId: string): Promise<Video> {
    const stream = await new Promise<XuperRecord>((resolve, reject) => {
      moviezone.resolve(mzId, null, {}, (error: unknown, result: XuperRecord) => {
        if (error) reject(error instanceof Error ? error : new Error(String(error)));
        else resolve(result);
      });
    });
    if (!stream || !stream.url) throw new Error("MovieZone no devolvió vídeo");
    const subtitles = Array.isArray(stream.subtitles)
      ? stream.subtitles.map((subtitle: XuperRecord) =>
          new Subtitle({
            label: String(subtitle.lang || "Subtítulo"),
            language: String(subtitle.lang || ""),
            file: addSubtitle(String(subtitle.url || "")),
          }),
        ).filter((subtitle) => !!subtitle.file)
      : [];
    logPlayback({
      event: "resolve-moviezone",
      provider: NAME,
      movieZoneId: mzId,
      title: this.titleInfo(MZ_PREFIX + mzId).title || null,
      kind: this.titleInfo(MZ_PREFIX + mzId).kind || null,
      codec: "H264",
      quality: stream.quality || null,
      mime: stream.mime || null,
      source: stream.url,
      headers: Object.keys(stream.headers || {}),
      subtitles: subtitles.length,
    });
    // MovieZone entrega un HLS normal (Vimeo). Se deja que el proxy
    // genérico de Dflix reescriba el master/segmentos y aplique Referer/UA.
    return new Video({
      source: String(stream.url),
      type: "hls",
      headers: (stream.headers || null) as Record<string, string> | null,
      codec: "H264",
      duration: Number(stream.duration) || null,
      subtitles,
    });
  }

  private isSeriesItem(item: XuperRecord): boolean {
    const kind = String(item.kind || "").toLowerCase();
    const type = String(item.type || "").toLowerCase();
    return (
      /serie|anime|novela|teleplay|miniserie/.test(kind) ||
      type === "teleplay" ||
      Number(item.volumeCount) > 0
    );
  }

  private isAnimeItem(item: XuperRecord): boolean {
    return /anime/i.test(String(item.category || "")) || /anime/i.test(String(item.kind || ""));
  }

  private toModel(item: XuperRecord, forceSeries?: boolean): Movie | TvShow {
    const series = forceSeries ?? this.isSeriesItem(item);
    const poster = String(item.poster || item.landscape || item.backdrop || "") || null;
    const banner = String(item.backdrop || item.landscape || item.poster || "") || null;
    const overview = String(item.synopsis || item.overview || "") || null;
    const release = this.releaseOf(item);
    const rating = Number.parseFloat(String(item.score || "")) || null;
    const genres = Array.isArray(item.genres) ? item.genres.map((g: unknown) => String(g)) : [];
    const actors = String(item.actors || "")
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean)
      .slice(0, 30);
    const base = {
      id: series ? this.seriesId(item) : this.movieId(item),
      title: String(item.title || item.name || "Sin título"),
      overview,
      poster,
      banner,
      released: release,
      rating,
      genres,
      cast: actors.map((name) => new People({ name })),
      providerName: NAME,
    };

    if (series) {
      return new TvShow({
        ...base,
        isAnime: this.isAnimeItem(item),
        episodeCount: Number(item.volumeCount) || null,
      });
    }
    return new Movie(base);
  }

  private releaseOf(item: XuperRecord): string | null {
    const release = String(item.releaseDate || "").trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(release)) return release.slice(0, 10);
    const year = /\d{4}/.exec(String(item.year || ""));
    return year ? `${year[0]}-01-01` : null;
  }

  private liveToShow(channel: LiveChannel): TvShow {
    const title = channel.name || channel.channelCode || "Canal en vivo";
    const id = this.liveId(channel);
    if (channel.channelCode) this.liveById.set(channel.channelCode, channel);
    const poster = channel.logo || null;
    return new TvShow({
      id,
      title,
      overview: [channel.now, channel.next].filter(Boolean).join(" · ") || "Canal en vivo de XuperTV",
      poster,
      banner: poster,
      providerName: NAME,
      seasons: [
        new Season({
          // La temporada usa el mismo id del canal: así el reproductor
          // pide los episodios con un id que el provider sabe resolver.
          id,
          number: 1,
          title: "Señal en vivo",
          episodes: [new Episode({ id, number: 1, title: "Reproducir señal" })],
        }),
      ],
    });
  }

  /* ----------------------------- catálogo ----------------------------- */

  async getHome(): Promise<Category[]> {
    if (this.homeCache && Date.now() - this.homeCache.at < HOME_TTL) {
      return this.homeCache.categories;
    }

    const roots: Array<{ root: string; name: string }> = [
      { root: "featured", name: "Destacados" },
      { root: "movies", name: "Películas" },
      { root: "series", name: "Series" },
      { root: "kids", name: "Kids" },
      { root: "anime", name: "Anime" },
      { root: "free", name: "Gratis" },
    ];

    const categories: Category[] = [];
    const vodItems: XuperRecord[] = [];

    const results = await Promise.allSettled(
      roots.map(async ({ root, name }) => {
        const data = await call<{ items?: XuperRecord[] }>(magis.home, root, 1);
        return { root, name, items: Array.isArray(data?.items) ? data.items : [] };
      }),
    );

    for (const result of results) {
      if (result.status !== "fulfilled") continue;
      const { root, name, items } = result.value;
      if (!items.length) continue;
      vodItems.push(...items);
      const list = items.slice(0, 30).map((item) => this.toModel(item));
      categories.push(new Category({
        name,
        list,
        moreUrl: `xuper://root/${root}`,
      }));
    }

    this.vodCache = { at: Date.now(), items: vodItems };

    this.homeCache = { at: Date.now(), categories };
    return categories;
  }

  async getMovies(page = 1): Promise<Movie[]> {
    const data = await call<{ items?: XuperRecord[] }>(magis.home, "movies", Math.max(1, page));
    return (data?.items || [])
      .map((item) => this.toModel(item, false))
      .filter((item): item is Movie => item instanceof Movie);
  }

  async getTvShows(page = 1): Promise<TvShow[]> {
    const data = await call<{ items?: XuperRecord[] }>(magis.home, "series", Math.max(1, page));
    return (data?.items || [])
      .map((item) => this.toModel(item, true))
      .filter((item): item is TvShow => item instanceof TvShow);
  }

  async getAnimes(page = 1): Promise<Array<Movie | TvShow>> {
    const data = await call<{ items?: XuperRecord[] }>(magis.home, "anime", Math.max(1, page));
    return (data?.items || []).map((item) => this.toModel(item));
  }

  async search(query: string, page = 1): Promise<SearchResult[]> {
    const text = query.trim();
    if (!text) return this.genres();
    const data = await call<{ items?: XuperRecord[] }>(magis.search, text, Math.max(1, page));
    return (data?.items || []).map((item) => this.toModel(item));
  }

  async getCollection(url: string, page = 1): Promise<Array<Movie | TvShow>> {
    const value = String(url || "");
    if (value.startsWith("xuper://live/")) {
      const id = decodeURIComponent(value.slice("xuper://live/".length));
      const channels = await this.liveChannels(id, Math.max(1, page), 60);
      return channels.map((channel) => this.liveToShow(channel));
    }
    if (value === "xuper://live") {
      const channels = await this.liveChannels("", Math.max(1, page), 60);
      return channels.map((channel) => this.liveToShow(channel));
    }
    const root = value.startsWith("xuper://root/")
      ? value.slice("xuper://root/".length)
      : "movies";
    const data = await call<{ items?: XuperRecord[] }>(magis.home, root, Math.max(1, page));
    return (data?.items || []).map((item) => this.toModel(item));
  }

  async getGenre(genre: string, page = 1): Promise<Genre> {
    const needle = String(genre || "").trim().toLowerCase();
    if (!needle) return new Genre({ id: genre, name: genre, shows: [] });
    const items = (await this.allVod()).filter((item) => {
      const genres = Array.isArray(item.genres) ? item.genres.map((g: unknown) => String(g).toLowerCase()) : [];
      return genres.some((value: string) => value === needle || value.includes(needle));
    });
    const start = Math.max(0, (Math.max(1, page) - 1) * 40);
    return new Genre({
      id: genre,
      name: genre.replace(/-/g, " "),
      shows: items.slice(start, start + 40).map((item) => this.toModel(item)),
    });
  }

  private async genres(): Promise<Genre[]> {
    const items = await this.allVod().catch(() => []);
    const map = new Map<string, string>();
    for (const item of items) {
      for (const genre of Array.isArray(item.genres) ? item.genres : []) {
        const name = String(genre || "").trim();
        // El portal a veces mete el año como si fuera un género ("2021").
        if (name && !/^\d{4}$/.test(name)) map.set(name.toLowerCase(), name);
      }
    }
    return Array.from(map.entries())
      .sort((a, b) => a[1].localeCompare(b[1], "es"))
      .map(([id, name]) => new Genre({ id, name }));
  }

  private async allVod(): Promise<XuperRecord[]> {
    if (this.vodCache && Date.now() - this.vodCache.at < 180_000) return this.vodCache.items;
    const roots = ["featured", "movies", "series", "kids", "anime", "free"];
    const results = await Promise.allSettled(
      roots.map((root) => call<{ items?: XuperRecord[] }>(magis.home, root, 1)),
    );
    const items: XuperRecord[] = [];
    for (const result of results) {
      if (result.status === "fulfilled" && Array.isArray(result.value?.items)) {
        items.push(...result.value.items);
      }
    }
    this.vodCache = { at: Date.now(), items };
    return items;
  }

  /* ------------------------------ fichas ------------------------------ */

  async getMovie(id: string): Promise<Movie> {
    const raw = this.rawId(id, MOVIE_PREFIX);
    const detail = await this.detail(raw);
    const model = this.toModel(detail.item, false);
    return model instanceof Movie ? model : new Movie({ id, title: model.title });
  }

  async getTvShow(id: string): Promise<TvShow> {
    if (id.startsWith(LIVE_PREFIX)) {
      const { code, name } = this.parseLiveId(id);
      const cached = this.liveById.get(code);
      if (cached) return this.liveToShow(cached);

      // Si el id trae el nombre (catálogo) se usa directamente. Si no, se
      // intenta resolver la señal; su `name` puede ser el propio código y
      // en ese caso se muestra una ficha genérica en lugar de un texto raro.
      const channel: LiveChannel = {
        channelCode: code,
        name: name || undefined,
      };
      if (!channel.name) {
        try {
          const stream = await call<XuperRecord>(magis.resolveLive, code);
          const resolved = String(stream?.name || "").trim();
          if (resolved && resolved !== code) channel.name = resolved;
        } catch {
          // El canal no responde: se usa la ficha genérica.
        }
      }
      if (channel.name) {
        this.liveById.set(code, channel);
        return this.liveToShow(channel);
      }
      return new TvShow({
        id,
        title: "Canal en vivo",
        overview: "Canal en vivo de XuperTV",
        seasons: [new Season({
          id,
          number: 1,
          title: "Señal en vivo",
          episodes: [new Episode({ id, number: 1, title: "Reproducir señal" })],
        })],
      });
    }

    const raw = this.rawId(id, SERIES_PREFIX);
    const detail = await this.detail(raw);
    const model = this.toModel(detail.item, true);
    const seasons = Array.isArray(detail.seasons) ? detail.seasons : [];
    const ownSeasonNumber = Number(
      (seasons.find((season) => String(season.id) === raw) || {}).number,
    ) || 1;

    const mappedSeasons = seasons.length
      ? await Promise.all(
          seasons.map(async (season) => {
            const number = Number(season.number) || 1;
            const episodes = number === ownSeasonNumber && detail.episodes?.length
              ? detail.episodes
              : await this.seasonEpisodes(raw, season).catch(() => []);
            const partId = String(season.id) || raw;
            return new Season({
              id: this.seasonId(raw, number),
              number,
              title: `Temporada ${number}`,
              poster: model.poster || null,
              episodes: episodes.map((episode) => this.episodeFrom(partId, season, episode)),
            });
          }),
        )
      : [new Season({
          id: this.seasonId(raw, 1),
          number: 1,
          title: "Temporada 1",
          poster: model.poster || null,
          episodes: (detail.episodes || []).map((episode) => this.episodeFrom(raw, { number: 1 }, episode)),
        })];

    return new TvShow({
      id: this.seriesId(detail.item),
      title: model.title,
      overview: model.overview,
      poster: model.poster,
      banner: model.banner,
      released: model.released,
      rating: model.rating,
      genres: model.genres,
      cast: model.cast,
      isAnime: model instanceof TvShow ? model.isAnime : false,
      episodeCount: Number(detail.item?.volumeCount) || null,
      seasons: mappedSeasons,
    });
  }

  private episodeFrom(seriesId: string, season: XuperRecord, episode: XuperRecord): Episode {
    const number = Number(episode.number) || 1;
    const title = String(episode.title || episode.name || `Episodio ${number}`)
      .replace(new RegExp(`^.*?(?:T\\d+_)?${number}$`, "i"), "")
      .trim() || `Episodio ${number}`;
    return new Episode({
      id: this.episodeId(seriesId, episode),
      number,
      title,
      overview: String(episode.description || "") || null,
      poster: String(episode.picture || "") || null,
      runtime: this.runtimeMinutes(episode.duration),
      season: Number(season.number) || 1,
    });
  }

  async getEpisodesBySeason(id: string, season?: number): Promise<Episode[]> {
    if (id.startsWith(SEASON_PREFIX)) {
      const rest = id.slice(SEASON_PREFIX.length);
      const separator = rest.lastIndexOf(":");
      const seriesId = separator > 0 ? rest.slice(0, separator) : rest;
      const number = separator > 0 ? Number(rest.slice(separator + 1)) : Number(season) || 1;
      const detail = await this.detail(seriesId);
      const ownSeasonNumber = Number(
        ((detail.seasons || []).find((item) => String(item.id) === seriesId) || {}).number,
      ) || 1;
      const seasonItem = (detail.seasons || []).find((item) => Number(item.number) === number)
        || (detail.seasons || [])[0]
        || { number };
      const episodes = number === ownSeasonNumber && detail.episodes?.length
        ? detail.episodes
        : await this.seasonEpisodes(seriesId, seasonItem).catch(() => []);
      const partId = String(seasonItem.id) || seriesId;
      return episodes.map((episode) => this.episodeFrom(partId, seasonItem, episode));
    }

    if (id.startsWith(LIVE_PREFIX)) {
      return [new Episode({ id, number: 1, title: "Reproducir señal" })];
    }

    const raw = this.rawId(id, SERIES_PREFIX);
    const detail = await this.detail(raw);
    const ownSeasonNumber = Number(
      ((detail.seasons || []).find((item) => String(item.id) === raw) || {}).number,
    ) || 1;
    const seasonItem = (detail.seasons || []).find((item) => Number(item.number) === (season || ownSeasonNumber))
      || (detail.seasons || [])[0]
      || { number: season || 1 };
    const episodes = (Number(seasonItem.number) || 1) === ownSeasonNumber && detail.episodes?.length
      ? detail.episodes
      : await this.seasonEpisodes(raw, seasonItem).catch(() => []);
    const partId = String(seasonItem.id) || raw;
    return episodes.map((episode) => this.episodeFrom(partId, seasonItem, episode));
  }

  /* --------------------------- servidores/vídeo ----------------------- */

  isLiveContent(id: string): boolean {
    return String(id || "").startsWith(LIVE_PREFIX);
  }

  async getServers(id: string, type: VideoType): Promise<VideoServer[]> {
    this.rememberTitle(id, type);
    let primary: VideoServer;
    if (id.startsWith(LIVE_PREFIX)) {
      primary = new VideoServer({ id, name: "XuperTV · En vivo", src: id });
    } else if (id.startsWith(EPISODE_PREFIX)) {
      primary = new VideoServer({ id, name: "XuperTV", src: id });
    } else if (id.startsWith(MOVIE_PREFIX)) {
      primary = new VideoServer({ id, name: "XuperTV", src: id });
    } else if (id.startsWith(SERIES_PREFIX)) {
      const raw = this.rawId(id, SERIES_PREFIX);
      const detail = await this.detail(raw);
      const first = detail.episodes?.[0];
      if (first) {
        const episodeId = this.episodeId(raw, first);
        this.rememberTitle(episodeId, type);
        primary = new VideoServer({ id: episodeId, name: "XuperTV", src: id });
      } else {
        primary = new VideoServer({ id, name: "XuperTV", src: id });
      }
    } else {
      primary = new VideoServer({ id, name: "XuperTV", src: id });
    }

    // Alternativa H.264 opcional: MovieZone solo si el título y el año
    // coinciden exactamente. Si falla, el reproductor usa XuperTV normal.
    if (type.kind === "movie") {
      const match = await this.movieZoneMatch(type).catch(() => null);
      if (match?.id) {
        const mzServerId = MZ_PREFIX + String(match.id);
        this.rememberTitle(mzServerId, type);
        return [
          new VideoServer({
            id: mzServerId,
            name: "XuperTV · H.264",
            src: id,
          }),
          primary,
        ];
      }
    }
    return [primary];
  }

  /** Resuelve la señal de un id de Dflix sin registrarla en el proxy. */
  private async resolveStream(id: string): Promise<{ stream: XuperRecord; seriesId: string; contentId: string }> {
    let contentId = id;
    let seriesId = "";
    if (id.startsWith(EPISODE_PREFIX)) {
      const rest = id.slice(EPISODE_PREFIX.length);
      const separator = rest.lastIndexOf(":");
      if (separator > 0) {
        seriesId = rest.slice(0, separator);
        contentId = rest.slice(separator + 1);
      }
    } else if (id.startsWith(MOVIE_PREFIX)) {
      contentId = id.slice(MOVIE_PREFIX.length);
    } else if (id.startsWith(SERIES_PREFIX)) {
      const raw = id.slice(SERIES_PREFIX.length);
      const detail = await this.detail(raw);
      const first = detail.episodes?.[0];
      if (!first) throw new Error("XuperTV: la serie no tiene episodios");
      seriesId = raw;
      contentId = String(first.id || "");
    }

    const [stream] = await Promise.all([
      call<XuperRecord>(magis.resolve, contentId, seriesId, {}),
      ensureProxy(),
    ]);
    if (!stream || !stream.url) throw new Error("XuperTV: el portal no devolvió vídeo");
    return { stream, seriesId, contentId };
  }

  async getVideo(server: VideoServer): Promise<Video> {
    const id = server.id || server.src;
    if (!id) throw new Error("XuperTV: servidor sin id");

    if (id.startsWith(MZ_PREFIX)) {
      return this.movieZoneVideo(id.slice(MZ_PREFIX.length));
    }

    if (id.startsWith(LIVE_PREFIX)) {
      return this.liveVideo(this.parseLiveId(id).code);
    }

    const { stream, seriesId, contentId } = await this.resolveStream(id);

    const hls =
      /mpegurl/i.test(String(stream.mime || "")) ||
      /video\/mp2t/i.test(String(stream.mime || "")) ||
      /\.m3u8(?:[?#]|$)/i.test(String(stream.url)) ||
      /\.ts(?:[?#]|$)/i.test(String(stream.url));
    const proxied = addVideo(
      String(stream.url),
      (stream.headers || null) as XuperRecord,
      Number(stream.duration) || 0,
      Array.isArray(stream.backupUrls) ? stream.backupUrls : [],
      { hls },
    );
    const subtitles = Array.isArray(stream.subtitles)
      ? stream.subtitles.map((subtitle: XuperRecord) =>
          new Subtitle({
            label: String(subtitle.lang || "Subtítulo"),
            language: String(subtitle.lang || ""),
            file: addSubtitle(String(subtitle.url || "")),
          }),
        ).filter((subtitle) => !!subtitle.file)
      : [];

    // El navegador necesita saber si la primera pista del TS ya es la
    // española: hls.js elige el primer PID de audio y no permite cambiarlo
    // en un MPEG-TS. Si el español está más adelante, se usa el remux del
    // servidor (sin recodificar) para conservar el idioma.
    const audioTracks = audioTrackList(stream.audio);
    const audioIndex = spanishAudioIndex(audioTracks);

    const info = this.titleInfo(id);
    logPlayback({
      event: "resolve",
      provider: NAME,
      serverId: id,
      contentId,
      seriesId: seriesId || null,
      title: info.title || null,
      kind: info.kind || null,
      season: info.season ?? null,
      episode: info.number ?? null,
      mime: stream.mime || null,
      codec: stream.codec || stream.selectedTrack?.codec || null,
      quality: stream.quality || null,
      duration: Number(stream.duration) || 0,
      audio: audioTracks.length ? audioTracks.join(",") : null,
      audioIndex: audioIndex >= 0 ? audioIndex : null,
      audioCount: audioTracks.length || null,
      tracks: Array.isArray(stream.availableTracks) ? stream.availableTracks : [],
      source: stream.url,
      publicUrl: proxied.url,
      publicType: proxied.type,
      proxyMode: "xuper",
      headers: Object.keys(stream.headers || {}),
      backups: Array.isArray(stream.backupUrls) ? stream.backupUrls.length : 0,
      subtitles: subtitles.length,
    });

    return new Video({
      source: proxied.url,
      type: proxied.type,
      codec: String(stream.codec || stream.selectedTrack?.codec || "") || null,
      duration: Number(stream.duration) || null,
      audio: audioTracks.length ? audioTracks.join(",") : null,
      audioIndex: audioIndex >= 0 ? audioIndex : null,
      audioCount: audioTracks.length || null,
      subtitles,
    });
  }

  /**
   * Abre una conversión H.264 bajo demanda para un VOD HEVC y devuelve
   * la URL HLS same-origin. El directo nunca se transcodifica.
   */
  async transcode(
    id: string,
    start = 0,
    mode: "transcode" | "copy" = "transcode",
  ): Promise<{
    url: string;
    start: number;
    mode: "transcode" | "copy";
    audioIndex: number;
    audio: string | null;
  }> {
    if (id.startsWith(LIVE_PREFIX)) throw new Error("XuperTV: el directo no necesita conversión");
    const { stream, seriesId, contentId } = await this.resolveStream(id);
    // Magis devuelve todas las pistas de audio del título («por,spa,spa,eng»);
    // se elige la primera española en lugar de asumir que la 0 lo es.
    const audioIndex = spanishAudioIndex(stream.audio);
    const result = await startTranscode(
      String(stream.url),
      (stream.headers || null) as Record<string, string> | null,
      start,
      mode === "copy" ? "copy" : "transcode",
      audioIndex,
    );
    const info = this.titleInfo(id);
    logPlayback({
      event: "transcode",
      provider: NAME,
      serverId: id,
      contentId,
      seriesId: seriesId || null,
      title: info.title || null,
      kind: info.kind || null,
      season: info.season ?? null,
      episode: info.number ?? null,
      mode: result.mode,
      start: result.start,
      sourceCodec: stream.codec || stream.selectedTrack?.codec || null,
      source: stream.url,
      audioTracks: stream.audio || null,
      audioIndex: result.audioIndex,
      audio: result.audio,
      output: result.url,
    });
    return {
      url: result.url,
      start: result.start,
      mode: result.mode,
      audioIndex: result.audioIndex,
      audio: result.audio,
    };
  }

  private async liveVideo(channelCode: string): Promise<Video> {
    let stream: XuperRecord | null = null;
    try {
      stream = await call<XuperRecord>(magis.resolveLive, channelCode);
    } catch (error) {
      // Algunos canales se sirven por TvPlus; se intenta solo si el código
      // lo indica o si el portal no los resolvió.
      if (tvplus && /^tvplus:/i.test(channelCode)) {
        stream = await new Promise<XuperRecord>((resolve, reject) => {
          tvplus.resolve(
            channelCode.replace(/^tvplus:/i, ""),
            (error: unknown, result: XuperRecord) => {
              if (error) reject(error instanceof Error ? error : new Error(String(error)));
              else resolve(result);
            },
            { force: true },
          );
        });
      } else {
        throw error;
      }
    }
    if (!stream || !stream.url) throw new Error("XuperTV: el canal no está disponible");
    await ensureProxy();
    const is247 = /24\s*[\/x-]?\s*7/i.test(String(stream.name || channelCode));
    const proxied = addVideo(
      String(stream.url),
      (stream.headers || null) as XuperRecord,
      0,
      Array.isArray(stream.backupUrls) ? stream.backupUrls : [],
      { live: true, is247, hls: true },
    );
    logPlayback({
      event: "resolve-live",
      provider: NAME,
      channelCode,
      name: stream.name || null,
      codec: stream.codec || null,
      mime: stream.mime || null,
      source: stream.url,
      publicUrl: proxied.url,
      backups: Array.isArray(stream.backupUrls) ? stream.backupUrls.length : 0,
    });
    return new Video({ source: proxied.url, type: proxied.type });
  }

  /* ------------------------------- live ------------------------------- */

  private async liveCategories(): Promise<Array<{ id: string; name: string; code?: string }>> {
    if (this.liveCategoriesCache) return this.liveCategoriesCache;
    const categories = await call<Array<XuperRecord>>(magis.getLiveCategories);
    this.liveCategoriesCache = (Array.isArray(categories) ? categories : []).map((category) => ({
      id: String(category.id || category.code || ""),
      name: String(category.name || "TV en vivo"),
      code: category.code ? String(category.code) : undefined,
    }));
    return this.liveCategoriesCache;
  }

  private async liveChannels(columnId: string, page = 1, pageSize = 60): Promise<LiveChannel[]> {
    const key = `${columnId}:${page}:${pageSize}`;
    const cached = this.liveChannelsCache.get(key);
    if (cached && Date.now() - cached.at < 120_000) return cached.items;
    const channels = await call<LiveChannel[]>(
      magis.getLiveChannels,
      columnId || null,
      Math.max(1, page),
      Math.max(1, Math.min(250, pageSize)),
    );
    const items = Array.isArray(channels) ? channels : [];
    this.liveChannelsCache.set(key, { at: Date.now(), items });
    return items;
  }

  /** Categorías de TV en vivo para la sección «TV en vivo». */
  async liveCategoryList(): Promise<Array<{ id: string; name: string }>> {
    const categories = await this.liveCategories();
    return categories
      .filter((category) => category.id && category.name && !/^channellist$/i.test(category.name))
      .map((category) => ({ id: String(category.id), name: String(category.name) }));
  }

  /** Canales de una categoría de TV en vivo, listos para abrir en el reproductor. */
  async liveChannelList(
    categoryId = "",
    page = 1,
    pageSize = 90,
  ): Promise<Array<{
    id: string;
    name: string;
    logo: string | null;
    now: string;
    next: string;
    uhd: boolean;
  }>> {
    const channels = await this.liveChannels(categoryId, page, pageSize);
    return channels.map((channel) => ({
      id: this.liveId(channel),
      name: String(channel.name || channel.channelCode || "Canal en vivo"),
      logo: channel.logo || null,
      now: String(channel.now || "En vivo"),
      next: String(channel.next || ""),
      uhd: !!channel.uhd,
    }));
  }

  /* ------------------------------ utils ------------------------------- */

  private runtimeMinutes(value: unknown): number | null {
    const text = String(value || "").trim();
    if (!text) return null;
    const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text);
    if (!match) return null;
    const first = Number(match[1]);
    const second = Number(match[2]);
    const third = match[3] ? Number(match[3]) : null;
    return third == null ? first : first * 60 + second + Math.round(third / 60);
  }
}

export default XuperTvProvider;
