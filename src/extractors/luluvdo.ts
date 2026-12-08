/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor LuluVdo
 * --------------------------
 * Traducción de LuluVdoExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Descarga la página con User-Agent de Chrome 124 y Accept-Language.
 *   2. Recorta y desofusca el bloque `eval(function(p,a,c,k,e,d)…`.
 *   3. Toma `sources: [{file:"…"}]` y los subtítulos de `tracks: […]`,
 *      descartando el track llamado "Upload captions".
 *
 * URL principal: https://luluvdo.com/
 */
import { Subtitle, Video } from "../models";
import { httpDoc } from "../core/http";
import { JsUnpacker } from "../core/js-unpacker";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

export class LuluVdoExtractor extends Extractor {
  readonly name = "LuluVdo";
  readonly mainUrl = "https://luluvdo.com/";
  readonly aliasUrls = [
    "https://luluvdoo.com",
    "https://luluvid.com",
    "https://lulust.com",
  ];

  async extract(link: string): Promise<Video> {
    const doc = await httpDoc(link, {
      headers: {
        "User-Agent": USER_AGENT,
        "Accept-Language": "en-US,en;q=0.9",
      },
    });

    const packed = matchGroup(
      doc.html(),
      /(eval\(function\(p,a,c,k,e,d\)(.|\n)*?)<\/script>/,
    );
    if (!packed) throw new Error("Packed JS not found");

    const unpacked = new JsUnpacker(packed).unpack();
    if (!unpacked) throw new Error("Unpacked is null");

    const source = matchGroup(unpacked, /sources:\s*\[\{file:"(.*?)"\}/);
    if (!source) throw new Error("Can't retrieve source");

    const tracks = matchGroup(unpacked, /tracks:\s*\[(.*?)]/) ?? "";
    const subtitles: Subtitle[] = [];
    for (const match of tracks.matchAll(/file:\s*"(.*?)",\s*label:\s*"(.*?)"/g)) {
      const subtitle = new Subtitle({ label: match[2], file: match[1] });
      if (subtitle.label !== "Upload captions") subtitles.push(subtitle);
    }

    return new Video({
      source,
      subtitles,
      headers: {
        "User-Agent": USER_AGENT,
        "Accept-Language": "en-US,en;q=0.9",
      },
    });
  }
}
