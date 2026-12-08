/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor OnRegardeOu
 * ------------------------------
 * Traducción de OnRegardeOuExtractor.java (v1.7.252).
 *
 * Este extractor no resuelve vídeos: su `extract` lanza "Use expand()
 * instead". `expand()` lee `const videoData={…}` del HTML y devuelve los
 * servidores de la lista `servers`.
 *
 * URL principal: https://onregardeou.site
 */
import { Video, VideoServer } from "../models";
import { httpDoc } from "../core/http";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

interface OnRegardeOuData {
  servers?: Array<{ name?: string; url?: string }> | null;
}

export class OnRegardeOuExtractor extends Extractor {
  readonly name = "OnRegardeOu";
  readonly mainUrl = "https://onregardeou.site";

  async expand(link: string, referer = this.mainUrl, prefix = ""): Promise<VideoServer[]> {
    const doc = await httpDoc(link, {
      headers: {
        "Referer": referer,
        "User-agent": "Mozilla/5.0",
      },
    });

    let script: string | null = null;
    for (const element of doc("script").toArray()) {
      const html = doc(element).html() ?? "";
      if (html.includes("videoData")) {
        script = html;
        break;
      }
    }
    if (!script) return [];

    const json = matchGroup(script, /const videoData=([\s\S]*?)\};/)?.concat("}");
    if (!json) return [];

    try {
      const data = JSON.parse(json) as OnRegardeOuData;
      const servers: VideoServer[] = [];
      (data.servers ?? []).forEach((server, index) => {
        const name = prefix + (server.name || `Server${index}`);
        const src = (server.url ?? "").replaceAll("\\/", "/");
        if (src.length > 0) {
          servers.push(new VideoServer({ id: `${this.name}_${index}`, name, src }));
        }
      });
      return servers;
    } catch {
      return [];
    }
  }

  async extract(): Promise<Video> {
    throw new Error("OnRegardeOu: usa expand() en lugar de extract()");
  }
}
