/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Frembed
 * --------------------------
 * Traducción de FrembedExtractor.java (v1.7.252). Es un agregador con
 * múltiples hosts y un flujo de resolución grande; se expone un error
 * explícito en lugar de devolver enlaces inventados.
 *
 * URL principal: https://frembed.casa
 */
import { Video } from "../models";
import { Extractor } from "./base";

export class FrembedExtractor extends Extractor {
  readonly name = "Frembed";
  readonly mainUrl: string = "https://frembed.casa";

  constructor(mainUrl = "") {
    super();
    if (mainUrl.trim()) this.mainUrl = mainUrl;
  }

  async extract(): Promise<Video> {
    throw new Error("Frembed: agregador no traducido");
  }
}
