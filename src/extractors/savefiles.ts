/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor SaveFiles
 * ----------------------------
 * Traducción de SaveFilesExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Toma el último segmento de la ruta como `file_code`.
 *   2. Pide `/dl?op=embed&file_code=…&auto=0&referer=`.
 *   3. Recorre `script[type=text/javascript]` buscando jwplayer y `file`.
 *
 * URL principal: https://savefiles.com/
 */
import { Video } from "../models";
import { httpDoc, withQuery } from "../core/http";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

export class SaveFilesExtractor extends Extractor {
  readonly name = "Savefiles";
  readonly mainUrl = "https://savefiles.com/";
  readonly aliasUrls = ["https://streamhls.to"];

  async extract(link: string): Promise<Video> {
    const url = new URL(link);
    const segments = url.pathname.split("/").filter((segment : string) => segment.length > 0);
    if (segments.length === 0) throw new Error("File code not found in URL");

    const fileCode = segments[segments.length - 1].split("?")[0].trim();
    if (!fileCode) throw new Error("File code not found in URL");

    const baseUrl = `${url.protocol}//${url.host}`;
    const dlUrl = withQuery(`${baseUrl}/dl`, {
      op: "embed",
      file_code: fileCode,
      auto: "0",
      referer: "",
    });

    const doc = await httpDoc(dlUrl);

    let source: string | null = null;
    for (const script of doc("script[type=text/javascript]").toArray()) {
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

    if (!source) throw new Error("Stream URL not found in script tags");

    return new Video({ source });
  }
}
