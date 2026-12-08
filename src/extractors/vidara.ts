/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Vidara
 * -------------------------
 * Traducción de VidaraExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Toma el último segmento de la ruta como `filecode`.
 *   2. POST a `/api/stream` con `{ "filecode": …, "device": "web" }`.
 *   3. Devuelve `streaming_url` y los subtítulos; el primero que coincida
 *      con `default_sub_lang` queda como predeterminado.
 *
 * URL principal: https://vidara.to
 */
import { Subtitle, Video } from "../models";
import { httpJson } from "../core/http";
import { Extractor } from "./base";

interface VidaraResponse {
  streaming_url?: string | null;
  default_sub_lang?: string | null;
  subtitles?: Array<{ language?: string; file_path?: string }> | null;
}

export class VidaraExtractor extends Extractor {
  readonly name = "Vidara";
  readonly mainUrl = "https://vidara.to";
  readonly aliasUrls = ["https://vidara.so", "https://ano.cx", "https://bufsao.com"];

  async extract(link: string): Promise<Video> {
    const url = new URL(link);
    const segments = url.pathname.split("/").filter((segment: string) => segment.length > 0);
    const filecode = segments[segments.length - 1];
    if (!filecode) throw new Error("File code not found in URL");

    const origin = `${url.protocol}//${url.host}`;

    try {
      const data = await httpJson<VidaraResponse>(`${origin}/api/stream`, {
        method: "POST",
        json: { filecode, device: "web" },
      });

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
