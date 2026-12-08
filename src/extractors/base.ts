/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor base y registro
 * ---------------------------------
 * Equivale a com.streamflixreborn.streamflix.extractors.Extractor y su
 * Companion: cada extractor resuelve un host de vídeo (Filemoon, Voe,
 * Streamtape…) a un enlace directo `Video`.
 */
import type { Video, VideoServer } from "../models";
import { hostOf, normalizeText } from "../core/utils";

export interface ExtractorMetadata {
  /** Nombre visible del extractor ("Filemoon", "Voe"…). */
  name: string;
  /** URL principal del host. */
  mainUrl: string;
  /** Dominios alternativos conocidos. */
  aliasUrls?: string[];
  /** Expresiones para dominios rotatorios (p. ej. md3xxx.xyz). */
  rotatingDomain?: RegExp[];
  /** Identificadores alternativos con los que los providers nombran al servidor. */
  serverIds?: string[];
  /** true si la clase es una traducción real (no un stub). */
  translated: boolean;
}

/**
 * Clase base de todos los extractores.
 *
 * El método principal es `extract(link, server?)`, que recibe la URL del
 * reproductor (normalmente la URL del iframe) y devuelve un `Video` con
 * la fuente directa. Igual que en Java, algunos hosts necesitan datos del
 * `server` (por ejemplo, el id de TMDB para los resolvers de Vidnest).
 */
export abstract class Extractor {
  abstract readonly name: string;
  abstract readonly mainUrl: string;
  readonly aliasUrls: string[] = [];
  readonly rotatingDomain: RegExp[] = [];
  readonly serverIds: string[] = [];

  /** Indica si el extractor sabe resolver una URL. */
  matches(link: string, server?: VideoServer | null): boolean {
    if (server) {
      const id = normalizeText(server.id);
      const name = normalizeText(server.name);
      if ([this.name, ...this.serverIds].some((value) => {
        const candidate = normalizeText(value);
        return candidate.length > 2 && (id === candidate || name === candidate || id.includes(candidate) || name.includes(candidate));
      })) return true;
    }
    const host = hostOf(link);
    if (!host) return false;
    const hosts = [this.mainUrl, ...this.aliasUrls].map(hostOf).filter(Boolean);
    if (hosts.some((h) => host === h || host.endsWith("." + h))) return true;
    return this.rotatingDomain.some((regex) => regex.test(host));
  }

  /** Resuelve la URL. Cada extractor implementa su lógica. */
  abstract extract(link: string, server?: VideoServer | null): Promise<Video>;

  /** Información serializable para la API. */
  info(): ExtractorMetadata {
    return {
      name: this.name,
      mainUrl: this.mainUrl,
      aliasUrls: this.aliasUrls,
      rotatingDomain: this.rotatingDomain,
      serverIds: this.serverIds,
      translated: true,
    };
  }
}

export class ExtractorNotFoundError extends Error {
  constructor(link: string) {
    super(`No hay ningún extractor para ${link}`);
    this.name = "ExtractorNotFoundError";
  }
}

/** Registro ordenado de extractores (equivalente a Extractor.Companion). */
export class ExtractorRegistry {
  private readonly items: Extractor[] = [];

  constructor(extractors: Extractor[] = []) {
    for (const extractor of extractors) this.register(extractor);
  }

  register(extractor: Extractor): this {
    if (!this.items.includes(extractor)) this.items.push(extractor);
    return this;
  }

  list(): Extractor[] {
    return [...this.items];
  }

  names(): string[] {
    return this.items.map((e) => e.name);
  }

  find(link: string, server?: VideoServer | null): Extractor | null {
    return this.items.find((extractor) => extractor.matches(link, server)) ?? null;
  }

  /** Devuelve el extractor por nombre exacto (sin distinguir mayúsculas). */
  get(name: string): Extractor | null {
    const needle = normalizeText(name);
    return this.items.find((e) => normalizeText(e.name) === needle) ?? null;
  }

  /**
   * Resuelve un enlace. Si ningún extractor coincide, lanza un error claro
   * en lugar de devolver un vídeo inventado.
   */
  async extract(link: string, server?: VideoServer | null): Promise<Video> {
    const extractor = this.find(link, server);
    if (!extractor) throw new ExtractorNotFoundError(link);
    return extractor.extract(link, server);
  }

  /** Información de todos los extractores. */
  info(): ExtractorMetadata[] {
    return this.items.map((e) => e.info());
  }
}
