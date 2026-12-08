/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor BigWarp
 * --------------------------
 * Traducción de BigWarpExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Quita la URL principal del enlace y pide la ruta (Retrofit/Jsoup).
 *   2. Recorre `script[type=text/javascript]` buscando jwplayer/sources/file.
 *   3. Devuelve el MP4 con User-Agent y Referer del APK.
 *
 * El Java usaba `UnJourUnFilmProvider.USER_AGENT`, un provider que no forma
 * parte de esta carpeta; se usa el User-Agent de navegador compartido del
 * proyecto. El APK hacía `String.valueOf` sobre un posible null; aquí se
 * lanza un error explícito para no devolver la cadena "null".
 *
 * URL principal: https://bigwarp.cc/
 */
import { Video } from "../models";
import { absoluteUrl, DEFAULT_USER_AGENT, httpDoc } from "../core/http";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

export class BigWarpExtractor extends Extractor {
  readonly name = "BigWarp (VLC only)";
  readonly mainUrl = "https://bigwarp.cc/";
  readonly aliasUrls = ["https://bigwarp.io", "https://bigwarp.pro"];

  async extract(link: string): Promise<Video> {
    const relative = link.replaceAll(this.mainUrl, "");
    const doc = await httpDoc(absoluteUrl(relative, this.mainUrl));

    let source: string | null = null;
    for (const script of doc("script[type=text/javascript]").toArray()) {
      const data = doc(script).html() ?? "";
      if (
        data.includes("jwplayer") &&
        data.includes("sources") &&
        data.includes("file")
      ) {
        source = matchGroup(data, /file\s*:\s*["']([^"']+)["']/);
        if (source) break;
      }
    }

    if (!source) throw new Error("BigWarp: can't retrieve source");

    return new Video({
      source,
      type: "mp4",
      headers: {
        "User-Agent": DEFAULT_USER_AGENT,
        "Referer": this.mainUrl,
      },
    });
  }
}
