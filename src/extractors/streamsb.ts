/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor StreamSB
 * ---------------------------
 * Traducción de StreamSBExtractor.java (v1.7.252). Reutiliza el
 * desempaquetado genérico y conserva el mensaje de error del APK cuando
 * el dominio actual redirige a páginas aparcadas o de publicidad.
 *
 * URL principal: https://streamsb.net
 */
import { Video } from "../models";
import { GenericPackedSourceExtractor } from "./generic-packed-source";

export class StreamSBExtractor extends GenericPackedSourceExtractor {
  readonly name = "StreamSB";
  readonly mainUrl = "https://streamsb.net";
  readonly aliasUrls = [
    "https://sbembed.com",
    "https://sbplay.org",
    "https://sbrapid.com",
    "https://sbvideo.net",
    "https://ssbstream.net",
    "https://streamsss.net",
  ];

  async extract(link: string): Promise<Video> {
    try {
      return await super.extract(link);
    } catch (error) {
      throw new Error(
        "StreamSB did not return a player page. The current domain redirects to parked/ad content.",
        { cause: error },
      );
    }
  }
}
