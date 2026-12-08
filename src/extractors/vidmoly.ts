/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor VidMoLy
 * --------------------------
 * Traducción de VidMoLyExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Cambia `.me/` por `.to/` en el enlace.
 *   2. Descarga la página desde vidmoly.to con Referer de ese host,
 *      Accept text/html y User-Agent de Chrome 91.
 *   3. Busca `sources: [{ file: "…" }]`.
 *
 * URL principal: https://vidmoly.me/
 */
import { Video } from "../models";
import { httpDoc } from "../core/http";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36";

const REDIRECT_URL = "https://vidmoly.to/";

export class VidMoLyExtractor extends Extractor {
  readonly name = "VidMoLy";
  readonly mainUrl: string = "https://vidmoly.me/";
  readonly aliasUrls = ["https://vidmoly.net", "https://vidmoly.org"];

  async extract(link: string): Promise<Video> {
    const target = link.replaceAll(".me/", ".to/");
    const doc = await httpDoc(target, {
      headers: {
        "Referer": REDIRECT_URL,
        "Accept": "text/html",
        "User-Agent": USER_AGENT,
      },
    });

    const source = matchGroup(
      doc.html(),
      /sources:\s*\[\{\s*file:\s*['"]([^'"]+)['"]\s*\}\]/,
    );
    if (!source) throw new Error("Could not find HLS source in the webpage");

    return new Video({
      source,
      headers: {
        "Referer": REDIRECT_URL,
        "User-Agent": USER_AGENT,
      },
    });
  }
}

/** Variante del APK para vidmoly.to. */
export class VidMoLyToDomainExtractor extends VidMoLyExtractor {
  readonly mainUrl: string = "https://vidmoly.to/";
}
