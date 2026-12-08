/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Videoapp
 * ---------------------------
 * Traducción de VideoappExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Descarga la página con User-Agent de Chrome 147 y Accept-Language.
 *   2. Toma el iframe `#frame[src]`.
 *   3. Resuelve ese iframe con el registro de extractores del APK.
 *
 * URL principal: https://videoapp.zip
 */
import { Video } from "../models";
import { httpDoc } from "../core/http";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36";

export class VideoappExtractor extends Extractor {
  readonly name = "Videoapp";
  readonly mainUrl = "https://videoapp.zip";

  async extract(link: string): Promise<Video> {
    const doc = await httpDoc(link, {
      headers: {
        "User-Agent": USER_AGENT,
        "Accept-Language": "en-US,en;q=0.9",
      },
    });

    const frame = doc("#frame").first().attr("src");
    if (!frame) throw new Error("No iframe found on Videoapp");

    // Equivale a Extractor.Companion.extract(frame): se usa el registro
    // compartido de forma diferida para evitar el ciclo de imports.
    const { extractors } = await import("./index");
    return extractors.extract(frame);
  }
}
