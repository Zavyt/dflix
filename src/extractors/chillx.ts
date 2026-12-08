/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Chillx
 * -------------------------
 * Traducción de ChillxExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Descarga la página con Referer del host.
 *   2. Toma la primera asignación `= '…'` (payload cifrado).
 *   3. Descarga las claves JSON de multi-keys y usa `chillx[0]`.
 *   4. Descifra con AES (AesHelper.cryptoAESHandler), limpia escapes y
 *      extrae `file` y los subtítulos captions.
 *
 * URL principal: https://chillx.top
 */
import { Subtitle, Video } from "../models";
import { httpDoc, httpJson } from "../core/http";
import { cryptoAesHandler } from "../core/crypto";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

const KEYS_URL = "https://raw.githubusercontent.com/Rowdy-Avocado/multi-keys/keys/index.html";

interface ChillxKeys {
  chillx: string[];
}

export class ChillxExtractor extends Extractor {
  readonly name: string = "Chillx";
  readonly mainUrl: string = "https://chillx.top";

  async extract(link: string): Promise<Video> {
    const doc = await httpDoc(link, { headers: { "referer": this.mainUrl } });
    const encrypted = matchGroup(doc.html(), /\s*=\s*'([^']+)/);
    if (!encrypted) throw new Error("Can't retrieve content");

    let keys: ChillxKeys;
    try {
      keys = await httpJson<ChillxKeys>(KEYS_URL);
    } catch (error) {
      throw new Error(`Can't retrieve keys: ${(error as Error).message}`, { cause: error });
    }
    const key = keys.chillx?.[0];
    if (!key) throw new Error("Chillx keys are empty");

    const decryptedRaw = cryptoAesHandler(encrypted, Buffer.from(key, "utf8"));
    if (!decryptedRaw) throw new Error("Failed to decrypt");
    const decrypted = decryptedRaw.replaceAll("\\n", "\n").replaceAll("\\", "");

    const source = matchGroup(decrypted, /"?file"?:\s*"([^"]+)/);
    if (!source) throw new Error("Can't retrieve source");

    const subtitles: Subtitle[] = [];
    for (const match of decrypted.matchAll(
      /\{"file":"([^"]+)","label":"([^"]+)","kind":"captions","default":\w+\}/g,
    )) {
      subtitles.push(new Subtitle({ label: match[2], file: match[1] }));
    }

    return new Video({
      source,
      subtitles,
      headers: { "Referer": this.mainUrl },
    });
  }
}

/** Variante del APK para player.jeansaispasplus.homes. */
export class JeanExtractor extends ChillxExtractor {
  readonly name: string = "Jean";
  readonly mainUrl: string = "https://player.jeansaispasplus.homes/";
}

/** Variante del APK para moviesapi.club. */
export class ChillxMoviesapiExtractor extends ChillxExtractor {
  readonly name: string = "Moviesapi";
  readonly mainUrl: string = "https://moviesapi.club/";
}
