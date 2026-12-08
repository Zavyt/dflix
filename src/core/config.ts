/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Configuración y preferencias de los providers
 * -----------------------------------------------------
 * Sustituye a UserPreferences del APK (SharedPreferences de Android).
 * En el servidor no hace falta persistencia en disco: los valores se
 * pueden fijar con variables de entorno o con la clase DflixApi.
 */

export interface DflixProviderConfig {
  /** Dominios personalizados por provider, p. ej. { Cuevana: "cuevana.gs" }. */
  customDomains: Record<string, string>;
  /** Dominios por defecto que el APK guardaba en preferencias. */
  cuevanaDomain: string;
  streamingCommunityDomain: string;
  poseidonDomain: string;
  moflixDomain: string;
  /** Idioma preferido (código ISO). */
  language: string;
  /** Proveedor que se considera activo. */
  currentProvider: string;
  /** Clave de TMDB (también se puede usar TMDB_API_KEY del .env). */
  tmdbApiKey: string;
  /** Caché arbitraria por provider (equivalente a providerCache). */
  providerCache: Record<string, Record<string, string>>;
  /** Desactiva los subtítulos automáticos del servidor. */
  serverAutoSubtitlesDisabled: boolean;
  /** Categorías de TMDB activas. */
  tmdbCategories: Set<string>;
}

const env = (key: string, fallback = "") => (process.env[key] || fallback).trim();

export const config: DflixProviderConfig = {
  customDomains: {},
  cuevanaDomain: env("DFLIX_CUEVANA_DOMAIN", "cuevana.gs"),
  streamingCommunityDomain: env("DFLIX_STREAMINGCOMMUNITY_DOMAIN", "streamingunity.fun"),
  poseidonDomain: env("DFLIX_POSEIDON_DOMAIN", "www.poseidonhd2.co"),
  moflixDomain: env("DFLIX_MOFLIX_DOMAIN", "moflix-stream.xyz"),
  language: env("DFLIX_PROVIDER_LANGUAGE", "es"),
  currentProvider: env("DFLIX_PROVIDER", ""),
  tmdbApiKey: env("TMDB_API_KEY"),
  providerCache: {},
  serverAutoSubtitlesDisabled: false,
  tmdbCategories: new Set(),
};

/** Devuelve el dominio configurado para un provider o el valor por defecto. */
export function resolveProviderBaseUrl(providerName: string, defaultBaseUrl: string): string {
  return config.customDomains[providerName] || defaultBaseUrl;
}

/** Lee un valor de la caché de un provider. */
export function getProviderCache(providerName: string, key: string): string | undefined {
  return config.providerCache[providerName]?.[key];
}

/** Guarda un valor en la caché de un provider. */
export function setProviderCache(providerName: string, key: string, value: string): void {
  config.providerCache[providerName] ??= {};
  config.providerCache[providerName][key] = value;
}

export function clearProviderCache(providerName: string): void {
  delete config.providerCache[providerName];
}

/** URL del DNS-over-HTTPS; Bun/Node usan el DNS del sistema, se conserva por compatibilidad. */
export function getDohProviderUrl(): string {
  return env("DFLIX_DOH_URL", "https://cloudflare-dns.com/dns-query");
}
