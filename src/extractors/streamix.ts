/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Streamix
 * ---------------------------
 * Traducción de StreamixExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Elige la base (principal o alias) que aparezca en el host del enlace.
 *   2. Toma el último segmento de la ruta como `filecode`.
 *   3. Consulta `/ajax/stream?filecode=…` y devuelve `streaming_url`.
 *
 * URL principal: https://streamix.so
 */
import { Video } from "../models";
import { httpJson, withQuery } from "../core/http";
import { Extractor } from "./base";

interface StreamixResponse {
  streaming_url?: string | null;
}

export class StreamixExtractor extends Extractor {
  readonly name = "Streamix";
  readonly mainUrl = "https://streamix.so";
  readonly aliasUrls = ["https://stmix.io"];

  async extract(link: string): Promise<Video> {
    const url = new URL(link);
    const host = url.host;

    const candidates = [this.mainUrl, ...this.aliasUrls];
    const baseUrl =
      candidates.find((candidate) => candidate.includes(host)) ??
      `${url.protocol}//${host}`;

    const segments = url.pathname.split("/").filter((segment: string) => segment.length > 0);
    const fileCode = segments[segments.length - 1];
    if (!fileCode) throw new Error("File code not found in URL");

    try {
      const data = await httpJson<StreamixResponse>(
        withQuery(`${baseUrl}/ajax/stream`, { filecode: fileCode }),
      );
      if (!data.streaming_url) {
        throw new Error("Streaming URL not found in Streamix API response");
      }
      return new Video({ source: data.streaming_url });
    } catch (error) {
      throw new Error(
        `Failed to parse Streamix API response: ${(error as Error).message}`,
        { cause: error },
      );
    }
  }
}
