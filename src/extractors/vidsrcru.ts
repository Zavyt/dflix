/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Vidsrc.Ru
 * ----------------------------
 * Traducción de VidsrcRuExtractor.java (v1.7.252).
 *
 * El APK resuelve este host con un WebView que intercepta peticiones y
 * espera una URL que contenga `/file2/` y termine en `.m3u8`. En Bun no
 * hay WebView, así que se descarga la página y se busca la misma URL en
 * el HTML/JS; si no aparece, se lanza un error explícito en lugar de
 * inventar una fuente.
 *
 * URL principal: https://vidsrc.ru
 */
import { Video } from "../models";
import { httpOk } from "../core/http";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

export class VidsrcRuExtractor extends Extractor {
  readonly name = "Vidsrc.Ru";
  readonly mainUrl = "https://vidsrc.ru";

  async extract(link: string): Promise<Video> {
    const response = await httpOk(link);
    const source = matchGroup(response.body, /https?:\/\/[^"'\\\s]+\/file2\/[^"'\\\s]+\.m3u8[^"'\\\s]*/);

    if (!source) {
      throw new Error(
        "VidsrcRu requires a WebView to capture /file2/*.m3u8; no source was present in the HTML",
      );
    }

    return new Video({ source, type: "hls" });
  }
}
