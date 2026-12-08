/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Ridoo
 * ------------------------
 * Traducción de RidooExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Descarga la página con cabeceras de navegador y Referer de
 *      ridomovies.tv (interceptor del APK).
 *   2. Busca `file: "…m3u8…"` en el HTML.
 *   3. Devuelve el HLS con Referer/Origin de ridoo.net.
 *
 * URL principal: https://ridoo.net
 */
import { Video } from "../models";
import { absoluteUrl, httpDoc } from "../core/http";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0";

export class RidooExtractor extends Extractor {
  readonly name = "Ridoo";
  readonly mainUrl = "https://ridoo.net";

  async extract(link: string): Promise<Video> {
    const doc = await httpDoc(absoluteUrl(link, this.mainUrl), {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
          "(KHTML, like Gecko) Chrome/115.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "Referer": "https://ridomovies.tv/",
      },
    });

    const source = matchGroup(doc.html(), /file\s*:\s*"([^"]+\.m3u8[^"]*)"/);
    if (!source) throw new Error("Ridoo: can't extract m3u8 URL from embed page");

    return new Video({
      source,
      headers: {
        "Referer": "https://ridoo.net/",
        "User-Agent": USER_AGENT,
        "Accept": "*/*",
        "Accept-Language": "de,en-US;q=0.7,en;q=0.3",
        "Origin": "https://ridoo.net",
      },
    });
  }
}
