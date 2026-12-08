/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Moviesapi
 * ----------------------------
 * Traducción de MoviesapiExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Descarga el enlace con Referer `https://pressplay.top/`.
 *   2. Toma el primer `iframe[src]`.
 *   3. Lo resuelve con VidoraExtractor.
 *
 * URL principal: https://moviesapi.club/
 */
import { Video } from "../models";
import { httpDoc } from "../core/http";
import { Extractor } from "./base";
import { VidoraExtractor } from "./vidora";

export class MoviesapiExtractor extends Extractor {
  readonly name = "Moviesapi";
  readonly mainUrl = "https://moviesapi.club/";

  async extract(link: string): Promise<Video> {
    const doc = await httpDoc(link, {
      headers: { "referer": "https://pressplay.top/" },
    });

    const iframe = doc("iframe").first().attr("src");
    if (!iframe) throw new Error("Can't retrieve iframe");

    return new VidoraExtractor().extract(iframe);
  }
}
