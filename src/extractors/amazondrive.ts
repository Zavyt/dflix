/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor AmazonDrive
 * ------------------------------
 * Traducción de AmazonDriveExtractor.java (v1.7.252). El método `extract`
 * quedó como stub `Method not decompiled` (375 unidades), por lo que se
 * expone un error explícito en lugar de inventar una fuente.
 *
 * URL principal: https://www.amazon.com
 */
import { Video } from "../models";
import { Extractor } from "./base";

export class AmazonDriveExtractor extends Extractor {
  readonly name = "AmazonDrive";
  readonly mainUrl = "https://www.amazon.com";

  async extract(): Promise<Video> {
    throw new Error(
      "AmazonDrive: jadx no pudo descompilar extract() (Method not decompiled)",
    );
  }
}
