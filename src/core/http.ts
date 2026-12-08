/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Cliente HTTP de la capa de providers/extractores
 * -------------------------------------------------------
 * Sustituye a OkHttp + Retrofit + JsoupConverterFactory del APK original.
 *
 * Todo el código Java usaba `OkHttpClient` con cabeceras de navegador,
 * cookies y, en algunos sitios, un DNS alternativo. Aquí se ofrece:
 *
 *   - `httpText(url, opts)`  → cuerpo de la respuesta (string).
 *   - `httpJson<T>(url, opts)` → cuerpo JSON ya parseado.
 *   - `httpDoc(url, opts)`   → documento Cheerio (equivalente a Jsoup).
 *   - `httpBytes(url, opts)` → cuerpo binario (para descargar subtítulos).
 *
 * Incluye:
 *   - User-Agent de Chrome de escritorio por defecto.
 *   - Compartimento de cookies por dominio (OkHttp CookieJar).
 *   - `Referer`, `Origin`, cabeceras extra y formularios POST.
 *   - Reintentos ligeros y tiempo de espera configurable.
 *   - Opción `insecure` (equivale al trust-all del APK).
 */
import * as cheerio from "cheerio";
import type { CheerioAPI } from "cheerio";

export const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

export const MOBILE_USER_AGENT =
  "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/116.0.0.0 Mobile Safari/537.36";

export interface HttpOptions {
  method?: string;
  headers?: Record<string, string | undefined | null>;
  /** Cuerpo ya serializado (string, URLSearchParams, FormData…). */
  body?: BodyInit | null;
  /** Si es un objeto, se envía como application/x-www-form-urlencoded. */
  form?: Record<string, string | number | boolean | undefined | null>;
  /** Si es un objeto, se envía como application/json. */
  json?: unknown;
  /** Cabecera Referer; también se usa para elegir las cookies del dominio. */
  referer?: string;
  timeout?: number;
  retries?: number;
  redirect?: RequestRedirect;
  /** Acepta certificados inválidos (equivale a trustAllCertificates del APK). */
  insecure?: boolean;
  /** Permite desactivar el envío automático de cookies. */
  useCookies?: boolean;
  signal?: AbortSignal;
}

export interface HttpResponse<T = string> {
  ok: boolean;
  status: number;
  url: string;
  headers: Headers;
  body: T;
}

const cookieJar = new Map<string, Map<string, string>>();

function jarKey(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/** Guarda las cookies `set-cookie` de una respuesta en el tarro del dominio. */
function storeCookies(url: string, headers: Headers): void {
  const host = jarKey(url);
  let jar = cookieJar.get(host);
  if (!jar) {
    jar = new Map();
    cookieJar.set(host, jar);
  }
  const raw = typeof (headers as any).getSetCookie === "function"
    ? (headers as any).getSetCookie()
    : headers.get("set-cookie") ? [headers.get("set-cookie")!] : [];
  for (const line of raw) {
    const first = line.split(";")[0];
    const eq = first.indexOf("=");
    if (eq > 0) jar.set(first.slice(0, eq).trim(), first.slice(eq + 1).trim());
  }
}

/** Devuelve las cookies de un dominio listas para la cabecera Cookie. */
export function getCookieHeader(url: string): string {
  const jar = cookieJar.get(jarKey(url));
  if (!jar || jar.size === 0) return "";
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

/** Permite fijar/leer cookies manualmente (útil para tests y sitios con Cloudflare). */
export function setCookie(url: string, name: string, value: string): void {
  const host = jarKey(url);
  let jar = cookieJar.get(host);
  if (!jar) {
    jar = new Map();
    cookieJar.set(host, jar);
  }
  jar.set(name, value);
}

export function clearCookies(url?: string): void {
  if (url) cookieJar.delete(jarKey(url));
  else cookieJar.clear();
}

/** Une una URL relativa con la base (equivalente a HttpUrl.resolve). */
export function absoluteUrl(href: string | null | undefined, base: string): string {
  if (!href) return "";
  const value = href.trim();
  if (/^(https?:|data:|blob:|magnet:|mailto:)/i.test(value)) return value;
  if (value.startsWith("//")) {
    try {
      return new URL(base).protocol + value;
    } catch {
      return "https:" + value;
    }
  }
  try {
    return new URL(value, base).toString();
  } catch {
    return value;
  }
}

function mergeHeaders(opts: HttpOptions, url: string): Record<string, string> {
  const headers: Record<string, string> = {
    "User-Agent": DEFAULT_USER_AGENT,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "Accept-Language": "es-MX,es;q=0.9,en;q=0.8",
    ...(opts.headers || {}),
  } as Record<string, string>;
  if (opts.referer) headers["Referer"] = opts.referer;
  if (opts.useCookies !== false) {
    const cookie = getCookieHeader(url);
    if (cookie && !headers["Cookie"]) headers["Cookie"] = cookie;
  }
  for (const [key, value] of Object.entries(headers)) {
    if (value == null) delete headers[key];
  }
  return headers;
}

async function doRequest(url: string, opts: HttpOptions = {}): Promise<Response> {
  const headers = mergeHeaders(opts, url);
  let body: BodyInit | null | undefined = opts.body ?? null;

  if (opts.form) {
    const form = new URLSearchParams();
    for (const [key, value] of Object.entries(opts.form)) {
      if (value != null) form.set(key, String(value));
    }
    body = form;
    if (!headers["Content-Type"]) headers["Content-Type"] = "application/x-www-form-urlencoded; charset=UTF-8";
  } else if (opts.json !== undefined) {
    body = JSON.stringify(opts.json);
    if (!headers["Content-Type"]) headers["Content-Type"] = "application/json; charset=UTF-8";
  }

  const controller = new AbortController();
  const timeout = opts.timeout ?? 25_000;
  const timer = timeout > 0 ? setTimeout(() => controller.abort(), timeout) : null;
  const onAbort = () => controller.abort();
  opts.signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const init: RequestInit & { tls?: { rejectUnauthorized?: boolean } } = {
      method: opts.method || (body ? "POST" : "GET"),
      headers,
      body,
      redirect: opts.redirect ?? "follow",
      signal: controller.signal,
    };
    if (opts.insecure) init.tls = { rejectUnauthorized: false };
    return await fetch(url, init as RequestInit);
  } finally {
    if (timer) clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onAbort);
  }
}

/**
 * Petición HTTP genérica. Devuelve el texto de la respuesta, la URL final
 * (tras redirecciones), el estado y las cabeceras.
 */
export async function httpText(url: string, opts: HttpOptions = {}): Promise<HttpResponse<string>> {
  const retries = opts.retries ?? 1;
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await doRequest(url, opts);
      storeCookies(res.url || url, res.headers);
      const text = await res.text();
      if (!res.ok && res.status >= 500 && attempt < retries) {
        lastError = new Error(`HTTP ${res.status} en ${url}`);
        continue;
      }
      return { ok: res.ok, status: res.status, url: res.url || url, headers: res.headers, body: text };
    } catch (error) {
      lastError = error;
      if (attempt >= retries) break;
    }
  }
  throw new Error(`No se pudo obtener ${url}: ${(lastError as Error)?.message ?? "error de red"}`);
}

/** Petición HTTP que exige una respuesta correcta (2xx). */
export async function httpOk(url: string, opts: HttpOptions = {}): Promise<HttpResponse<string>> {
  const res = await httpText(url, opts);
  if (!res.ok) throw new Error(`HTTP ${res.status} en ${url}`);
  return res;
}

/** Descarga una URL y devuelve JSON parseado. */
export async function httpJson<T = any>(url: string, opts: HttpOptions = {}): Promise<T> {
  const res = await httpOk(url, opts);
  try {
    return JSON.parse(res.body) as T;
  } catch {
    throw new Error(`Respuesta no JSON en ${url}: ${res.body.slice(0, 160)}`);
  }
}

/** Descarga una URL y la parsea con Cheerio (equivalente a Jsoup). */
export async function httpDoc(url: string, opts: HttpOptions = {}): Promise<CheerioAPI> {
  const res = await httpOk(url, opts);
  return cheerio.load(res.body);
}

/** Descarga una URL y devuelve sus bytes (subtítulos, imágenes, APKs…). */
export async function httpBytes(url: string, opts: HttpOptions = {}): Promise<HttpResponse<Uint8Array>> {
  const res = await doRequest(url, opts);
  storeCookies(res.url || url, res.headers);
  return {
    ok: res.ok,
    status: res.status,
    url: res.url || url,
    headers: res.headers,
    body: new Uint8Array(await res.arrayBuffer()),
  };
}

/** Construye una URL con parámetros de consulta, conservando los existentes. */
export function withQuery(url: string, params: Record<string, string | number | boolean | undefined | null>): string {
  try {
    const parsed = new URL(url);
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null) continue;
      parsed.searchParams.set(key, String(value));
    }
    return parsed.toString();
  } catch {
    return url;
  }
}

/** POST de formulario, atajo muy usado por los providers. */
export async function httpPostForm(
  url: string,
  form: Record<string, string | number | boolean | undefined | null>,
  opts: HttpOptions = {},
): Promise<HttpResponse<string>> {
  return httpText(url, { ...opts, method: "POST", form });
}

/** Descarga y parsea un HTML ya recibido (útil para fragmentos dentro de JSON). */
export function loadHtml(html: string): CheerioAPI {
  return cheerio.load(html);
}

export { cheerio };
