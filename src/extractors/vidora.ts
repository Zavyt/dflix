/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Vidora
 * -------------------------
 * Traducción de VidoraExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Descarga la página con Referer del host y User-Agent de Chrome 129.
 *   2. Recorta y desofusca el bloque `eval(function(p,a,c,k,e,d)…`.
 *   3. Si el resultado contiene jwplayer/sources/file, extrae `file: "…"`.
 *
 * URL principal: https://vidora.stream
 */
import { Video } from "../models";
import { httpDoc } from "../core/http";
import { JsUnpacker } from "../core/js-unpacker";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36";

export class VidoraExtractor extends Extractor {
  readonly name = "Vidora";
  readonly mainUrl = "https://vidora.stream";

  async extract(link: string): Promise<Video> {
    const doc = await httpDoc(link, {
      headers: {
        "Referer": this.mainUrl,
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

    let source: string | null = null;
    if (
      unpacked.includes("jwplayer") &&
      unpacked.includes("sources") &&
      unpacked.includes("file")
    ) {
      source = matchGroup(unpacked, /file\s*:\s*["']([^"']+)["']/);
    }
    if (!source) throw new Error("No source found");

    return new Video({
      source,
      headers: {
        "Referer": this.mainUrl,
        "User-Agent": USER_AGENT,
      },
    });
  }
}
