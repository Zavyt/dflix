/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Vixcloud
 * ---------------------------
 * Traducción de VixcloudExtractor.java (v1.7.252). Su extracción depende de
 * un flujo JS/iframe que no se puede reproducir sin el runtime WebView; se
 * expone un error explícito.
 *
 * URL principal: https://vixcloud.co/
 */
import { Video } from "../models";
import { Extractor } from "./base";

export class VixcloudExtractor extends Extractor {
  readonly name = "vixcloud";
  readonly mainUrl = "https://vixcloud.co/";

  async extract(): Promise<Video> {
    throw new Error("Vixcloud: requiere el flujo WebView del APK");
  }
}
