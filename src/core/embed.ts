/**
 * Autor: Antonio Mirabal · Creado: 2026-12-03
 * Dflix · Captura genérica de un embed
 * ------------------------------------
 * Cuando un provider entrega un iframe (o su extractor falla), este
 * helper abre el embed en el navegador oculto, pulsa su reproductor y
 * captura la URL real del HLS/MP4. El usuario nunca ve el iframe: el
 * player de Video.js recibe el enlace final a través del proxy.
 *
 * No inventa URLs: si el embed no carga o exige un captcha humano, lanza
 * un error y la API prueba con el siguiente servidor.
 */
import { Video } from "../models";
import { BROWSER_USER_AGENT, resolveMediaFromEmbed } from "./browser";
import { isBlockedRequest } from "./adblock";

export interface EmbedCaptureOptions {
  /** Página que abrió el iframe (para Referer). */
  referer?: string;
  /** Tiempo máximo de captura; por defecto usa DFLIX_EMBED_TIMEOUT. */
  timeout?: number;
}

const DEFAULT_CAPTURE_TIMEOUT = Math.max(
  5_000,
  Number(process.env.DFLIX_EMBED_TIMEOUT || process.env.DFLIX_PLAYER_TIMEOUT || 25_000),
);

/** true para enlaces que ya son un HLS/MP4 directo y no un embed. */
export function isDirectMediaUrl(url: string): boolean {
  return /\.(?:m3u8|mp4)(?:[?#]|$)/i.test(url);
}

/** Comprueba si una URL parece publicidad (mismo patrón que el bloqueador). */
function isAdUrl(url: string): boolean {
  return isBlockedRequest(url, "xhr");
}

/** Descarga una playlist corta con el UA/referer del navegador. */
async function fetchPlaylistText(
  url: string,
  referer: string | undefined,
  timeout = 8_000,
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  timer.unref?.();
  try {
    const headers: Record<string, string> = {
      "User-Agent": BROWSER_USER_AGENT,
      "Accept": "*/*",
    };
    if (referer) headers["Referer"] = referer;
    const response = await fetch(url, {
      headers,
      redirect: "follow",
      signal: controller.signal,
    });
    if (!response.ok) return null;
    return await response.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Valida que el HLS capturado no sea solamente un pre-roll publicitario.
 * Inspecciona la playlist y, si es una lista maestra, una variante. En
 * Streamwish, por ejemplo, el primer HLS era una tanda de anuncios de
 * TikTok; así se descarta y se sigue esperando el vídeo real.
 */
async function isContentPlaylist(
  url: string,
  referer: string | undefined,
  depth = 0,
): Promise<boolean> {
  if (depth > 2) return false;
  const text = await fetchPlaylistText(url, referer);
  if (!text || !text.trimStart().startsWith("#EXTM3U")) return false;

  const lines = text.split(/\r?\n/).map((line) => line.trim());
  const isMaster = lines.some((line) => line.startsWith("#EXT-X-STREAM-INF"));
  const urls: string[] = [];
  for (const line of lines) {
    if (!line || line.startsWith("#")) continue;
    try {
      urls.push(new URL(line, url).toString());
    } catch {
      // URL inválida: se ignora.
    }
  }
  if (!urls.length) return false;

  if (isMaster) {
    const variants = urls.slice(0, 4);
    for (const variant of variants) {
      if (await isContentPlaylist(variant, referer, depth + 1)) return true;
    }
    return false;
  }

  // Lista de segmentos: se rechaza si todos son de hosts/rutas de anuncios.
  return urls.some((segment) => !isAdUrl(segment));
}

/** true si el candidato parece contenido real y no un pre-roll. */
async function isPlayableCandidate(url: string, referer: string | undefined): Promise<boolean> {
  if (isAdUrl(url)) return false;
  if (/\.m3u8(?:[?#]|$)/i.test(url)) return isContentPlaylist(url, referer);
  // MP4: sin playlist que inspeccionar; se acepta si la URL no es de anuncio.
  return true;
}

/** Abre un embed y devuelve el vídeo directo que reproduce. */
export async function captureEmbedVideo(
  embedUrl: string,
  options: EmbedCaptureOptions = {},
): Promise<Video> {
  if (!/^https?:\/\//i.test(embedUrl)) {
    throw new Error(`Embed inválido: ${embedUrl}`);
  }

  const media = await resolveMediaFromEmbed(embedUrl, {
    referer: options.referer,
    timeout: options.timeout ?? DEFAULT_CAPTURE_TIMEOUT,
    acceptMedia: (candidate) =>
      isPlayableCandidate(candidate.url, candidate.referer || options.referer),
  });
  const source = media.url;
  if (!source) throw new Error("El embed no entregó una URL de vídeo");

  const type = /\.m3u8(?:[?#]|$)/i.test(source)
    ? "hls"
    : /\.mp4(?:[?#]|$)/i.test(source)
      ? "mp4"
      : null;

  const headers: Record<string, string> = { "User-Agent": BROWSER_USER_AGENT };
  const referer = media.referer || options.referer || "";
  if (referer) headers["Referer"] = referer;

  return new Video({ source, type, headers });
}
