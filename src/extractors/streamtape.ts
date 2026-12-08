/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Streamtape
 * -----------------------------
 * Traducción de StreamtapeExtractor.java (v1.7.252). El método `extract`
 * quedó como stub `Method not decompiled` (688 unidades), por lo que se
 * expone un error explícito en lugar de inventar una fuente.
 *
 * URL principal: https://streamtape.com
 */
import { Video } from "../models";
import { Extractor } from "./base";

export class StreamtapeExtractor extends Extractor {
  readonly name = "Streamtape";
  readonly mainUrl = "https://streamtape.com";
  readonly aliasUrls = ["https://streamta.site"];

  async extract(): Promise<Video> {
    throw new Error(
      "Streamtape: jadx no pudo descompilar extract() (Method not decompiled)",
    );
  }
}
