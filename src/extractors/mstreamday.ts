/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Moflix Stream Day (MStreamDay)
 * ------------------------------------------------
 * Traducción de MStreamDayExtractor.java (v1.7.252).
 *
 * El nombre y la URL se construían en el APK concatenando cadenas base64
 * ("moflix" + "-stream.day" y "https://moflix" + "-stream.day").
 *
 * Flujo original:
 *   1. Descarga la ruta relativa al host.
 *   2. Recorta el bloque AAEncode entre `window.ADBLOCKER = false;\n` y
 *      `");</script>`, normaliza escapes y lo decodifica.
 *   3. Busca `window.svg={"stream":"…"}` y aplica `sigDecode`.
 *
 * URL principal: https://moflix-stream.day
 */
import { Video } from "../models";
import { absoluteUrl, httpDoc } from "../core/http";
import { aaDecode } from "../core/crypto";
import { Extractor } from "./base";

export class MStreamDayExtractor extends Extractor {
  readonly name = "moflix-stream.day";
  readonly mainUrl = "https://moflix-stream.day";

  async extract(link: string): Promise<Video> {
    const relative = link.replaceAll(this.mainUrl, "");
    const doc = await httpDoc(absoluteUrl(relative, this.mainUrl));
    const html = doc.html();

    const afterAdblocker = html.split("window.ADBLOCKER = false;\\n")[1];
    if (!afterAdblocker) throw new Error("Could not extract MStreamDayVideo");

    let encoded = afterAdblocker.split('");</script>')[0];
    encoded = encoded
      .replaceAll("\\u002b", "+")
      .replaceAll("\\u0027", "'")
      .replaceAll("\\u0022", '"')
      .replaceAll("\\/", "/")
      .replaceAll("\\\\", "\\")
      .replaceAll('\\"', '"');

    let decoded = aaDecode(encoded, true);
    if (!decoded.includes("window.svg")) {
      // El APK recurre a Rhino; el decodificador de este proyecto ya evalúa
      // las expresiones AAEncode, así que se reintenta sin el modo `alt`.
      decoded = aaDecode(encoded, false);
    }

    if (decoded.includes('window.svg={"stream":"')) {
      const stream = decoded.split('window.svg={"stream":"')[1].split('","hash')[0];
      return new Video({ source: this.sigDecode(stream) });
    }

    throw new Error("Could not extract MStreamDayVideo");
  }

  /** Equivale a MStreamDayExtractor.sigDecode. */
  private sigDecode(url: string): string {
    const sig = url.split("sig=")[1]?.split("&")[0];
    if (!sig) throw new Error("Could not extract MStreamDayVideo");

    let chars = "";
    for (let i = 0; i + 1 < sig.length; i += 2) {
      chars += String.fromCharCode(Number.parseInt(sig.slice(i, i + 2), 16) ^ 2);
    }

    let base64 = chars;
    const remainder = base64.length % 4;
    if (remainder === 2) base64 += "==";
    else if (remainder === 3) base64 += "=";

    const decoded = Buffer.from(base64, "base64").toString("utf8");
    const array = [...decoded.slice(0, Math.max(0, decoded.length - 5))].reverse();
    for (let i = 0; i + 1 < array.length; i += 2) {
      [array[i], array[i + 1]] = [array[i + 1], array[i]];
    }

    const replacement = array.join("").slice(0, Math.max(0, array.length - 5));
    return url.replaceAll(sig, replacement);
  }
}
