/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Vidsonic
 * ---------------------------
 * Traducción de VidsonicExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Descarga la página con User-Agent de Chrome 122.
 *   2. Busca una cadena hexadecimal larga (con `|` opcionales).
 *   3. Quita los `|`, convierte cada par hex en un carácter y la invierte.
 *   4. Devuelve la URL resultante con Referer/Origin del host.
 *
 * URL principal: https://vidsonic.net
 */
import { Video } from "../models";
import { httpDoc } from "../core/http";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";

export class VidsonicExtractor extends Extractor {
  readonly name = "Vidsonic";
  readonly mainUrl = "https://vidsonic.net";

  async extract(link: string): Promise<Video> {
    const doc = await httpDoc(link, { headers: { "User-Agent": USER_AGENT } });

    const encoded = matchGroup(
      doc.html(),
      /const\s+\w+\s*=\s*'([a-fA-F0-9|]{50,})';/,
    );
    if (!encoded) {
      throw new Error("Could not find the encoded m3u8 string in Vidsonic HTML");
    }

    const hex = encoded.replaceAll("|", "");
    let decoded = "";
    for (let i = 0; i + 1 < hex.length; i += 2) {
      decoded += String.fromCharCode(Number.parseInt(hex.slice(i, i + 2), 16));
    }

    return new Video({
      source: [...decoded].reverse().join(""),
      headers: {
        "Referer": this.mainUrl,
        "Origin": this.mainUrl,
      },
    });
  }
}
