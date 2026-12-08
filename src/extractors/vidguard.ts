/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor VidGuard
 * ---------------------------
 * Traducción de VidGuardExtractor.java (v1.7.252). El método `extract`
 * quedó como stub `Method not decompiled` (234 unidades), por lo que se
 * expone un error explícito en lugar de inventar una fuente.
 *
 * URL principal: https://vidguard.to
 */
import { Video } from "../models";
import { Extractor } from "./base";

export class VidGuardExtractor extends Extractor {
  readonly name = "VidGuard";
  readonly mainUrl = "https://vidguard.to";
  readonly aliasUrls = [
    "vembed.net",
    "bembed.cc",
    "vgfplay.com",
    "listeamed.net",
    "vidguard.to",
  ];

  async extract(): Promise<Video> {
    throw new Error(
      "VidGuard: jadx no pudo descompilar extract() (Method not decompiled)",
    );
  }
}
