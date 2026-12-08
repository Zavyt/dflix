/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Goodstream
 * -----------------------------
 * Traducción de GoodstreamExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Descarga la página con User-Agent de Chrome 120 y Accept-Language.
 *   2. Recorre `script[type*=javascript]` buscando jwplayer/sources/file.
 *   3. Extrae `file: "…"` y lo devuelve con Referer del host.
 *
 * URL principal: https://goodstream.one
 */
import { Video } from "../models";
import { httpDoc } from "../core/http";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

export class GoodstreamExtractor extends Extractor {
  readonly name = "Goodstream";
  readonly mainUrl = "https://goodstream.one";

  async extract(link: string): Promise<Video> {
    const doc = await httpDoc(link, {
      headers: {
        "User-Agent": USER_AGENT,
        "Accept-Language": "en-US,en;q=0.9",
      },
    });

    let source: string | null = null;
    for (const script of doc("script[type*=javascript]").toArray()) {
      const data = doc(script).html() ?? "";
      if (
        data.includes("jwplayer") &&
        data.includes("sources") &&
        data.includes("file")
      ) {
        source = matchGroup(data, /file\s*:\s*["']([^"']+)["']/);
        if (source) break;
      }
    }

    if (!source) throw new Error("Goodstream: can't retrieve source");

    return new Video({
      source,
      headers: {
        "User-Agent": USER_AGENT,
        "Accept-Language": "en-US,en;q=0.9",
        "Referer": this.mainUrl,
      },
    });
  }
}
