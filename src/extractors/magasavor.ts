/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor MagaSavor
 * ----------------------------
 * Traducción de MagaSavorExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Descarga la página con Referer del host, Accept text/html y
 *      User-Agent de Chrome 91.
 *   2. Toma el JSON de `script[type=application/json]` o el bloque
 *      encontrado por `DecryptHelper.findEncodedRegex`.
 *   3. Lo descifra con decryptF7 y devuelve `source`.
 *
 * URL principal: https://magasavor.net
 */
import { Video } from "../models";
import { httpDoc } from "../core/http";
import { decryptF7, findEncodedRegex } from "../core/crypto";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36";

export class MagaSavorExtractor extends Extractor {
  readonly name = "MagaSavors";
  readonly mainUrl = "https://magasavor.net";

  async extract(link: string): Promise<Video> {
    const doc = await httpDoc(link, {
      headers: {
        "Referer": this.mainUrl,
        "Accept": "text/html",
        "User-Agent": USER_AGENT,
      },
    });

    const scriptJson = (doc("script[type=application/json]").first().html() ?? "").trim();
    const html = doc.html();

    const encoded = findEncodedRegex(html) ?? scriptJson;
    const decrypted = decryptF7(encoded);
    const source = typeof decrypted.source === "string" ? decrypted.source : "";

    return new Video({ source });
  }
}
