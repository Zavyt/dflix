/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Vidlove
 * --------------------------
 * Traducción de VidloveExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. GET del enlace con `Origin` y `Referer` de player.vidlove.cc.
 *   2. Lee `source.url` y los subtítulos `subtitles[]`.
 *   3. Devuelve HLS con Referer del player.
 *
 * El método `servers` quedó como stub en el APK y no se inventa.
 *
 * URL principal: https://api.vidlove.cc
 */
import { Subtitle, Video } from "../models";
import { httpJson } from "../core/http";
import { Extractor } from "./base";

interface VidloveResponse {
  source?: { url?: string | null } | null;
  subtitles?: Array<{ label?: string; file?: string }> | null;
}

export class VidloveExtractor extends Extractor {
  readonly name = "Vidlove";
  readonly mainUrl = "https://api.vidlove.cc";

  async extract(link: string): Promise<Video> {
    const data = await httpJson<VidloveResponse>(link, {
      headers: {
        "Origin": "https://player.vidlove.cc",
        "Referer": "https://player.vidlove.cc/",
      },
    });

    const source = data.source?.url;
    if (!source) throw new Error("No video source found");

    const subtitles: Subtitle[] = [];
    for (const subtitle of data.subtitles ?? []) {
      const file = subtitle.file ?? "";
      if (file) {
        subtitles.push(new Subtitle({ label: subtitle.label ?? "Unknown", file }));
      }
    }

    return new Video({
      source,
      subtitles,
      type: "hls",
      headers: { "Referer": "https://player.vidlove.cc/" },
    });
  }
}
