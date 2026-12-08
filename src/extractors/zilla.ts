/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Zilla
 * ------------------------
 * Traducción de ZillaExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Toma el último segmento del enlace.
 *   2. Construye `https://player.zilla-networks.com/m3u8/<id>`.
 *   3. Devuelve un HLS con las cabeceras del APK.
 *
 * URL principal: https://player.zilla-networks.com
 */
import { Video } from "../models";
import { substringAfterLast } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64; rv:148.0) Gecko/20100101 Firefox/148.0";

export class ZillaExtractor extends Extractor {
  readonly name = "Zilla";
  readonly mainUrl = "https://player.zilla-networks.com";

  async extract(link: string): Promise<Video> {
    try {
      // Equivale a substringAfterLast(link, "/").
      const id = substringAfterLast(link, "/");

      return new Video({
        source: `${this.mainUrl}/m3u8/${id}`,
        type: "hls",
        headers: {
          "User-Agent": USER_AGENT,
          "Accept": "*/*",
          "Accept-Language": "es-MX,es-ES;q=0.9,es;q=0.8,en-US;q=0.7,en;q=0.6",
          "Referer": link,
          "Origin": this.mainUrl,
          "Connection": "keep-alive",
          "Sec-Fetch-Dest": "empty",
          "Sec-Fetch-Mode": "cors",
          "Sec-Fetch-Site": "same-origin",
        },
      });
    } catch (error) {
      throw new Error(`ZillaExtractor failed: ${(error as Error).message}`, { cause: error });
    }
  }
}
