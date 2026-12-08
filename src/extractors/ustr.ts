/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor USTR
 * -----------------------
 * Traducción de USTRExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Quita la URL principal del enlace y pide la ruta (Retrofit/Jsoup).
 *   2. Recorta el bloque `eval(function(p,a,c,k,e,d)…` hasta `</script>`.
 *   3. Lo desofusca, toma `sources:[…]` y el primer `file:"…"`.
 *
 * URL principal: https://ups2up.fun
 */
import { Video } from "../models";
import { absoluteUrl, httpDoc } from "../core/http";
import { JsUnpacker } from "../core/js-unpacker";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

export class USTRExtractor extends Extractor {
  readonly name = "USTR";
  readonly mainUrl = "https://ups2up.fun";
  readonly aliasUrls = ["https://up4stream.com", "https://up4fun.top"];

  async extract(link: string): Promise<Video> {
    const relative = link.replaceAll(this.mainUrl, "");
    const doc = await httpDoc(absoluteUrl(relative, this.mainUrl));
    const html = doc.html();

    const packed = matchGroup(html, /(eval\(function\(p,a,c,k,e,d\)(.|\n)*?)<\/script>/);
    if (!packed) throw new Error("Packed JS not found");

    const unpacked = new JsUnpacker(packed).unpack();
    if (!unpacked) throw new Error("Unpacked is null");

    const sources = matchGroup(unpacked, /sources:\[(.*?)]/);
    if (!sources) throw new Error("No sources found");

    const source = matchGroup(sources, /file:"(.*?)"/) ?? "";

    return new Video({ source });
  }
}
