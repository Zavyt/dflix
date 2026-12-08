/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor ApiVoirFilm
 * ------------------------------
 * Traducción de ApiVoirFilmExtractor.java (v1.7.252).
 *
 * Este extractor no resuelve un vídeo: su `extract` lanza "None" y el APK
 * usa `expand()` para listar los servidores de `div.top ul.content > li`.
 * Se traduce `expand` como ayuda y `extract` conserva el error explícito.
 *
 * URL principal: https://api.voirfilm.cam
 */
import { Video, VideoServer } from "../models";
import { DEFAULT_USER_AGENT, httpDoc } from "../core/http";
import { Extractor } from "./base";

export class ApiVoirFilmExtractor extends Extractor {
  readonly name = "ApiVoirFilm";
  readonly mainUrl = "https://api.voirfilm.cam";
  readonly aliasUrls = ["https://api.voirfilm."];

  /** Equivale a ApiVoirFilmExtractor.expand. */
  async expand(
    link: string,
    referer = this.mainUrl,
    prefix = "",
  ): Promise<VideoServer[]> {
    const doc = await httpDoc(link, {
      headers: {
        "Referer": referer,
        "User-agent": DEFAULT_USER_AGENT,
      },
    });

    const servers: VideoServer[] = [];
    let index = 0;
    doc("div.top ul.content > li").each((_, element) => {
      const dataUrl = doc(element).attr("data-url") ?? "";
      if (dataUrl.length > 0) {
        const text = doc(element).text() || `Server${index}`;
        servers.push(
          new VideoServer({
            id: `${this.name}_${index}`,
            name: prefix + text,
            src: dataUrl,
          }),
        );
      }
      index++;
    });
    return servers;
  }

  async extract(): Promise<Video> {
    throw new Error('ApiVoirFilm: el APK no implementa extract (lanza "None")');
  }
}
