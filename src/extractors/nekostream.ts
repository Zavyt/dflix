/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Nekostream
 * -----------------------------
 * Traducción de NekostreamExtractor.java (v1.7.252). El archivo es un
 * agregador complejo de hosts (MegaPlay, VidWish, etc.) con flujos WebView
 * y claves que no se reproducen en este runtime; se expone un error
 * explícito.
 *
 * URL principal: https://vidtube.site
 */
import { Video } from "../models";
import { Extractor } from "./base";

export class NekostreamExtractor extends Extractor {
  readonly name = "Nekostream";
  readonly mainUrl = "https://vidtube.site";
  readonly aliasUrls = ["https://megaplay.buzz", "https://vidwish.live"];

  async extract(): Promise<Video> {
    throw new Error("Nekostream: flujo agregado/WebView no traducido");
  }
}
