/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Streamlare
 * ----------------------------
 * Traducción de StreamlareExtractor.java. Reutiliza el desempaquetado
 * genérico y conserva el mensaje de error del APK cuando el dominio
 * actual está aparcado (ParkLogic).
 *
 * URL principal: https://streamlare.com
 */
import { Video } from "../models";
import { GenericPackedSourceExtractor } from "./generic-packed-source";

export class StreamlareExtractor extends GenericPackedSourceExtractor {
  readonly name = "Streamlare";
  readonly mainUrl = "https://streamlare.com";

  async extract(link: string): Promise<Video> {
    try {
      return await super.extract(link);
    } catch (error) {
      throw new Error(
        "Streamlare did not return a player page. The current domain is served by ParkLogic parking.",
        { cause: error },
      );
    }
  }
}
