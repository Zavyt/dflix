/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Supervideo
 * -----------------------------
 * Traducción de SupervideoExtractor.java (v1.7.252). El método `extract`
 * quedó como stub `Method not decompiled` (329 unidades), por lo que se
 * expone un error explícito en lugar de inventar una fuente.
 *
 * URL principal: https://supervideo.cc
 */
import { Video } from "../models";
import { Extractor } from "./base";

export class SupervideoExtractor extends Extractor {
  readonly name = "Supervideo";
  readonly mainUrl = "https://supervideo.cc";

  async extract(): Promise<Video> {
    throw new Error(
      "Supervideo: jadx no pudo descompilar extract() (Method not decompiled)",
    );
  }
}
