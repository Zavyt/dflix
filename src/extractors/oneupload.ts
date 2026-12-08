/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor OneUpload
 * ----------------------------
 * Traducción de OneuploadExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Descarga la página.
 *   2. Recorre los `script[type*=javascript]` buscando jwplayer/sources/file.
 *   3. Extrae `file: "…"` y devuelve el vídeo sin cabeceras.
 *
 * URL principal: https://oneupload.net
 */
import { Video } from "../models";
import { httpDoc } from "../core/http";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

export class OneuploadExtractor extends Extractor {
  readonly name = "OneUpload";
  readonly mainUrl = "https://oneupload.net";
  readonly aliasUrls = ["https://tipfly.xyz"];

  async extract(link: string): Promise<Video> {
    const doc = await httpDoc(link);

    let source: string | null = null;
    const scripts = doc("script[type*=javascript]").toArray();
    for (const script of scripts) {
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

    if (!source) throw new Error("OneUpload: can't retrieve source");

    return new Video({ source });
  }
}
