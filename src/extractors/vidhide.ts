/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor VidHide
 * --------------------------
 * Traducción de VidHideExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Usa el origen del enlace como Referer/Origin (el APK intentaba el
 *      baseUrl del provider actual; aquí no hay provider activo).
 *   2. Descarga la página con User-Agent de Firefox 115.
 *   3. Desofusca el bloque `eval(function(p,a,c,k,e,d)…`.
 *   4. Recoge los pares `"hlsN": "…"` y prefiere hls4, luego hls2.
 *
 * URL principal: https://dhtpre.com
 */
import { Video } from "../models";
import { httpDoc } from "../core/http";
import { JsUnpacker } from "../core/js-unpacker";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:109.0) Gecko/20100101 Firefox/115.0";

export class VidHideExtractor extends Extractor {
  readonly name = "VidHide";
  readonly mainUrl = "https://dhtpre.com";
  readonly aliasUrls = [
    "https://peytonepre.com",
    "https://vidhideplus.com/",
    "https://mivalyo",
    "https://dinisglows",
    "https://dingtezuni.com",
    "https://dintezuvio.com",
    "https://minochinos.com",
    "https://moflix-stream.click",
    "https://filelions.to",
    "https://morencius.com",
  ];

  async extract(link: string): Promise<Video> {
    const url = new URL(link);
    const origin = `${url.protocol}//${url.host}`;

    const doc = await httpDoc(link, {
      headers: {
        "Referer": origin,
        "Origin": origin,
        "User-Agent": USER_AGENT,
      },
    });

    const packed = matchGroup(
      doc.html(),
      /(eval\(function\(p,a,c,k,e,d\)(.|\n)*?)<\/script>/,
    );
    if (!packed) throw new Error("Packed JS not found");

    const unpacked = new JsUnpacker(packed).unpack();
    if (!unpacked) throw new Error("Unpacked is null");

    const hls = new Map<string, string>();
    for (const match of unpacked.matchAll(/["'](hls\d+)["']\s*:\s*["'](.*?)["']/g)) {
      hls.set(match[1], match[2]);
    }

    let source = hls.get("hls4") ?? hls.get("hls2");
    if (!source) throw new Error("No HLS link found");
    if (source.startsWith("/")) source = origin + source;

    return new Video({ source });
  }
}
