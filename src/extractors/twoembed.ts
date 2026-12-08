/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor 2Embed
 * -------------------------
 * Traducción de TwoEmbedExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Descarga la página.
 *   2. Toma `iframe[data-src]` y calcula su origen.
 *   3. Extrae el valor de `id=` y lo resuelve con UqloadsXyz usando ese
 *      origen como Referer.
 *
 * URL principal: https://www.2embed.cc
 */
import { Video } from "../models";
import { httpDoc } from "../core/http";
import { substringAfter, substringBefore } from "../core/utils";
import { Extractor } from "./base";
import { UqloadsXyz } from "./streamwish";

export class TwoEmbedExtractor extends Extractor {
  readonly name = "2Embed";
  readonly mainUrl = "https://www.2embed.cc";

  async extract(link: string): Promise<Video> {
    const doc = await httpDoc(link);

    const dataSrc = doc("iframe").first().attr("data-src");
    if (!dataSrc) throw new Error("Can't retrieve iframe src");

    let baseUrl = dataSrc;
    try {
      baseUrl = new URL(dataSrc).origin;
    } catch {
      baseUrl = dataSrc;
    }

    const id = substringBefore(substringAfter(dataSrc, "id="), "&");
    const uqloadsUrl = `https://uqloads.xyz/e/${id}`;

    return new UqloadsXyz().extractWithReferer(uqloadsUrl, baseUrl);
  }
}
