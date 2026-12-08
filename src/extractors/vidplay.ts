/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Vidplay
 * --------------------------
 * Traducción de VidplayExtractor.java (v1.7.252). El archivo contiene
 * variantes (MyCloud, VidplayOnline) y un flujo de claves que no se pudo
 * reproducir en este runtime; se expone un error explícito.
 *
 * URL principal: https://vidplay.site
 */
import { Video } from "../models";
import { Extractor } from "./base";

export class VidplayExtractor extends Extractor {
  readonly name = "Vidplay";
  readonly mainUrl = "https://vidplay.site";

  async extract(): Promise<Video> {
    throw new Error("Vidplay: flujo de claves no traducido");
  }
}
