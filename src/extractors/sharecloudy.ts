/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor ShareCloudy
 * ------------------------------
 * Traducción de ShareCloudyExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Descarga la página con Referer del host (interceptor del APK).
 *   2. Busca `file: "…"` en el cuerpo.
 *   3. Devuelve el vídeo con Referer del host.
 *
 * URL principal: https://sharecloudy.com
 */
import { Video } from "../models";
import { httpOk } from "../core/http";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

export class ShareCloudyExtractor extends Extractor {
  readonly name = "ShareCloudy";
  readonly mainUrl = "https://sharecloudy.com";

  async extract(link: string): Promise<Video> {
    const response = await httpOk(link, {
      headers: { "Referer": this.mainUrl },
    });

    const source = matchGroup(response.body, /file:\s*"([^"]+)"/);
    if (!source) throw new Error("ShareCloudy: cannot find video");

    return new Video({
      source,
      headers: { "Referer": this.mainUrl },
    });
  }
}
