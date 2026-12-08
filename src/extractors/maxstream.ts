/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Maxstream
 * ----------------------------
 * Traducción de MaxstreamExtractor.java (v1.7.252). Los métodos internos
 * `extractInternal` y `extractFromCastv` quedaron como stubs `Method not
 * decompiled`, por lo que se expone un error explícito.
 *
 * URL principal: https://maxstream.video
 */
import { Video } from "../models";
import { Extractor } from "./base";

export class MaxstreamExtractor extends Extractor {
  readonly name = "Maxstream";
  readonly mainUrl = "https://maxstream.video";

  async extract(): Promise<Video> {
    throw new Error(
      "Maxstream: jadx no pudo descompilar extractInternal()/extractFromCastv()",
    );
  }
}
