/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Vidsrc.to
 * ----------------------------
 * Traducción de VidsrcToExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Descarga el embed y toma `ul.episodes li a[data-id]`.
 *   2. Carga las claves de vidsrc-keys y genera el token con RC4 + base64
 *      URL-safe (`encode`).
 *   3. Consulta `/ajax/embed/episode/<id>/sources`, resuelve cada
 *      `/ajax/embed/source/<id>`, descifra la URL con `decryptUrl` (RC4)
 *      y añade los subtítulos del endpoint.
 *
 * El helper `extract$video$1` del APK quedó como stub; aquí se reproduce el
 * flujo que implican los endpoints y las funciones públicas del archivo.
 *
 * URL principal: https://vidsrc.to
 */
import { Subtitle, Video } from "../models";
import { httpDoc, httpJson, withQuery } from "../core/http";
import { retry } from "../core/utils";
import { getProviderLanguage } from "../core/preferences";
import { Extractor } from "./base";

const KEYS_URL = "https://raw.githubusercontent.com/Ciarands/vidsrc-keys/main/keys.json";

interface Keys {
  encrypt?: string[] | null;
  decrypt?: string[] | null;
}

interface EpisodeSources {
  status?: number;
  result?: Array<{ id?: string; title?: string }> | null;
}

interface EmbedSource {
  status?: number;
  result?: { url?: string } | null;
}

function rc4(key: string, data: Uint8Array): Buffer {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;

  const keyBytes = Buffer.from(key, "utf8");
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + s[i] + keyBytes[i % keyBytes.length]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
  }

  const output = Buffer.alloc(data.length);
  let i = 0;
  j = 0;
  for (let k = 0; k < data.length; k++) {
    i = (i + 1) & 255;
    j = (j + s[i]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
    output[k] = data[k] ^ s[(s[i] + s[j]) & 255];
  }
  return output;
}

export class VidsrcToExtractor extends Extractor {
  readonly name = "Vidsrc.to";
  readonly mainUrl = "https://vidsrc.to";

  async extract(link: string): Promise<Video> {
    const doc = await httpDoc(link);
    const mediaId = doc("ul.episodes li a").first().attr("data-id");
    if (!mediaId) throw new Error("Can't retrieve media ID");

    const keys = await httpJson<Keys>(KEYS_URL);
    const encryptKey = keys.encrypt?.[0];
    const decryptKey = keys.decrypt?.[0];
    if (!encryptKey || !decryptKey) throw new Error("Can't retrieve vidsrc keys");

    const token = this.encode(encryptKey, mediaId);
    const sources = await httpJson<EpisodeSources>(
      withQuery(`${this.mainUrl}/ajax/embed/episode/${mediaId}/sources`, { token }),
    );
    const list = sources.result;
    if (!list) throw new Error("Can't retrieve sources");

    let video: Video;
    try {
      video = await retry(list.length, async (index) => {
        const source = list[index];
        if (!source?.id) throw new Error("Vidsrc.to: source without id");

        const embedded = await httpJson<EmbedSource>(
          withQuery(`${this.mainUrl}/ajax/embed/source/${source.id}`, { token }),
        );
        const encrypted = embedded.result?.url ?? "";
        if (!encrypted) throw new Error("Vidsrc.to: empty encrypted source");

        const sourceUrl = this.decryptUrl(decryptKey, encrypted);
        if (!sourceUrl) throw new Error("Vidsrc.to: can't decrypt source");
        return new Video({ source: sourceUrl });
      });
    } catch {
      throw new Error("Can't retrieve video from sources");
    }

    try {
      const subtitles = await httpJson<Array<{ label?: string; file?: string }>>(
        `${this.mainUrl}/ajax/embed/episode/${mediaId}/subtitles`,
      );
      const preferred = getProviderLanguage().toLowerCase();
      let usedDefault = false;
      const mapped = subtitles.map((subtitle) => {
        const label = subtitle.label ?? "";
        let isDefault = false;
        if (
          !usedDefault &&
          preferred.length > 0 &&
          preferred !== "en" &&
          label.toLowerCase().includes(preferred)
        ) {
          usedDefault = true;
          isDefault = true;
        }
        return new Subtitle({ label, file: subtitle.file ?? "", default: isDefault });
      });
      return video.copy({ subtitles: mapped });
    } catch {
      // El APK deja el vídeo sin subtítulos si el endpoint falla.
      return video;
    }
  }

  private decryptUrl(key: string, encrypted: string): string | null {
    try {
      const bytes = Buffer.from(encrypted, "base64url");
      const decrypted = rc4(key, bytes).toString("utf8");
      return decodeURIComponent(decrypted);
    } catch {
      return null;
    }
  }

  private encode(key: string, value: string): string {
    return rc4(key, Buffer.from(value, "utf8"))
      .toString("base64")
      .replaceAll("/", "_")
      .replaceAll("+", "-");
  }
}
