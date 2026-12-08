/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Utilidades comunes de traducción
 * ----------------------------------------
 * Funciones que el código Java resolvía con Kotlin (StringsKt, Regex,
 * CollectionsKt), Android (Base64, Html) o librerías de terceros.
 */

/** Decodifica entidades HTML básicas y numéricas. */
export function decodeEntities(value: string): string {
  const named: Record<string, string> = {
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
    aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú",
    Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú",
    ntilde: "ñ", Ntilde: "Ñ", uuml: "ü", Uuml: "Ü", iquest: "¿", iexcl: "¡",
    laquo: "«", raquo: "»", hellip: "…", mdash: "—", ndash: "–",
  };
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&([a-z]+);/gi, (all, name) => named[name] ?? all);
}

/** Limpia etiquetas HTML y espacios repetidos. */
export function stripTags(value: string | null | undefined): string {
  if (!value) return "";
  return decodeEntities(value.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

/** Normaliza texto para comparaciones (sin acentos, minúsculas). */
export function normalizeText(value: string | null | undefined): string {
  return (value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Convierte un texto a slug (títulos, ids de proveedor). */
export function slugify(value: string): string {
  return normalizeText(value).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/** Primer grupo de una expresión regular o null. */
export function matchGroup(value: string, regex: RegExp, group = 1): string | null {
  const match = regex.exec(value);
  return match ? match[group] ?? null : null;
}

/** Devuelve todos los grupos 1 de una expresión regular. */
export function matchAllGroups(value: string, regex: RegExp): string[] {
  const result: string[] = [];
  for (const match of value.matchAll(regex)) {
    if (match[1] !== undefined) result.push(match[1]);
  }
  return result;
}

/** Equivalente a StringsKt.substringAfter/Last: devuelve la parte posterior o el original. */
export function substringAfter(value: string, delimiter: string): string {
  const index = value.indexOf(delimiter);
  return index === -1 ? value : value.slice(index + delimiter.length);
}

export function substringBefore(value: string, delimiter: string): string {
  const index = value.indexOf(delimiter);
  return index === -1 ? value : value.slice(0, index);
}

export function substringAfterLast(value: string, delimiter: string): string {
  const index = value.lastIndexOf(delimiter);
  return index === -1 ? value : value.slice(index + delimiter.length);
}

export function substringBeforeLast(value: string, delimiter: string): string {
  const index = value.lastIndexOf(delimiter);
  return index === -1 ? value : value.slice(0, index);
}

/** Ejecuta una función asíncrona con reintentos (equivalente a ExtensionsKt.retry). */
export async function retry<T>(
  attempts: number,
  task: (attempt: number) => Promise<T>,
  options: { delayMs?: number; shouldRetry?: (error: unknown, attempt: number) => boolean } = {},
): Promise<T> {
  const total = Math.max(1, Math.trunc(attempts) || 1);
  let lastError: unknown = null;
  for (let attempt = 0; attempt < total; attempt++) {
    try {
      return await task(attempt);
    } catch (error) {
      lastError = error;
      if (attempt + 1 >= total) break;
      if (options.shouldRetry && !options.shouldRetry(error, attempt)) break;
      if (options.delayMs) await sleep(options.delayMs);
    }
  }
  throw lastError;
}

/** Equivalente a ExtensionsKt.filterNotNullValues: descarta valores null/undefined. */
export function filterNotNullValues<K, V>(
  values: Map<K, V | null | undefined> | Record<string, V | null | undefined>,
): Map<K, V> {
  const result = new Map<K, V>();
  const entries = values instanceof Map ? values.entries() : Object.entries(values);
  for (const [key, value] of entries) {
    if (value !== null && value !== undefined) result.set(key as K, value as V);
  }
  return result;
}

/** Convierte "1.234" o "1,234" en número; devuelve null si no hay dígitos. */
export function parseNumber(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = value.replace(/\s/g, "").match(/-?\d+(?:[.,]\d+)?/);
  if (!match) return null;
  const number = Number.parseFloat(match[0].replace(",", "."));
  return Number.isFinite(number) ? number : null;
}

/** Convierte "1 h 42 min" / "102 min" / "1:42" a minutos. */
export function parseRuntime(value: string | null | undefined): number | null {
  if (!value) return null;
  const hours = /(\d+)\s*(?:h|hr|hora)/i.exec(value);
  const minutes = /(\d+)\s*(?:m|min|minuto)/i.exec(value);
  if (hours || minutes) return (hours ? Number(hours[1]) * 60 : 0) + (minutes ? Number(minutes[1]) : 0);
  const clock = /^(\d{1,2}):(\d{2})/.exec(value.trim());
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  return parseNumber(value);
}

/** Normaliza una fecha a ISO yyyy-MM-dd (o null). */
export function parseDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.exec(trimmed);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
  return null;
}

/** Decodifica base64 (texto) sin depender de `atob` en Node. */
export function base64Decode(value: string): string {
  return Buffer.from(value, "base64").toString("utf8");
}

export function base64Encode(value: string): string {
  return Buffer.from(value, "utf8").toString("base64");
}

/** Decodifica base64 URL-safe (JWT, parámetros de algunos reproductores). */
export function base64UrlDecode(value: string): string {
  return Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
}

/** Sustituye `{key}` en una plantilla por los valores del objeto. */
export function template(value: string, vars: Record<string, string | number>): string {
  return value.replace(/\{(\w+)\}/g, (all, key) => (key in vars ? String(vars[key]) : all));
}

/** Elimina duplicados conservando el orden. */
export function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

/** Agrupa una lista por una clave. */
export function groupBy<T>(values: T[], key: (value: T) => string): Record<string, T[]> {
  const result: Record<string, T[]> = {};
  for (const value of values) (result[key(value)] ??= []).push(value);
  return result;
}

/** Convierte la primera letra en mayúscula. */
export function capitalize(value: string): string {
  return value ? value[0].toUpperCase() + value.slice(1) : value;
}

/** Espera asíncrona (para reintentos de players que tardan en publicar el enlace). */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Ejecuta promesas con un límite de concurrencia (equivale a los async del APK). */
export async function mapLimit<T, R>(values: T[], limit: number, fn: (value: T, index: number) => Promise<R>): Promise<R[]> {
  const result = new Array<R>(values.length);
  let next = 0;
  async function worker() {
    while (true) {
      const index = next++;
      if (index >= values.length) return;
      result[index] = await fn(values[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, values.length) }, worker));
  return result;
}

/** Extrae el host de una URL (sin www.). */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}
