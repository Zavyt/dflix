/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Okru
 * -----------------------
 * Traducción de OkruExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Descarga la página con User-Agent de Chrome 115.
 *   2. Lee `div[data-options]` y su JSON `flashvars.metadata.videos`.
 *   3. Conserva las URLs https, invierte la lista y usa la primera.
 *
 * URL principal: https://ok.ru
 */
import { Video } from "../models";
import { httpDoc } from "../core/http";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36";

interface OkruOptions {
  flashvars?: {
    metadata?: {
      videos?: Array<{ url?: string; name?: string }> | null;
    } | null;
  } | null;
}

export class OkruExtractor extends Extractor {
  readonly name = "Okru";
  readonly mainUrl = "https://ok.ru";

  async extract(link: string): Promise<Video> {
    const doc = await httpDoc(link, { headers: { "User-Agent": USER_AGENT } });

    const options = doc("div[data-options]").first().attr("data-options");
    if (!options) throw new Error("No se encontró 'data-options' en la página de Ok.ru");

    let videos: Array<{ url?: string }> | null | undefined;
    try {
      const data = JSON.parse(options) as OkruOptions;
      videos = data.flashvars?.metadata?.videos;
    } catch (error) {
      throw new Error(`No se pudo leer el JSON de Ok.ru: ${(error as Error).message}`, { cause: error });
    }

    if (!videos) {
      throw new Error("No se encontraron videos válidos en el JSON de Ok.ru");
    }

    const valid = videos
      .filter((video) => (video.url ?? "").startsWith("https://"))
      .reverse();
    if (valid.length === 0) {
      throw new Error("No se encontraron videos válidos en el JSON de Ok.ru");
    }

    return new Video({
      source: valid[0].url!,
      headers: {
        "Referer": this.mainUrl,
        "User-Agent": USER_AGENT,
      },
    });
  }
}
