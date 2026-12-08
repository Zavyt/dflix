/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Vidnest
 * --------------------------
 * Traducción de VidnestExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Descarga la página.
 *   2. Recorre `script[type=text/javascript]` buscando jwplayer/sources/file.
 *   3. Extrae el `file:` y los subtítulos `tracks: […]` cuyo kind sea
 *      "captions" y cuya URL empiece por https://.
 *
 * URL principal: https://vidnest.io
 */
import { Subtitle, Video } from "../models";
import { httpDoc } from "../core/http";
import { matchGroup } from "../core/utils";
import { getServerAutoSubtitlesDisabled } from "../core/preferences";
import { Extractor } from "./base";

export class VidnestExtractor extends Extractor {
  readonly name = "Vidnest";
  readonly mainUrl = "https://vidnest.io";
  readonly aliasUrls = ["https://vidnest.live"];

  async extract(link: string): Promise<Video> {
    const doc = await httpDoc(link);

    let source: string | null = null;
    let subtitles: Subtitle[] = [];

    for (const script of doc("script[type=text/javascript]").toArray()) {
      const data = doc(script).html() ?? "";
      if (
        data.includes("jwplayer") &&
        data.includes("sources") &&
        data.includes("file")
      ) {
        source = matchGroup(data, /file\s*:\s*["']([^"']+)["']/);
        if (source) {
          subtitles = this.extractSubtitles(data);
          break;
        }
      }
    }

    if (!source) throw new Error("Stream URL not found in script tags");

    return new Video({
      source,
      subtitles,
      useServerSubtitleSetting: true,
    });
  }

  /** Equivale a VidnestExtractor.extractSubtitles. */
  private extractSubtitles(text: string): Subtitle[] {
    const tracks = matchGroup(text, /tracks\s*:\s*\[(.*?)]/s);
    if (!tracks) return [];

    const subtitles: Subtitle[] = [];
    for (const match of tracks.matchAll(/\{(.*?)\}/gs)) {
      const block = match[1];
      if (matchGroup(block, /kind\s*:\s*"([^"]+)"/) !== "captions") continue;

      const file = matchGroup(block, /file\s*:\s*"([^"]+)"/);
      const label = matchGroup(block, /label\s*:\s*"([^"]+)"/);
      const isDefault = matchGroup(block, /"default"\s*:\s*(true|false)/) === "true";
      if (!file || !label) continue;

      const https = matchGroup(file, /https:\/\/[^\s"']+/);
      if (!https) continue;

      subtitles.push(
        new Subtitle({
          label,
          file: https,
          default: getServerAutoSubtitlesDisabled() ? false : isDefault,
          initialDefault: isDefault,
        }),
      );
    }
    return subtitles;
  }
}
