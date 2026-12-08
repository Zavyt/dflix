/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor YourUpload
 * -----------------------------
 * Traducción de YourUploadExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Quita la URL principal del enlace y pide la ruta (Retrofit/Jsoup).
 *   2. Toma el `<script>` que contiene `jwplayerOptions`.
 *   3. Busca `file: '…m3u8|mp4'` (comillas simples) y devuelve el vídeo.
 *
 * URL principal: https://www.yourupload.com
 */
import { Video } from "../models";
import { absoluteUrl, httpDoc } from "../core/http";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/116.0.0.0 Safari/537.36";

export class YourUploadExtractor extends Extractor {
  readonly name = "YourUpload";
  readonly mainUrl = "https://www.yourupload.com";
  readonly aliasUrls = ["https://www.yucache.net"];

  async extract(link: string): Promise<Video> {
    const relative = link.replaceAll(this.mainUrl, "");
    const doc = await httpDoc(absoluteUrl(relative, this.mainUrl));

    // Equivale a `script:containsData(jwplayerOptions)`: Cheerio no tiene
    // :containsData, así que se filtra por el contenido del script.
    let html = "";
    doc("script").each((_, element) => {
      const data = doc(element).html() ?? "";
      if (data.includes("jwplayerOptions")) html = data;
    });

    const source =
      matchGroup(html, /file:\s*'([^']+\.(?:m3u8|mp4))'/) ?? "";

    return new Video({
      source,
      headers: {
        "Referer": this.mainUrl,
        "User-Agent": USER_AGENT,
      },
    });
  }
}
