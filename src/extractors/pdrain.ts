/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor PDrain (pixeldrain)
 * --------------------------------------
 * Traducción de PDrainExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Toma el id que sigue a `/u/` en el enlace y corta en `?`.
 *   2. Construye la URL directa `https://pixeldrain.com/api/file/<id>`.
 *   3. Devuelve un MP4 con las cabeceras del APK.
 *
 * URL principal: https://pixeldrain.com
 */
import { Video } from "../models";
import { substringAfter, substringBefore } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

export class PDrainExtractor extends Extractor {
  readonly name = "PDrain";
  readonly mainUrl = "https://pixeldrain.com";

  async extract(link: string): Promise<Video> {
    try {
      // Equivale a substringAfter(link, "/u/").substringBefore("?").
      const id = substringBefore(substringAfter(link, "/u/"), "?");

      return new Video({
        source: `${this.mainUrl}/api/file/${id}`,
        type: "mp4",
        headers: {
          "User-Agent": USER_AGENT,
          "Referer": link,
          "Origin": this.mainUrl,
          "Connection": "keep-alive",
        },
      });
    } catch (error) {
      throw new Error(`PDrainExtractor failed: ${(error as Error).message}`, { cause: error });
    }
  }
}
