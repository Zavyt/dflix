/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor JKPlayer
 * ---------------------------
 * Traducción de JKPlayerExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Pide la página con User-Agent móvil de NetworkClient y Referer de
 *      jkanime.net.
 *   2. Intenta `url: atob('…')` y decodifica base64 si empieza por http.
 *   3. Si falla, busca `url: "…m3u8…"` o `loadSource("…m3u8…")`.
 *   4. Reemplaza `\/` por `/` y devuelve HLS con Origin/Referer de JKAnime.
 *
 * URL principal: https://jkanime.net/jkplayer/
 */
import { Video } from "../models";
import { httpOk } from "../core/http";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/116.0.0.0 Mobile Safari/537.36";

const ATOB_URL_REGEX = /url\s*:\s*atob\(\s*['"]([^'"]+)['"]\s*\)/i;
const RAW_HLS_REGEX =
  /(?:url\s*:\s*|loadSource\(\s*)['"](https?:\/\/[^'"]+\.m3u8[^'"]*)['"]/i;

export class JKPlayerExtractor extends Extractor {
  readonly name = "JKPlayer";
  readonly mainUrl = "https://jkanime.net/jkplayer/";

  async extract(link: string): Promise<Video> {
    const response = await httpOk(link, {
      headers: {
        "User-Agent": USER_AGENT,
        "Referer": "https://jkanime.net/",
      },
    });
    const html = response.body;

    let source: string | null = null;
    const encoded = matchGroup(html, ATOB_URL_REGEX);
    if (encoded) source = this.decodeBase64Url(encoded);
    source ??= matchGroup(html, RAW_HLS_REGEX);

    if (!source) throw new Error("JKPlayer HLS source was not found");

    return new Video({
      source: source.replaceAll("\\/", "/"),
      type: "hls",
      headers: {
        "Origin": "https://jkanime.net",
        "Referer": "https://jkanime.net/",
        "User-Agent": USER_AGENT,
      },
    });
  }

  private decodeBase64Url(value: string): string | null {
    try {
      const decoded = Buffer.from(value, "base64").toString("utf8").trim();
      return decoded.startsWith("http") ? decoded : null;
    } catch {
      return null;
    }
  }
}
