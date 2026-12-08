/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Vidflix
 * --------------------------
 * Traducción de VidflixExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. GET del enlace con Referer = link.replace("/api/","/").
 *   2. Lee `video_url` y `subtitles[]`.
 *   3. Resuelve `video_url` con RpmvidExtractor y copia los subtítulos.
 *
 * URL principal: https://vidflix.club
 */
import { Subtitle, Video } from "../models";
import { httpJson } from "../core/http";
import { Extractor } from "./base";
import { RpmvidExtractor } from "./rpmvid";

interface VidflixResponse {
  video_url?: string | null;
  subtitles?: Array<{ label?: string; url?: string; default?: boolean }> | null;
}

export class VidflixExtractor extends Extractor {
  readonly name = "Vidflix";
  readonly mainUrl = "https://vidflix.club";

  async extract(link: string): Promise<Video> {
    const data = await httpJson<VidflixResponse>(link, {
      headers: { "Referer": link.replaceAll("/api/", "/") },
    });

    if (!data.video_url) throw new Error("Vidflix: video_url not found");

    const video = await new RpmvidExtractor().extract(data.video_url);
    const subtitles: Subtitle[] = (data.subtitles ?? []).map(
      (subtitle) =>
        new Subtitle({
          label: subtitle.label ?? "",
          file: subtitle.url ?? "",
          default: subtitle.default === true,
        }),
    );

    return video.copy({ subtitles });
  }
}
