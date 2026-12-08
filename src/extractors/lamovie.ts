/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Lamovie
 * --------------------------
 * Traducción de LamovieExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Descarga la página con User-Agent de Chrome 147 y Accept-Language.
 *   2. Si hay bloque `eval(function(p,a,c,k,e,d)…`, lo desofusca, toma
 *      `file:` y los subtítulos de `tracks: […]` (sin "Upload captions").
 *   3. Si no, usa `stream_urls: ["…"]` y `default_subs: […]`.
 *
 * URL principal: https://lamovie.link
 */
import { Subtitle, Video } from "../models";
import { httpDoc } from "../core/http";
import { JsUnpacker } from "../core/js-unpacker";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36";

interface DefaultSub {
  url?: string;
  lang?: string;
  code?: string;
}

export class LamovieExtractor extends Extractor {
  readonly name = "Lamovie";
  readonly mainUrl = "https://lamovie.link";
  readonly aliasUrls = ["https://vimeos.net"];

  async extract(link: string): Promise<Video> {
    const doc = await httpDoc(link, {
      headers: {
        "User-Agent": USER_AGENT,
        "Accept-Language": "en-US,en;q=0.9",
      },
    });
    const html = doc.html();

    let source: string;
    let subtitles: Subtitle[];

    const packed = matchGroup(html, /(eval\(function\(p,a,c,k,e,d\)(.|\n)*?)<\/script>/);
    if (packed && packed.trim().length > 0) {
      const unpacked = new JsUnpacker(packed).unpack();
      if (!unpacked) throw new Error("Can't unpack js");

      const file = matchGroup(unpacked, /file\s*:\s*["']([^"']+)["']/);
      if (!file) throw new Error("No file found");
      source = file;

      const tracks = matchGroup(unpacked, /tracks\s*:\s*\[(.*?)]/s) ?? "";
      subtitles = [];
      for (const match of tracks.matchAll(/file\s*:\s*["']([^"']+)["']\s*,\s*label\s*:\s*["']([^"']+)["']/g)) {
        if (match[2] !== "Upload captions") {
          subtitles.push(new Subtitle({ file: match[1], label: match[2] }));
        }
      }
    } else {
      const streamUrl = matchGroup(html, /stream_urls["']?\s*:\s*\[\s*["']([^"']+)["']/);
      if (!streamUrl) throw new Error("No video source found");
      source = streamUrl;

      subtitles = [];
      const subsJson = matchGroup(html, /default_subs["']?\s*:\s*(\[.*?\])/);
      if (subsJson && subsJson.trim()) {
        try {
          const subs = JSON.parse(subsJson) as DefaultSub[];
          for (const sub of subs) {
            const url = sub.url ?? "";
            const label = sub.lang ?? sub.code ?? "";
            if (url.trim()) subtitles.push(new Subtitle({ label, file: url }));
          }
        } catch {
          // El APK ignora los errores de parseo de subtítulos.
        }
      }
    }

    return new Video({
      source,
      subtitles,
      headers: {
        "User-Agent": USER_AGENT,
        "Accept-Language": "en-US,en;q=0.9",
        "Sec-Fetch-Dest": "empty",
        "Sec-Fetch-Mode": "cors",
      },
    });
  }
}
