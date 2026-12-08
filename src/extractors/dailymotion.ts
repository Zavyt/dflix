/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Dailymotion
 * ------------------------------
 * Traducción de DailymotionExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Extrae el id de vídeo del último segmento del enlace.
 *   2. Consulta el JSON del player en geo.dailymotion.com con parámetros
 *      aleatorios (`dmV1st`, `dmViewId`) y de tiempo (`dmTs`).
 *   3. Devuelve `qualities.auto[0].url` con Referer del player.
 *
 * URL principal: https://www.dailymotion.com
 */
import { Video } from "../models";
import { httpJson, withQuery } from "../core/http";
import { matchGroup, substringAfter, substringAfterLast } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36";

const PLAYER_REFERER = "https://geo.dailymotion.com/player/xtv3w.html?";

interface DailymotionResponse {
  qualities?: {
    auto?: Array<{ url?: string | null }> | null;
  } | null;
}

/** Caracteres de `dmViewId`: rango a-z más 0-9, como el APK. */
function randomViewId(): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  let result = "";
  for (let i = 0; i < 19; i++) {
    result += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return result;
}

export class DailymotionExtractor extends Extractor {
  readonly name = "Dailymotion";
  readonly mainUrl = "https://www.dailymotion.com";
  readonly aliasUrls = ["https://geo.dailymotion.com"];

  async extract(link: string): Promise<Video> {
    const videoId = substringAfter(substringAfterLast(link, "/"), "video=");
    const baseUrl = this.aliasUrls[0];

    let locale = "en";
    try {
      locale = Intl.DateTimeFormat().resolvedOptions().locale.split("-")[0] || "en";
    } catch {
      locale = "en";
    }

    const url = withQuery(`${baseUrl}/video/${videoId}.json`, {
      legacy: "true",
      "player-id": "xtv3w",
      "is_native_app": "0",
      "app": "com.dailymotion.neon",
      "client_type": "website",
      "section_type": "player",
      "component_style": "_",
      "parallelCalls": "1",
      "locale": locale,
      "dmV1st": crypto.randomUUID(),
      "dmTs": String(Math.floor(Date.now() / 1000)),
      "dmViewId": randomViewId(),
    });

    const data = await httpJson<DailymotionResponse>(url, {
      headers: {
        "User-Agent": USER_AGENT,
        "Referer": PLAYER_REFERER,
      },
    });

    const source = data.qualities?.auto?.[0]?.url;
    if (!source) throw new Error("Manifest URL not found");

    return new Video({
      source,
      headers: { "Referer": baseUrl },
    });
  }
}
