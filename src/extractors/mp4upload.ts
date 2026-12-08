/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Mp4Upload
 * ---------------------------
 * Traducción de Mp4UploadExtractor.java: no añade lógica propia; usa la
 * desofuscación de GenericPackedSourceExtractor.
 *
 * URL principal: https://mp4upload.com
 */
import { GenericPackedSourceExtractor } from "./generic-packed-source";

export class Mp4UploadExtractor extends GenericPackedSourceExtractor {
  readonly name = "Mp4Upload";
  readonly mainUrl = "https://mp4upload.com";
  readonly aliasUrls = ["https://www.mp4upload.com"];
}
