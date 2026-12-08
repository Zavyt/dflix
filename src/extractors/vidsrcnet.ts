/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Vidsrc.net
 * -----------------------------
 * Traducción de VidsrcNetExtractor.java (v1.7.252). El método `extract`
 * depende de varios descifradores (`o2VSUnjnZl`, `Oi3v1dAlaM`, …) que no
 * están incluidos en esta carpeta; se expone un error explícito en lugar
 * de devolver una URL inventada.
 *
 * URL principal: https://vidsrc-embed.ru
 */
import { Video } from "../models";
import { Extractor } from "./base";

export class VidsrcNetExtractor extends Extractor {
  readonly name = "Vidsrc.net";
  readonly mainUrl = "https://vidsrc-embed.ru";
  readonly aliasUrls = ["https://vsembed.ru"];

  async extract(): Promise<Video> {
    throw new Error(
      "Vidsrc.net: requiere los descifradores del APK que no están en streamflix/extractors",
    );
  }
}
