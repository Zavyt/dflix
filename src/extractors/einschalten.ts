/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Einschalten
 * ------------------------------
 * Traducción de EinschaltenExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Pide la URL `…/watch` con User-Agent de Chrome 120 y
 *      Content-Type application/json.
 *   2. Lee `streamUrl` del JSON; si está vacío lanza "No stream found".
 *   3. Pasa esa URL al extractor DoodStream del APK.
 *
 * URL principal: https://einschalten.in
 */
import { Video } from "../models";
import { httpOk } from "../core/http";
import { Extractor } from "./base";
import { DoodLaExtractor } from "./doodla";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

export class EinschaltenExtractor extends Extractor {
  readonly name = "Einschalten";
  readonly mainUrl = "https://einschalten.in";

  async extract(link: string): Promise<Video> {
    if (!link) throw new Error("Invalid link");

    const response = await httpOk(link, {
      headers: {
        "User-Agent": USER_AGENT,
        "Content-Type": "application/json",
      },
    });

    let streamUrl = "";
    try {
      const data = JSON.parse(response.body) as { streamUrl?: string };
      streamUrl = String(data.streamUrl ?? "").trim();
    } catch (error) {
      throw new Error(`Failed to parse watch response: ${(error as Error).message}`, { cause: error });
    }

    if (!streamUrl) throw new Error("No stream found");

    return new DoodLaExtractor().extract(streamUrl);
  }
}
