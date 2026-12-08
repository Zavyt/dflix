/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Base para extractores con código JS empaquetado
 * ------------------------------------------------------
 * Traducción de GenericPackedSourceExtractor.java.
 *
 * Muchos hosts (Mp4Upload, Streamlare, DoodStream…) esconden el enlace
 * dentro de `eval(function(p,a,c,k,e,d)…)`. El APK desofuscaba los
 * scripts, buscaba un `file`/`src` con extensión .mp4/.m3u8 y, si no lo
 * encontraba, seguía redirecciones JavaScript (`window.location…`).
 *
 * El método `extract` del Java descompilado quedó como stub, pero las
 * funciones auxiliares (`findSource`, `findRedirectUrl`, `normalize`) sí
 * se conservaron; esta clase reproduce el flujo que esas piezas
 * implican, sin inventar hosts ni endpoints.
 */
import { Video } from "../models";
import { httpOk, absoluteUrl } from "../core/http";
import { JsUnpacker } from "../core/js-unpacker";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const MAX_REDIRECT_HOPS = 5;

const REDIRECT_PATTERNS: RegExp[] = [
  /window\.location(?:\.href)?\.replace\(\s*['"]([^'"]+)['"]\s*\)/is,
  /window\.location(?:\.href)?\s*=\s*['"]([^'"]+)['"]/is,
  /location\.replace\(\s*['"]([^'"]+)['"]\s*\)/is,
  /location\.href\s*=\s*['"]([^'"]+)['"]/is,
  /<meta[^>]+http-equiv=["']refresh["'][^>]+content=["'][^"']*url=([^"'>]+)["']/is,
  /document\.write\([^)]*?href\s*=\s*["']([^"']+)["']/is,
];

const SOURCE_PATTERNS: RegExp[] = [
  /(?:file|src)\s*[:=]\s*["'](https?:\/\/[^"']+\.(?:m3u8|mp4)(?:\?[^"']*)?)["']/i,
  /sources?\s*[:=]\s*\[\s*["'](https?:\/\/[^"']+\.(?:m3u8|mp4)(?:\?[^"']*)?)["']/i,
  /["'](https?:\/\/[^"']+\.(?:m3u8|mp4)(?:\?[^"']*)?)["']/i,
];

/** Normaliza las secuencias escapadas que aparecen en el JS de los players. */
export function normalizePackedText(text: string): string {
  return text.replace(/\\\//g, "/").replace(/\\u0026/g, "&").replace(/&amp;/g, "&");
}

/** Busca la primera URL de vídeo en un texto ya normalizado. */
export function findPackedSource(text: string): string | null {
  const normalized = normalizePackedText(text);
  for (const pattern of SOURCE_PATTERNS) {
    const match = pattern.exec(normalized);
    if (match?.[1]?.startsWith("http")) return match[1];
  }
  return null;
}

/** Busca una redirección JavaScript/HTML en un texto ya normalizado. */
export function findPackedRedirect(text: string): string | null {
  const normalized = normalizePackedText(text);
  for (const pattern of REDIRECT_PATTERNS) {
    const match = pattern.exec(normalized);
    if (match?.[1]?.trim()) return match[1].trim();
  }
  return null;
}

/**
 * Base común. Los extractores concretos solo declaran `name` y `mainUrl`.
 */
export abstract class GenericPackedSourceExtractor extends Extractor {
  /** Algunos hosts necesitan un Referer distinto de la URL principal. */
  protected get refererUrl(): string {
    return this.mainUrl;
  }

  async extract(link: string): Promise<Video> {
    let currentUrl = link;
    let lastHtml = "";

    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
      const response = await httpOk(currentUrl, {
        headers: {
          "User-Agent": USER_AGENT,
          "Referer": this.refererUrl,
        },
      });
      const html = response.body;
      lastHtml = html;

      // 1) Código de los <script>, desempaquetado cuando haga falta.
      const unpacked = extractScripts(html);

      // 2) Buscar una fuente directa.
      for (const script of unpacked) {
        const source = findPackedSource(script);
        if (source) return this.video(source);
      }
      const directSource = findPackedSource(html);
      if (directSource) return this.video(directSource);

      // 3) Seguir una redirección JavaScript, si existe.
      let redirect: string | null = null;
      for (const script of unpacked) {
        redirect = findPackedRedirect(script);
        if (redirect) break;
      }
      redirect ??= findPackedRedirect(html);
      if (!redirect) break;

      currentUrl = absoluteUrl(redirect, response.url || currentUrl);
      if (!/^https?:/i.test(currentUrl)) break;
    }

    throw new Error(`No se encontró la fuente de vídeo en ${link}`);
  }

  protected video(source: string, extraHeaders: Record<string, string> = {}): Video {
    const type = /\.m3u8(?:[?#]|$)/i.test(source) ? "hls" : /\.mp4(?:[?#]|$)/i.test(source) ? "mp4" : null;
    return new Video({
      source,
      type,
      headers: {
        "User-Agent": USER_AGENT,
        "Referer": this.refererUrl,
        ...extraHeaders,
      },
    });
  }
}

/** Devuelve los scripts del HTML, desempaquetados si estaban ofuscados. */
function extractScripts(html: string): string[] {
  const scripts: string[] = [];
  const regex = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  for (const match of html.matchAll(regex)) {
    const body = match[1];
    if (!body.trim()) continue;
    const unpacked = new JsUnpacker(body).unpack();
    scripts.push(unpacked ?? body);
  }
  return scripts;
}
