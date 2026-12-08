/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Streamruby
 * -----------------------------
 * Traducción de StreamrubyExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Descarga la página con User-Agent de Chrome 122.
 *   2. Recorta el bloque `eval(function(p,a,c,k,e,d)…` hasta `</script>`.
 *   3. Lo desofusca y devuelve el primer `file: "…"`.
 *
 * URL principal: https://streamruby.com
 */
import { Video } from "../models";
import { httpDoc } from "../core/http";
import { JsUnpacker } from "../core/js-unpacker";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";

export class StreamrubyExtractor extends Extractor {
  readonly name = "Streamruby";
  readonly mainUrl = "https://streamruby.com";
  readonly aliasUrls = [
    "https://stmruby.com",
    "https://rubystm.com",
    "https://rubyvid.com",
    "https://moflix-stream.fans",
  ];

  async extract(link: string): Promise<Video> {
    const doc = await httpDoc(link, { headers: { "User-Agent": USER_AGENT } });

    const packed = matchGroup(
      doc.html(),
      /(eval\(function\(p,a,c,k,e,d\)(.|\n)*?)<\/script>/,
    );
    if (!packed) throw new Error("Packed JS not found");

    const unpacked = new JsUnpacker(packed).unpack();
    if (!unpacked) throw new Error("Unpacked is null");

    const source = matchGroup(unpacked, /file\s*:\s*["']([^"']+)["']/);
    if (!source) throw new Error("No file link found in unpacked JS");

    return new Video({ source });
  }
}
