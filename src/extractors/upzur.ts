/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor UpZur
 * ------------------------
 * Traducción de UpZurExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Descarga la página.
 *   2. Lee el array `var uHo4sc = […]`, lo limpia y lo invierte.
 *   3. Decodifica las secuencias `\xHH` y `\uHHHH` y busca `src = "…"`.
 *
 * URL principal: https://upzur.com
 */
import { Video } from "../models";
import { httpDoc } from "../core/http";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

/** Equivale a UpZurExtractor.extract$lambda$1: decodifica escapes JS. */
function decodeEscapes(part: string): string {
  let result = "";
  let i = 0;
  while (i < part.length) {
    if (part.startsWith("\\x", i) && i + 3 < part.length) {
      result += String.fromCharCode(Number.parseInt(part.slice(i + 2, i + 4), 16));
      i += 4;
    } else if (part.startsWith("\\u", i) && i + 5 < part.length) {
      result += String.fromCharCode(Number.parseInt(part.slice(i + 2, i + 6), 16));
      i += 6;
    } else {
      result += part[i];
      i++;
    }
  }
  return result;
}

export class UpZurExtractor extends Extractor {
  readonly name = "UpZur";
  readonly mainUrl = "https://upzur.com";

  async extract(link: string): Promise<Video> {
    const doc = await httpDoc(link);
    const html = doc.html();

    const arrayText = matchGroup(html, /var uHo4sc = \[(.*?)\]/);
    if (!arrayText) throw new Error("Array not found");

    const parts = arrayText.split(",").map((part) =>
      part.trim().replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1"),
    );

    const decoded = parts.reverse().map(decodeEscapes).join("");
    const source = matchGroup(decoded, /src\s*=\s*["']([^"']+)["']/);
    if (!source) throw new Error("Stream URL not found in decoded script");

    return new Video({ source });
  }
}
