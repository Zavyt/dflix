/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Uch
 * ----------------------
 * Traducción de UchExtractor.java (v1.7.252). No añade lógica propia:
 * hereda el desempaquetado y la resolución de redirecciones de
 * GenericPackedSourceExtractor.
 *
 * URL principal: https://uch (literal del APK; el host real se reconoce
 * por el dominio rotatorio).
 */
import { GenericPackedSourceExtractor } from "./generic-packed-source";

export class UchExtractor extends GenericPackedSourceExtractor {
  readonly name = "Uch";
  readonly mainUrl = "https://uch";
  readonly rotatingDomain = [/(^|\.)uch(\.|\/)/i];
}
