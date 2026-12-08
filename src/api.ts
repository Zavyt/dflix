/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · API de providers y extractores
 * --------------------------------------
 * Punto de entrada único para usar la capa traducida desde Elysia, la
 * consola de Bun o cualquier cliente HTTP:
 *
 *   import { api } from "./api";
 *   const home = await api.getHome("CineCalidad");
 *   const video = await api.resolve(server.src, server);
 *
 * No inventa datos: si un provider o extractor no está traducido, lanza
 * un error explícito que indica el archivo Java de origen.
 */
import {
  BaseProvider,
  ProviderRegistry,
  type SearchResult,
} from "./providers/base";
import { providers as providerRegistry, KNOWN_PROVIDERS, findKnownProvider, type KnownProvider } from "./providers";
import { ExtractorRegistry, ExtractorNotFoundError, type ExtractorMetadata } from "./extractors/base";
import { extractors as extractorRegistry, KNOWN_EXTRACTORS, findKnownExtractor, type KnownExtractor } from "./extractors";
import { VideoServer, type Category, type Episode, type Genre, type Movie, type People, type TvShow, type Video, type VideoType } from "./models";
import { hostOf } from "./core/utils";
import { captureEmbedVideo, isDirectMediaUrl } from "./core/embed";

/** Fallback genérico con navegador cuando ningún extractor resuelve el embed. */
const EMBED_FALLBACK = process.env.DFLIX_EMBED_FALLBACK !== "0";

export interface ProviderStatus extends KnownProvider {
  /** true si existe una clase traducida y registrada. */
  translated: boolean;
  /** Nombre con el que está registrado (puede diferir del nombre del APK). */
  registeredName: string | null;
}

export interface ExtractorStatus extends KnownExtractor {
  translated: boolean;
}

export class ProviderNotTranslatedError extends Error {
  constructor(name: string, readonly known: KnownProvider) {
    super(
      `El provider ${name} existe en el APK (${known.sourceClass}) pero todavía no está traducido a TypeScript.`,
    );
    this.name = "ProviderNotTranslatedError";
  }
}

export class ExtractorNotTranslatedError extends Error {
  constructor(link: string, readonly known: KnownExtractor) {
    super(
      `El host de ${link} está reconocido (${known.sourceClass}) pero su extractor todavía no está traducido.`,
    );
    this.name = "ExtractorNotTranslatedError";
  }
}

/**
 * Fachada de la capa de providers/extractores.
 */
export class DflixApi {
  constructor(
    readonly providers: ProviderRegistry = providerRegistry,
    readonly extractors: ExtractorRegistry = extractorRegistry,
  ) {}

  /* ------------------------- Catálogo ------------------------- */

  /** Providers traducidos. */
  listProviders(): BaseProvider[] {
    return this.providers.list();
  }

  /** Providers del APK, traducidos o no, con su estado. */
  providerStatus(): ProviderStatus[] {
    const registered = new Map(this.providers.list().map((provider) => [provider.name.toLowerCase(), provider]));
    return KNOWN_PROVIDERS.map((known) => {
      const match = registered.get(known.name.toLowerCase());
      return {
        ...known,
        translated: !!match,
        registeredName: match?.name ?? null,
      };
    });
  }

  /** Extractores traducidos. */
  listExtractors(): ExtractorMetadata[] {
    return this.extractors.info();
  }

  /** Extractores del APK, traducidos o no. */
  extractorStatus(): ExtractorStatus[] {
    const translated = new Set(this.extractors.names().map((name) => name.toLowerCase()));
    return KNOWN_EXTRACTORS.map((known) => ({
      ...known,
      translated: translated.has(known.name.toLowerCase()),
    }));
  }

  /** Resumen de cobertura para /api/providers/status. */
  status() {
    const providerStatus = this.providerStatus();
    const extractorStatus = this.extractorStatus();
    return {
      providers: {
        translated: providerStatus.filter((p) => p.translated).length,
        total: providerStatus.length,
        translatedNames: this.providers.names(),
        pending: providerStatus.filter((p) => !p.translated).map((p) => p.sourceClass),
      },
      extractors: {
        translated: extractorStatus.filter((e) => e.translated).length,
        total: extractorStatus.length,
        translatedNames: this.extractors.names(),
        pending: extractorStatus.filter((e) => !e.translated).map((e) => e.sourceClass),
      },
    };
  }

  /* ------------------------ Búsquedas ------------------------- */

  getProvider(name: string): BaseProvider {
    const provider = this.providers.get(name);
    if (provider) return provider;
    const known = findKnownProvider(name);
    if (known) throw new ProviderNotTranslatedError(name, known);
    throw new Error(`Provider no encontrado: ${name}`);
  }

  getExtractor(name: string) {
    const extractor = this.extractors.get(name);
    if (extractor) return extractor;
    const known = findKnownExtractor(name);
    if (known) throw new ExtractorNotTranslatedError(name, known);
    throw new Error(`Extractor no encontrado: ${name}`);
  }

  findExtractor(link: string, server?: VideoServer | null) {
    return this.extractors.find(link, server);
  }

  /* --------------------- Métodos del provider ------------------ */

  async getHome(providerName: string): Promise<Category[]> {
    return this.getProvider(providerName).getHome();
  }

  async search(providerName: string, query: string, page = 1): Promise<SearchResult[]> {
    return this.getProvider(providerName).search(query, page);
  }

  async getMovies(providerName: string, page = 1): Promise<Movie[]> {
    return this.getProvider(providerName).getMovies(page);
  }

  async getTvShows(providerName: string, page = 1): Promise<TvShow[]> {
    return this.getProvider(providerName).getTvShows(page);
  }

  async getMovie(providerName: string, id: string): Promise<Movie> {
    return this.getProvider(providerName).getMovie(id);
  }

  async getTvShow(providerName: string, id: string): Promise<TvShow> {
    return this.getProvider(providerName).getTvShow(id);
  }

  async getEpisodesBySeason(providerName: string, id: string, season?: number): Promise<Episode[]> {
    return this.getProvider(providerName).getEpisodesBySeason(id, season);
  }

  async getServers(providerName: string, id: string, type: VideoType): Promise<VideoServer[]> {
    return this.getProvider(providerName).getServers(id, type);
  }

  async getGenre(providerName: string, genre: string, page = 1): Promise<Genre> {
    return this.getProvider(providerName).getGenre(genre, page);
  }

  async getPeople(providerName: string, id: string, page = 1): Promise<People> {
    return this.getProvider(providerName).getPeople(id, page);
  }

  /**
   * Resuelve un servidor. Si el provider no implementa `getVideo`, se
   * usa su `src` (o su `id`) con el registro de extractores, igual que
   * hacía `Extractor.Companion.extract` en el APK.
   */
  async getVideo(providerName: string, server: VideoServer | string): Promise<Video> {
    const videoServer = typeof server === "string"
      ? new VideoServer({ id: server, src: server })
      : server;

    let candidate = videoServer.src || videoServer.id || "";
    let providerVideo: Video | null = null;
    let providerError: unknown = null;

    try {
      providerVideo = await this.getProvider(providerName).getVideo(videoServer);
      if (providerVideo.getType() !== "iframe") return providerVideo;
      // Un iframe no se puede pasar a Video.js: hay que abrirlo en el
      // navegador oculto y capturar el HLS/MP4 que reproduce.
      candidate = providerVideo.getSource() || candidate;
    } catch (error) {
      providerError = error;
    }

    let extractorError: unknown = null;
    if (candidate) {
      try {
        const extracted = await this.resolve(candidate, videoServer);
        if (extracted.getType() !== "iframe") return extracted;
        candidate = extracted.getSource() || candidate;
        extractorError = new Error("El extractor devolvió un iframe en lugar de un vídeo directo.");
      } catch (error) {
        extractorError = error;
      }
    }

    let embedError: unknown = null;
    if (
      EMBED_FALLBACK &&
      candidate &&
      /^https?:\/\//i.test(candidate) &&
      !isDirectMediaUrl(candidate)
    ) {
      try {
        return await captureEmbedVideo(candidate, {
          referer: videoServer.src && videoServer.src !== candidate ? videoServer.src : undefined,
        });
      } catch (error) {
        embedError = error;
      }
    }

    const messages = [providerError, extractorError, embedError]
      .filter((error): error is Error => error instanceof Error)
      .map((error) => error.message)
      .filter(Boolean);
    throw new Error(
      messages.length
        ? Array.from(new Set(messages)).join(" · ")
        : `No se pudo resolver el vídeo de ${providerName}`,
    );
  }

  /* -------------------------- Extractores ---------------------- */

  /**
   * Resuelve un enlace de reproductor con el primer extractor que
   * coincida. Si el host está en el catálogo pero sin traducir, el error
   * lo dice explícitamente.
   */
  async resolve(link: string, server?: VideoServer | null): Promise<Video> {
    try {
      return await this.extractors.extract(link, server);
    } catch (error) {
      if (!(error instanceof ExtractorNotFoundError)) throw error;
      const known = knownExtractorForLink(link);
      if (known) throw new ExtractorNotTranslatedError(link, known);
      throw error;
    }
  }

  /** Alias corto de `resolve`. */
  async extract(link: string, server?: VideoServer | null): Promise<Video> {
    return this.resolve(link, server);
  }
}

/** Busca en el catálogo un extractor cuyo dominio coincida con el enlace. */
export function knownExtractorForLink(link: string): KnownExtractor | null {
  const host = hostOf(link);
  if (!host) return null;
  for (const known of KNOWN_EXTRACTORS) {
    const hosts = [known.mainUrl, ...known.aliasUrls].map(hostOf).filter(Boolean);
    if (hosts.some((candidate) => host === candidate || host.endsWith(`.${candidate}`))) return known;
    for (const source of known.rotatingDomain) {
      try {
        if (new RegExp(source, "i").test(host)) return known;
      } catch {
        /* expresión del APK no válida en JS: se ignora */
      }
    }
  }
  return null;
}

/** Instancia lista para usar. */
export const api = new DflixApi();

export default api;
