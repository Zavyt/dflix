/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Rabbitstream
 * -------------------------------
 * Traducción de RabbitstreamExtractor.java (v1.7.252). Incluye las
 * variantes Megacloud, Dokicloud y PremiumEmbeding del APK. El flujo de
 * claves/WebView no se reproduce aquí; se expone un error explícito.
 *
 * URL principal: https://rabbitstream.net
 */
import { Video } from "../models";
import { Extractor } from "./base";

export class RabbitstreamExtractor extends Extractor {
  readonly name: string = "Rabbitstream";
  readonly mainUrl: string = "https://rabbitstream.net";
  readonly aliasUrls = ["https://videostr.net"];

  async extract(): Promise<Video> {
    throw new Error("Rabbitstream: flujo de claves/WebView no traducido");
  }
}

export class MegacloudExtractor extends RabbitstreamExtractor {
  readonly name = "Megacloud";
  readonly mainUrl = "https://megacloud.blog";
}

export class DokicloudExtractor extends RabbitstreamExtractor {
  readonly name = "Dokicloud";
  readonly mainUrl = "https://dokicloud.one";
}

export class PremiumEmbedingExtractor extends RabbitstreamExtractor {
  readonly name = "PremiumEmbeding";
  readonly mainUrl = "https://premiumembeding.cloud";
}
