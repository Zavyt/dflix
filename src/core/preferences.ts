/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Preferencias equivalentes a UserPreferences
 * ---------------------------------------------------
 * Traducción de las partes de UserPreferences.java (v1.7.252) que usan
 * providers y extractores. En el servidor no hay SharedPreferences: los
 * valores viven en `config` y en memoria.
 */
import { config, clearProviderCache as clearCache, getProviderCache as readCache, setProviderCache as writeCache } from "./config";
import { getDnsUrl, setDnsUrl } from "./dns";

export function getProviderLanguage(): string {
  return config.language;
}

export function setProviderLanguage(language: string): void {
  config.language = language.trim();
}

export function getServerAutoSubtitlesDisabled(): boolean {
  return config.serverAutoSubtitlesDisabled;
}

export function setServerAutoSubtitlesDisabled(disabled: boolean): void {
  config.serverAutoSubtitlesDisabled = Boolean(disabled);
}

export function getCurrentProviderName(): string {
  return config.currentProvider;
}

export function setCurrentProviderName(name: string): void {
  config.currentProvider = name.trim();
}

export function getTmdbApiKey(): string {
  return config.tmdbApiKey;
}

export function setTmdbApiKey(key: string): void {
  config.tmdbApiKey = key.trim();
}

export function getProviderCache(providerName: string, key: string): string | undefined {
  return readCache(providerName, key);
}

export function setProviderCache(providerName: string, key: string, value: string): void {
  writeCache(providerName, key, value);
}

export function clearProviderCache(providerName: string): void {
  clearCache(providerName);
}

export function getDohProviderUrl(): string {
  return getDnsUrl();
}

export function setDohProviderUrl(url: string): void {
  setDnsUrl(url);
}
