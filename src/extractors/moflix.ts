/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Moflix
 * -------------------------
 * Traducción de MoflixExtractor.java (v1.7.252). El APK obtiene `mainUrl`
 * de `MStreamProvider.getBaseUrl()` (fuera de esta carpeta) y sus métodos
 * principales quedaron como stubs `Method not decompiled`; se expone un
 * error explícito y se usa el alias conocido como base.
 *
 * URL principal: https://moflix-stream.xyz
 */
import { Video } from "../models";
import { Extractor } from "./base";

export class MoflixExtractor extends Extractor {
  readonly name = "Moflix";
  readonly mainUrl = "https://moflix-stream.xyz";
  readonly aliasUrls = ["https://moflix-stream.xyz"];

  async extract(): Promise<Video> {
    throw new Error("Moflix: jadx no pudo descompilar extract()/servers()");
  }
}
