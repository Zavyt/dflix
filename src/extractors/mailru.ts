/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor MailRu
 * -------------------------
 * Traducción de MailRuExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Extrae el id numérico de `embed/<id>`.
 *   2. Consulta `/+/video/meta/<id>?...&_=<timestamp>` en my.mail.ru.
 *   3. Recorre `videos` y usa la primera entrada con `url` no vacía.
 *   4. Si la URL empieza por `//`, le antepone `https:`.
 *
 * URL principal: https://my.mail.ru
 */
import { Video } from "../models";
import { httpJson } from "../core/http";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

interface MailRuMeta {
  videos?: Array<{ url?: string | null }>;
}

export class MailRuExtractor extends Extractor {
  readonly name = "MailRu";
  readonly mainUrl = "https://my.mail.ru";

  async extract(link: string): Promise<Video> {
    try {
      const videoId = this.extractVideoId(link);
      if (!videoId) throw new Error("Could not extract video ID from URL");

      const timestamp = Date.now();
      const metaUrl =
        `${this.mainUrl}/+/video/meta/${videoId}` +
        `?xemail=&ajax_call=1&func_name=&mna=&mnb=&ext=1&_=${timestamp}`;

      const meta = await httpJson<MailRuMeta>(metaUrl);
      const videos = meta.videos;
      if (!videos || videos.length === 0) throw new Error("No videos found in response");

      // Equivale al bucle del Java: primera entrada con `url` no vacía.
      const selected = videos.find((video) => (video.url ?? "").length > 0);
      if (!selected) throw new Error("No valid videos found");

      let source = selected.url ?? "";
      if (source.startsWith("//")) source = "https:" + source;

      return new Video({ source });
    } catch (error) {
      throw new Error(`MailRu extraction failed: ${(error as Error).message}`, { cause: error });
    }
  }

  private extractVideoId(link: string): string | null {
    return matchGroup(link, /embed\/([0-9]+)/);
  }
}
