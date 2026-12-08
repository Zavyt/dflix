/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor GxPlayer
 * ---------------------------
 * Traducción de GxPlayerExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Descarga la página con User-Agent de Chrome 120 y Referer del host.
 *   2. Busca el `<script>` que contiene `var video =` y extrae id, uid,
 *      md5 y status.
 *   3. Compone `/m3u8/<uid>/<md5>/master.txt?s=1&id=<id>&cache=<status>`.
 *
 * URL principal: https://watch.gxplayer.xyz
 */
import { Video } from "../models";
import { httpDoc } from "../core/http";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

export class GxPlayerExtractor extends Extractor {
  readonly name = "GxPlayer";
  readonly mainUrl = "https://watch.gxplayer.xyz";

  async extract(link: string): Promise<Video> {
    const doc = await httpDoc(link, {
      headers: {
        "User-Agent": USER_AGENT,
        "Referer": this.mainUrl,
      },
    });

    let script: string | null = null;
    for (const element of doc("script").toArray()) {
      const html = doc(element).html() ?? "";
      if (html.includes("var video =")) {
        script = html;
        break;
      }
    }
    if (!script) throw new Error("Video script not found");

    const id = matchGroup(script, /"id":"([^"]+)"/) ?? "";
    const uid = matchGroup(script, /"uid":"([^"]+)"/) ?? "";
    const md5 = matchGroup(script, /"md5":"([^"]+)"/) ?? "";
    const status = matchGroup(script, /"status":"([^"]+)"/) ?? "";

    if (!uid || !md5 || !id) {
      throw new Error("Could not extract video parameters");
    }

    const source =
      `${this.mainUrl}/m3u8/${uid}/${md5}/master.txt` +
      `?s=1&id=${id}&cache=${status}`;

    return new Video({
      source,
      type: "hls",
      headers: {
        "User-Agent": USER_AGENT,
        "Referer": this.mainUrl,
      },
    });
  }
}
