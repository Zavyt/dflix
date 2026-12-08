/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Hxfile
 * -------------------------
 * Traducción de HxfileExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Deriva el id del enlace y usa `/embed-<id>.html` si no venía ya.
 *   2. Descarga la página con User-Agent de Chrome 122 y Referer.
 *   3. Desofusca el bloque `eval(function(p,a,c,k,e,d)…`.
 *   4. Si aparece el patrón `var _xxxxxx = "…"; var _0x… = _…()`,
 *      decodifica base64 y aplica XOR con la segunda variable.
 *   5. Extrae `sources … file … "…"`.
 *
 * URL principal: https://hxfile.co
 */
import { Video } from "../models";
import { httpDoc } from "../core/http";
import { JsUnpacker } from "../core/js-unpacker";
import { matchGroup, substringAfterLast, substringBefore } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";

export class HxfileExtractor extends Extractor {
  readonly name = "Hxfile";
  readonly mainUrl = "https://hxfile.co";
  readonly aliasUrls = ["https://xshotcok.com"];

  async extract(link: string): Promise<Video> {
    const code = substringBefore(substringAfterLast(link, "/"), ".html");
    const embedUrl = link.includes("/embed-")
      ? link
      : `${this.mainUrl}/embed-${code}.html`;

    const doc = await httpDoc(embedUrl, {
      headers: {
        "User-Agent": USER_AGENT,
        "Referer": link,
      },
    });

    const packed = matchGroup(
      doc.html(),
      /(eval\(function\(p,a,c,k,e,d\)(.|\n)*?)<\/script>/,
    );
    if (!packed) throw new Error("Packed JS not found");

    let unpacked = new JsUnpacker(packed).unpack();
    if (!unpacked) throw new Error("Unpacked is null");

    const obfuscated = matchGroup(
      unpacked,
      /var\s+(_[0-9a-f]{6})\s*=\s*"([^"]+)".*?var\s+(_0x[0-9a-f]{6})\s*=\s*_[0-9a-z]{6}\(\)/s,
    );
    if (obfuscated) {
      // Los grupos 2 y 3 son el base64 y la clave XOR.
      const encoded = matchGroup(
        unpacked,
        /var\s+(_[0-9a-f]{6})\s*=\s*"([^"]+)".*?var\s+(_0x[0-9a-f]{6})\s*=\s*_[0-9a-z]{6}\(\)/s,
        2,
      );
      const key = matchGroup(
        unpacked,
        /var\s+(_[0-9a-f]{6})\s*=\s*"([^"]+)".*?var\s+(_0x[0-9a-f]{6})\s*=\s*_[0-9a-z]{6}\(\)/s,
        3,
      );
      if (encoded && key) {
        try {
          const bytes = Buffer.from(encoded, "base64");
          let decoded = "";
          for (let i = 0; i < bytes.length; i++) {
            decoded += String.fromCharCode(bytes[i] ^ key.charCodeAt(i % key.length));
          }
          unpacked = decoded;
        } catch {
          // El APK ignora el fallo y continúa con el texto desofuscado.
        }
      }
    }

    const source = matchGroup(
      unpacked,
      /sources[\s\S]*?["']?file["']?\s*[:=]\s*["']([^"']+)["']/,
    );
    if (!source) throw new Error("No file link found in unpacked JS");

    return new Video({ source });
  }
}
