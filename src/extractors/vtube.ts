/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Vtube
 * ------------------------
 * Traducción de VtubeExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Descarga la página (timeouts de 30 s en el APK).
 *   2. Busca `sources: [{file:"…m3u8…"}]`; si no, `file:"…m3u8…"`.
 *   3. Devuelve el HLS con Referer/Origin del host del enlace.
 *
 * URL principal: https://vtbe.to
 */
import { Video } from "../models";
import { httpDoc } from "../core/http";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export class VtubeExtractor extends Extractor {
  readonly name = "Vtube";
  readonly mainUrl = "https://vtbe.to";
  readonly aliasUrls = ["https://vtube.to"];

  async extract(link: string): Promise<Video> {
    const doc = await httpDoc(link, { timeout: 30_000 });
    const html = doc.html();

    const source =
      matchGroup(html, /sources:\s*\[\s*\{file:"([^"]+\.m3u8[^"]*)"/) ??
      matchGroup(html, /file:"([^"]+\.m3u8[^"]*)"/);
    if (!source) throw new Error("Unable to extract Vtube source");

    let origin = "";
    try {
      const url = new URL(link);
      origin = `${url.protocol}//${url.host}`;
    } catch {
      origin = this.mainUrl;
    }

    return new Video({
      source,
      headers: {
        "Referer": `${origin}/`,
        "Origin": origin,
        "User-Agent": USER_AGENT,
      },
    });
  }
}
