/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Vidzy
 * ------------------------
 * Traducción de VidzyExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Descarga la página con User-Agent de Chrome 121.
 *   2. Localiza `src: (function(x){…})("<base64>")` y descifra el payload
 *      usando el host y el ancho `width:calc(1in + Npx)`.
 *   3. Añade los subtítulos de `loadTracks([...])`.
 *
 * URL principal: https://vidzy.org
 */
import { Subtitle, Video } from "../models";
import { httpDoc } from "../core/http";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36";

export class VidzyExtractor extends Extractor {
  readonly name = "Vidzy";
  readonly mainUrl = "https://vidzy.org";

  async extract(link: string): Promise<Video> {
    const doc = await httpDoc(link, { headers: { "User-Agent": USER_AGENT } });
    const html = doc.html();

    let source: string | null = null;
    const start = /src:\s*\(function\([a-zA-Z]\)/.exec(html);
    if (start) {
      const tail = html.slice(start.index);
      const payload = matchGroup(tail, /\}\)\(["']([^"']+)["']\)/);
      if (payload) {
        let domain = "";
        try {
          domain = new URL(link).host;
        } catch {
          domain = "";
        }
        const width = Number.parseInt(
          matchGroup(html, /width:calc\(1in\s*\+\s*(\d+)px\)/) ?? "136",
          10,
        ) || 136;
        const decrypted = this.decryptSource(payload, domain, Math.trunc((width + 96) / 2));
        if (decrypted.startsWith("http://") || decrypted.startsWith("https://")) {
          source = decrypted;
        }
      }
    }

    if (!source) throw new Error("Can't retrieve source");

    return new Video({
      source,
      subtitles: this.extractSubtitles(html),
      useServerSubtitleSetting: true,
      headers: {
        "Referer": this.mainUrl,
        "User-Agent": USER_AGENT,
      },
    });
  }

  private extractSubtitles(text: string): Subtitle[] {
    const tracks = matchGroup(text, /loadTracks\s*\(\s*\[(.*?)]\s*\)/);
    if (!tracks) return [];

    const subtitles: Subtitle[] = [];
    for (const match of tracks.matchAll(/\{(.*?)\}/g)) {
      const block = match[1];
      const label = matchGroup(block, /label:'([^']+)'/);
      const file = matchGroup(block, /src:'([^']+)'/);
      const isDefault = matchGroup(block, /default:(true|false)/) === "true";
      if (!label || !file || !file.startsWith("http")) continue;
      subtitles.push(
        new Subtitle({ label, file, default: isDefault, initialDefault: isDefault }),
      );
    }
    return subtitles;
  }

  /** Equivale a VidzyExtractor.decryptSource. */
  private decryptSource(payload: string, domain: string, bc: number): string {
    let domainSum = 0;
    for (const char of domain) domainSum = (domainSum + char.charCodeAt(0)) & 255;

    const bytes = Buffer.from(payload, "base64");
    let result = "";
    const lastIndex = bytes.length - 1;
    for (let index = lastIndex; index >= 0; index--) {
      const key = (((lastIndex - index) * 89 + 61 + domainSum + bc) & 255);
      result += String.fromCharCode((bytes[index] & 255) ^ key);
    }
    return result;
  }
}
