/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Dropload
 * ---------------------------
 * Traducción de DroploadExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Descarga la página y toma el origen final (scheme://host).
 *   2. Recorta y desofusca el bloque `eval(function(p,a,c,k,e,d)…`.
 *   3. Busca `file: "…"` y los subtítulos de `tracks: […]`.
 *
 * URL principal: https://dropload.tv
 */
import { Subtitle, Video } from "../models";
import { httpOk } from "../core/http";
import { JsUnpacker } from "../core/js-unpacker";
import { matchGroup, substringAfter, substringBefore } from "../core/utils";
import { Extractor } from "./base";

export class DroploadExtractor extends Extractor {
  readonly name = "Dropload";
  readonly mainUrl = "https://dropload.tv";
  readonly aliasUrls = [
    "https://dropload.io",
    "https://dropload.pro",
    "https://dr0pstream.com",
  ];

  async extract(link: string): Promise<Video> {
    const response = await httpOk(link);
    const body = response.body;

    let origin = "";
    try {
      const finalUrl = new URL(response.url || link);
      origin = `${finalUrl.protocol}//${finalUrl.host}`;
    } catch {
      origin = this.mainUrl;
    }

    const packed =
      "eval(function(p,a,c,k,e,d)" +
      substringBefore(substringAfter(body, "eval(function(p,a,c,k,e,d)"), "</script>");
    if (!packed.startsWith("eval")) throw new Error("Packed JS not found");

    const unpacked = new JsUnpacker(packed).unpack();
    if (!unpacked) throw new Error("Unpack failed");

    const source = matchGroup(unpacked, /file\s*:\s*["']([^"']+)["']/);
    if (!source) throw new Error("Stream URL not found in file field");

    const tracks = matchGroup(unpacked, /tracks\s*:\s*\[(.*?)\]/s) ?? "";
    const subtitles: Subtitle[] = [];
    const subtitleRegex = /file\s*:\s*"(.*?)"\s*,\s*label\s*:\s*"(.*?)"\s*,\s*kind\s*:\s*"captions"/g;
    for (const match of tracks.matchAll(subtitleRegex)) {
      subtitles.push(new Subtitle({ file: match[1], label: match[2] }));
    }

    return new Video({
      source,
      subtitles,
      useServerSubtitleSetting: true,
      headers: {
        "Referer": origin,
        "Accept": "*/*",
        "Accept-Language": "",
        "Sec-Fetch-Dest": "empty",
      },
    });
  }
}
