/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Fastream
 * ---------------------------
 * Traducción de FastreamExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Descarga la página con User-Agent de Chrome.
 *   2. Recorta el bloque `eval(function(p,a,c,k,e,d)…` hasta `</script>`.
 *   3. Lo desofusca y busca `sources: [{ file: "…" }]` de jwplayer.
 *
 * URL principal: https://fastream.to
 */
import { Video } from "../models";
import { httpOk } from "../core/http";
import { JsUnpacker } from "../core/js-unpacker";
import { matchGroup, substringAfter, substringBefore } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

export class FastreamExtractor extends Extractor {
  readonly name = "Fastream";
  readonly mainUrl = "https://fastream.to";

  async extract(link: string): Promise<Video> {
    const response = await httpOk(link, { headers: { "User-Agent": USER_AGENT } });

    // Equivale a concatenar el prefijo con lo que sigue tras el eval y antes
    // de </script>; si los delimitadores no existen se conserva el original.
    const packed =
      "eval(function(p,a,c,k,e,d)" +
      substringBefore(substringAfter(response.body, "eval(function(p,a,c,k,e,d)"), "</script>");

    if (!packed.startsWith("eval")) throw new Error("Packed JS not found");

    const unpacked = new JsUnpacker(packed).unpack();
    if (!unpacked) throw new Error("Unpack failed");

    let source: string | null = null;
    if (
      unpacked.includes("jwplayer") &&
      unpacked.includes("sources") &&
      unpacked.includes("file")
    ) {
      source = matchGroup(unpacked, /sources:\s*\[\s*\{\s*file\s*:\s*["']([^"']+)["']/);
    }
    if (!source) throw new Error("Stream URL not found");

    return new Video({
      source,
      headers: {
        "User-Agent": USER_AGENT,
        "Sec-Fetch-Dest": "empty",
        "Accept": "*/*",
        "Accept-Language": "",
      },
    });
  }
}
