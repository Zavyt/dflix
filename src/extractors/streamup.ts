/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor StreamUp
 * ---------------------------
 * Traducción de StreamUpExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Toma el último segmento de la ruta como `filecode`.
 *   2. Consulta `/ajax/stream?filecode=…` con Referer `/v/<code>`.
 *   3. Devuelve `streaming_url` y los subtítulos; el primero que coincida
 *      con `default_sub_lang` se marca como predeterminado.
 *
 * URL principal: https://strmup.to
 */
import { Subtitle, Video } from "../models";
import { httpJson, withQuery } from "../core/http";
import { Extractor } from "./base";

interface StreamUpResponse {
  streaming_url?: string | null;
  default_sub_lang?: string | null;
  subtitles?: Array<{ language?: string; file_path?: string }> | null;
}

export class StreamUpExtractor extends Extractor {
  readonly name = "StreamUp";
  readonly mainUrl = "https://strmup.to";

  async extract(link: string): Promise<Video> {
    const segments = new URL(link).pathname.split("/").filter((segment: string) => segment.length > 0);
    const code = segments[segments.length - 1];
    if (!code) throw new Error("File code not found in URL");

    try {
      const data = await httpJson<StreamUpResponse>(
        withQuery(`${this.mainUrl}/ajax/stream`, { filecode: code }),
        { headers: { "Referer": `${this.mainUrl}/v/${code}` } },
      );

      if (!data.streaming_url) {
        throw new Error("Streaming URL not found in API response");
      }

      const defaultLanguage = data.default_sub_lang ?? "";
      const subtitles: Subtitle[] = [];
      let usedDefault = false;
      for (const item of data.subtitles ?? []) {
        const language = item.language ?? "";
        const file = item.file_path ?? "";
        let isDefault = false;
        if (!usedDefault && defaultLanguage.length > 0 && language.includes(defaultLanguage)) {
          usedDefault = true;
          isDefault = true;
        }
        subtitles.push(new Subtitle({ label: language, file, default: isDefault }));
      }

      return new Video({ source: data.streaming_url, subtitles });
    } catch (error) {
      throw new Error(`Failed to parse API response: ${(error as Error).message}`, {
        cause: error,
      });
    }
  }
}
