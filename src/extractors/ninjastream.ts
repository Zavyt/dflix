/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor NinjaStream
 * ------------------------------
 * Traducción de NinjaStreamExtractor.java (v1.7.252). No añade lógica
 * propia: hereda el desempaquetado y la resolución de redirecciones de
 * GenericPackedSourceExtractor.
 *
 * URL principal: https://ninjastream (literal del APK; el host real se
 * reconoce por el dominio rotatorio).
 */
import { GenericPackedSourceExtractor } from "./generic-packed-source";

export class NinjaStreamExtractor extends GenericPackedSourceExtractor {
  readonly name = "NinjaStream";
  readonly mainUrl = "https://ninjastream";
  readonly rotatingDomain = [/(^|\.)ninjastream(\.|\/)/i];
}
