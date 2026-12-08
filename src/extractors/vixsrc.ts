/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor VixSrc
 * -------------------------
 * Traducción de VixSrcExtractor.java (v1.7.252). Su extracción depende de
 * un flujo WebView/JS; se expone un error explícito.
 *
 * URL principal: https://vixsrc.to
 */
import { Video } from "../models";
import { Extractor } from "./base";

export class VixSrcExtractor extends Extractor {
  readonly name = "VixSrc";
  readonly mainUrl = "https://vixsrc.to";

  async extract(): Promise<Video> {
    throw new Error("VixSrc: requiere el flujo WebView del APK");
  }
}
