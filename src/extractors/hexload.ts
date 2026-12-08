/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Hexload
 * --------------------------
 * Traducción de HexloadExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Obtiene el `file_code` de la ruta (`embed-…`, o el segmento que no
 *      sea `e`/`d`/`embed`).
 *   2. POST a `/download` con op=download3, id=<code>, ajax=1,
 *      method_free=1, dataType=json y Referer del enlace.
 *   3. Devuelve `result.url` desescapando entidades HTML.
 *
 * URL principal: https://hexload.com
 */
import { Video } from "../models";
import { httpPostForm } from "../core/http";
import { decodeEntities, matchGroup } from "../core/utils";
import { Extractor } from "./base";

interface HexloadResponse {
  result?: { url?: string | null } | null;
}

export class HexloadExtractor extends Extractor {
  readonly name = "Hexload";
  readonly mainUrl = "https://hexload.com";

  async extract(link: string): Promise<Video> {
    const url = new URL(link);
    const segments = url.pathname.split("/").filter((segment : string) => segment.length > 0);

    let codeSegment = segments.find((segment : string) => segment.startsWith("embed-"));
    if (!codeSegment) {
      codeSegment = segments.find(
        (segment : string) => segment !== "e" && segment !== "d" && segment !== "embed",
      );
    }
    if (!codeSegment) throw new Error("File code not found in URL");

    const fileCode = codeSegment.replace(/^embed-/, "").split(".")[0];
    if (!fileCode) throw new Error(`File code is empty in URL: ${link}`);

    const origin = `${url.protocol}//${url.host}`;
    const response = await httpPostForm(
      `${origin}/download`,
      {
        op: "download3",
        id: fileCode,
        ajax: "1",
        method_free: "1",
        dataType: "json",
      },
      {
        headers: {
          "x-requested-with": "XMLHttpRequest",
          "Referer": link,
        },
      },
    );

    try {
      const data = JSON.parse(response.body) as HexloadResponse;
      const source = data.result?.url;
      if (!source) throw new Error("Video URL not found in API response");
      return new Video({ source: decodeEntities(source) });
    } catch (error) {
      throw new Error(`Failed to parse API response: ${(error as Error).message}`, {
        cause: error,
      });
    }
  }
}
