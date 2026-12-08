/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Vidoza
 * -------------------------
 * Traducción de VidozaExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Quita la URL principal del enlace y pide la ruta resultante
 *      (Retrofit con base https://vidoza.net y @Url).
 *   2. Parsea el HTML como Jsoup y toma `source[src]`.
 *   3. Devuelve el vídeo sin cabeceras ni tipo explícitos.
 *
 * URL principal: https://vidoza.net
 */
import { Video } from "../models";
import { absoluteUrl, httpDoc } from "../core/http";
import { Extractor } from "./base";

export class VidozaExtractor extends Extractor {
  readonly name = "Vidoza";
  readonly mainUrl = "https://vidoza.net";
  readonly aliasUrls = ["https://videzz.net"];

  async extract(link: string): Promise<Video> {
    // Kotlin String.replace elimina todas las apariciones; Retrofit resuelve
    // la ruta (o la URL absoluta del alias) contra la base.
    const relative = link.replaceAll(this.mainUrl, "");
    const doc = await httpDoc(absoluteUrl(relative, this.mainUrl));

    const source = doc("source").attr("src");
    if (!source) throw new Error("Vidoza: no se encontró source[src]");

    return new Video({ source });
  }
}
