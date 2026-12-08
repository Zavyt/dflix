/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor VidLink
 * --------------------------
 * Traducción de VidLinkExtractor.java (v1.7.252).
 *
 * El APK usa un WebView, parchea `window.fetch` y captura las respuestas
 * de `/api/b/` para leer `stream.playlist`. En Bun no hay WebView, así que
 * se descarga la página y se busca el JSON directamente; si no aparece,
 * se lanza un error explícito.
 *
 * URL principal: https://vidlink.pro
 */
import { Subtitle, Video } from "../models";
import { httpOk } from "../core/http";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

interface VidLinkStream {
  playlist?: string | null;
  captions?: Array<{ id?: string; language?: string }> | null;
}

export class VidLinkExtractor extends Extractor {
  readonly name = "VidLink";
  readonly mainUrl = "https://vidlink.pro";

  async extract(link: string): Promise<Video> {
    const response = await httpOk(link);
    const html = response.body;

    const playlist = matchGroup(html, /"playlist"\s*:\s*"([^"]+)"/);
    if (!playlist) {
      throw new Error(
        "VidLink requires a WebView to capture /api/b/ responses; no playlist was present in the HTML",
      );
    }

    let stream: VidLinkStream | null = null;
    const streamJson = matchGroup(html, /"stream"\s*:\s*(\{.*?\})\s*[,}]/s);
    if (streamJson) {
      try {
        stream = JSON.parse(streamJson) as VidLinkStream;
      } catch {
        stream = null;
      }
    }

    const subtitles: Subtitle[] = [];
    for (const caption of stream?.captions ?? []) {
      subtitles.push(
        new Subtitle({ label: caption.language ?? "", file: caption.id ?? "" }),
      );
    }

    return new Video({
      source: playlist,
      subtitles,
      headers: { "Referer": this.mainUrl },
    });
  }
}
