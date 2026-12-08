/**
 * Autor: Antonio Mirabal · Creado: 2026-12-01
 * Dflix · Proxy de streaming (HLS y MP4 con cabeceras)
 * ----------------------------------------------------
 * Algunos CDNs de los providers devuelven el vídeo con
 * `Access-Control-Allow-Origin` limitado a su propio dominio (Pluto TV,
 * por ejemplo) o exigen `Referer`/`Cookie` para servir los segmentos.
 * El navegador no puede poner esas cabeceras en un <video>, así que el
 * servidor actúa de intermediario:
 *
 *   GET /api/proxy/hls?t=<token firmado>
 *
 * El token lo crea SOLO el servidor al resolver un vídeo (`api.getVideo`)
 * y lleva la URL real, la sesión de cabeceras y una caducidad. No es un
 * proxy abierto: sin un token válido no se descarga nada.
 *
 * - Las playlists `.m3u8` se reescriben para que cada variante,
 *   segmento, clave AES y mapa de inicialización pase también por el
 *   proxy (con el mismo token de sesión).
 * - Los segmentos se transmiten en streaming, respetando `Range`.
 * - Se bloquean IPs privadas/loopback/link-local y metadatos para evitar
 *   SSRF; cada redirección se valida otra vez.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { DEFAULT_USER_AGENT } from "./core/http";
import type { Video } from "./models";

const SECRET = process.env.DFLIX_PROXY_SECRET || randomBytes(32).toString("base64url");
const TOKEN_TTL = Math.max(60, Number(process.env.DFLIX_PROXY_TTL || 43_200));
const MAX_SESSIONS = 2_000;
const MAX_TOKEN_LENGTH = 8_192;
const MAX_REDIRECTS = 6;
const DNS_TTL = 60_000;

interface ProxySession {
  headers: Record<string, string>;
  expires: number;
}

interface ProxyToken {
  /** URL real del recurso. */
  u: string;
  /** Id de la sesión con las cabeceras que exige el CDN. */
  s: string;
  /** Caducidad en segundos desde epoch. */
  e: number;
}

const sessions = new Map<string, ProxySession>();
const dnsCache = new Map<string, { addresses: string[]; at: number }>();

const BLOCKED_REQUEST_HEADERS = new Set([
  "host", "connection", "content-length", "transfer-encoding",
  "accept-encoding", "keep-alive", "upgrade", "te", "trailer",
  "proxy-authorization", "proxy-connection",
]);

/** Cabeceras CORS comunes a todas las respuestas del proxy. */
function corsHeaders(): Record<string, string> {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, HEAD, OPTIONS",
    "access-control-allow-headers": "*",
    "access-control-expose-headers": "content-length, content-range, accept-ranges",
  };
}

/** Error JSON con CORS para que el reproductor pueda leer el mensaje. */
function proxyError(status: number, message: string): Response {
  return new Response(JSON.stringify({ ok: false, error: message }), {
    status,
    headers: { ...corsHeaders(), "content-type": "application/json; charset=utf-8" },
  });
}

/** Codifica una firma HMAC-SHA256 en base64url. */
function sign(payload: string): string {
  return createHmac("sha256", SECRET).update(payload).digest("base64url");
}

/** Crea una sesión de cabeceras y devuelve su id. */
function createSession(headers: Record<string, string> | null | undefined): string {
  const now = Math.floor(Date.now() / 1000);
  const expires = now + TOKEN_TTL;
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers || {})) {
    const name = String(key).toLowerCase().trim();
    if (!name || BLOCKED_REQUEST_HEADERS.has(name)) continue;
    if (typeof value !== "string") continue;
    const text = value.trim();
    if (!text) continue;
    clean[name] = text;
    if (Object.keys(clean).length >= 24) break;
  }
  const id = randomBytes(18).toString("base64url");
  sessions.set(id, { headers: clean, expires });
  pruneSessions(now);
  return id;
}

/** Elimina sesiones caducadas y limita el mapa para que no crezca sin control. */
function pruneSessions(now = Math.floor(Date.now() / 1000)): void {
  for (const [id, session] of sessions) {
    if (session.expires <= now) sessions.delete(id);
  }
  while (sessions.size > MAX_SESSIONS) {
    const oldest = sessions.keys().next().value;
    if (oldest) sessions.delete(oldest);
    else break;
  }
}

/** Construye un token firmado para una URL y una sesión existente. */
function tokenFor(url: string, sessionId: string, expires: number): string {
  const payload = Buffer.from(
    JSON.stringify({ u: url, s: sessionId, e: expires } as ProxyToken),
    "utf8",
  ).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

/** Verifica la firma y la caducidad de un token. */
function verifyToken(token: string | null): ProxyToken | null {
  if (!token || token.length > MAX_TOKEN_LENGTH) return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0 || dot >= token.length - 1) return null;
  const payload = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  const expected = sign(payload);
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as ProxyToken;
    if (!data || typeof data.u !== "string" || !data.u) return null;
    if (typeof data.s !== "string" || !data.s) return null;
    if (typeof data.e !== "number" || !Number.isFinite(data.e)) return null;
    if (data.e <= Math.floor(Date.now() / 1000)) return null;
    if (data.u.length > 4_096) return null;
    return data;
  } catch {
    return null;
  }
}

/** Crea la URL pública del proxy para una fuente y sus cabeceras. */
export function proxyUrlFor(
  source: string,
  headers?: Record<string, string | null | undefined> | null,
): string | null {
  if (!/^https?:\/\//i.test(source)) return null;
  try {
    const parsed = new URL(source);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    const sessionId = createSession(
      headers
        ? Object.fromEntries(
            Object.entries(headers).filter(([, value]) => typeof value === "string"),
          ) as Record<string, string>
        : null,
    );
    const expires = Math.floor(Date.now() / 1000) + TOKEN_TTL;
    return "/api/proxy/hls?t=" + encodeURIComponent(tokenFor(source, sessionId, expires));
  } catch {
    return null;
  }
}

/**
 * Devuelve la URL del proxy para un vídeo resuelto, o `null` cuando no
 * hace falta (por ejemplo un MP4 sin cabeceras especiales).
 */
export function proxyVideoUrl(video: Video): string | null {
  const source = video.getSource();
  if (!/^https?:\/\//i.test(source)) return null;
  const type = String(video.getType() || "").toLowerCase();
  if (type === "iframe" || type === "torrent") return null;
  const headers = video.getHeaders();
  const hasHeaders = !!headers && Object.keys(headers).length > 0;
  const isHls = type === "hls" || /\.m3u8(?:$|\?)/i.test(source);
  if (!isHls && !hasHeaders) return null;
  return proxyUrlFor(source, headers);
}

/** Comprueba si una IPv4 es privada, loopback, link-local o reservada. */
function isPrivateV4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

/** Comprueba si una IP (v4 o v6) no es pública. */
function isPrivateIp(ip: string): boolean {
  const clean = ip.toLowerCase().replace(/^\[|\]$/g, "");
  const version = isIP(clean);
  if (version === 4) return isPrivateV4(clean);
  if (version === 6) {
    if (clean === "::" || clean === "::1") return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(clean);
    if (mapped) return isPrivateV4(mapped[1]);
    return (
      clean.startsWith("fc") ||
      clean.startsWith("fd") ||
      /^fe[89ab]/.test(clean) ||
      clean.startsWith("ff")
    );
  }
  return true;
}

/** Resuelve un host (con caché corta) y comprueba que todas sus IPs sean públicas. */
export async function assertPublicUrl(value: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("URL de streaming inválida");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Solo se permiten URLs HTTP/HTTPS");
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) throw new Error("URL sin host");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".home")
  ) {
    throw new Error("Host no permitido");
  }

  if (isIP(host)) {
    if (isPrivateIp(host)) throw new Error("IP no permitida");
    return url;
  }

  const cached = dnsCache.get(host);
  let addresses: string[];
  if (cached && Date.now() - cached.at < DNS_TTL) {
    addresses = cached.addresses;
  } else {
    const found = await lookup(host, { all: true, verbatim: true });
    addresses = found.map((entry) => entry.address);
    dnsCache.set(host, { addresses, at: Date.now() });
    if (dnsCache.size > 500) {
      const oldest = dnsCache.keys().next().value;
      if (oldest) dnsCache.delete(oldest);
    }
  }
  if (!addresses.length || addresses.some(isPrivateIp)) {
    throw new Error("El host resuelve a una red no permitida");
  }
  return url;
}

/** Copia las cabeceras de la sesión y añade las de la petición del navegador. */
function upstreamHeadersFor(session: ProxySession, request: Request): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(session.headers)) {
    if (!BLOCKED_REQUEST_HEADERS.has(key)) headers.set(key, value);
  }
  if (!headers.has("user-agent")) headers.set("user-agent", DEFAULT_USER_AGENT);
  if (!headers.has("accept")) headers.set("accept", "*/*");
  const range = request.headers.get("range");
  if (range) headers.set("range", range);
  const ifRange = request.headers.get("if-range");
  if (ifRange) headers.set("if-range", ifRange);
  return headers;
}

/** Sigue redirecciones a mano validando cada destino (protección SSRF). */
async function fetchUpstream(
  start: URL,
  headers: Headers,
  method: string,
): Promise<{ response: Response; finalUrl: URL }> {
  let current = start;
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    await assertPublicUrl(current.toString());
    const response = await fetch(current, {
      method: method === "HEAD" ? "HEAD" : "GET",
      headers,
      redirect: "manual",
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location) return { response, finalUrl: current };
      current = new URL(location, current);
      continue;
    }
    return { response, finalUrl: current };
  }
  throw new Error("Demasiadas redirecciones");
}

/** Crea la URL del proxy para un recurso hijo de una playlist. */
function childProxyUrl(
  uri: string,
  base: URL,
  sessionId: string,
  expires: number,
): string {
  try {
    const target = new URL(uri, base);
    if (target.protocol !== "http:" && target.protocol !== "https:") return uri;
    return "/api/proxy/hls?t=" + encodeURIComponent(tokenFor(target.toString(), sessionId, expires));
  } catch {
    return uri;
  }
}

/** Reescribe todas las URLs de una playlist HLS para que pasen por el proxy. */
function rewritePlaylist(
  text: string,
  base: URL,
  sessionId: string,
  expires: number,
): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  return text
    .split(/\r?\n/)
    .map((line) => {
      if (!line.trim()) return line;
      if (line.trimStart().startsWith("#")) {
        return line.replace(/URI="([^"]*)"/gi, (_match, uri: string) => {
          return 'URI="' + childProxyUrl(uri, base, sessionId, expires) + '"';
        });
      }
      return childProxyUrl(line.trim(), base, sessionId, expires);
    })
    .join(eol);
}

/** Detecta si la respuesta es una playlist HLS. */
function isPlaylistResponse(response: Response, url: URL): boolean {
  const contentType = (response.headers.get("content-type") || "").toLowerCase();
  return (
    /mpegurl|m3u8/.test(contentType) ||
    /\.m3u8?$/i.test(url.pathname) ||
    /\.m3u8(?:$|\?)/i.test(url.toString())
  );
}

/** Devuelve la playlist reescrita o el texto tal cual si no era una playlist. */
async function playlistResponse(
  response: Response,
  url: URL,
  sessionId: string,
  expires: number,
  method: string,
): Promise<Response> {
  const text = await response.text();
  const headers = new Headers(corsHeaders());
  headers.set("content-type", "application/vnd.apple.mpegurl; charset=utf-8");
  headers.set("cache-control", "no-store");
  if (!text.trimStart().startsWith("#EXTM3U")) {
    // Algunos CDN devuelven una página de error con extensión .m3u8.
    headers.set("content-type", response.headers.get("content-type") || "text/plain; charset=utf-8");
    if (method === "HEAD") return new Response(null, { status: response.status, headers });
    return new Response(text, { status: response.status, headers });
  }
  const body = rewritePlaylist(text, url, sessionId, expires);
  headers.set("content-length", String(Buffer.byteLength(body)));
  if (method === "HEAD") return new Response(null, { status: 200, headers });
  return new Response(body, { status: 200, headers });
}

/** Transmite un segmento/binario respetando Range y sin cargarlo en memoria. */
function streamResponse(response: Response, method: string): Response {
  const headers = new Headers(corsHeaders());
  const contentType = response.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);
  const contentRange = response.headers.get("content-range");
  if (contentRange) headers.set("content-range", contentRange);
  const acceptRanges = response.headers.get("accept-ranges");
  if (acceptRanges) headers.set("accept-ranges", acceptRanges);
  const contentLength = response.headers.get("content-length");
  if (contentLength && !response.headers.get("content-encoding")) {
    headers.set("content-length", contentLength);
  }
  const cacheControl = response.headers.get("cache-control");
  headers.set("cache-control", cacheControl || "public, max-age=30");
  if (method === "HEAD") return new Response(null, { status: response.status, headers });
  return new Response(response.body, { status: response.status, headers });
}

/**
 * Maneja una petición `/api/proxy/hls?t=…`.
 * Valida el token, descarga el recurso y reescribe la playlist si hace falta.
 */
export async function handleProxy(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return proxyError(405, "Método no permitido");
  }

  const token = new URL(request.url).searchParams.get("t");
  const data = verifyToken(token);
  if (!data) return proxyError(403, "Enlace de streaming inválido o caducado.");

  const now = Math.floor(Date.now() / 1000);
  const session = sessions.get(data.s);
  if (!session || session.expires <= now || data.e <= now) {
    if (session) sessions.delete(data.s);
    return proxyError(403, "La sesión de streaming caducó. Vuelve a abrir el título.");
  }

  let upstream: { response: Response; finalUrl: URL };
  try {
    const target = await assertPublicUrl(data.u);
    upstream = await fetchUpstream(target, upstreamHeadersFor(session, request), request.method);
  } catch (error) {
    return proxyError(502, "No se pudo conectar con el servidor de vídeo: " + (error as Error).message);
  }

  try {
    if (isPlaylistResponse(upstream.response, upstream.finalUrl)) {
      return await playlistResponse(
        upstream.response,
        upstream.finalUrl,
        data.s,
        data.e,
        request.method,
      );
    }
    return streamResponse(upstream.response, request.method);
  } catch (error) {
    return proxyError(502, "Error al leer el flujo de vídeo: " + (error as Error).message);
  }
}
