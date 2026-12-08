/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor VideoSibNet
 * ------------------------------
 * Traducción de VideoSibNetExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Descarga la página con Referer del host, Accept text/html y
 *      User-Agent de Chrome 91.
 *   2. Busca en los `<script>` el bloque `player.src` y extrae `src: "…"`.
 *   3. Si la ruta es relativa, le antepone la URL principal.
 *
 * URL principal: https://video.sibnet.ru/
 */
import { Video } from "../models";
import { httpDoc } from "../core/http";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36";

export class VideoSibNetExtractor extends Extractor {
  readonly name = "VideoSibNet";
  readonly mainUrl = "https://video.sibnet.ru/";

  async extract(link: string): Promise<Video> {
    const doc = await httpDoc(link, {
      headers: {
        "Referer": this.mainUrl,
        "Accept": "text/html",
        "User-Agent": USER_AGENT,
      },
    });

    let source: string | null = null;
    for (const script of doc("script").toArray()) {
      const html = doc(script).html() ?? "";
      if (html.includes("player.src")) {
        source = matchGroup(html, /src:\s*"([^"]+)"/);
        if (source) break;
      }
    }

    if (!source) throw new Error("Could not find video source in the webpage");
    if (source.startsWith("/")) source = this.mainUrl.replace(/\/+$/, "") + source;

    return new Video({
      source,
      headers: {
        "Referer": this.mainUrl,
        "User-Agent": USER_AGENT,
      },
    });
  }
}
