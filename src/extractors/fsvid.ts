/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor FSVid
 * ------------------------
 * Traducción de FsvidExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Descarga la página con User-Agent de Chrome 121 y Referer del host.
 *   2. Recorta y desofusca el bloque `eval(function(p,a,c,k,e,d)…`.
 *   3. Busca un `src: "…"` directo; si no, descifra la función
 *      `(function(s){…})("<base64>")` con los parámetros del propio script.
 *
 * URL principal: https://fsvid.lol
 */
import { Video } from "../models";
import { httpOk } from "../core/http";
import { JsUnpacker } from "../core/js-unpacker";
import { matchGroup, substringAfter, substringBefore } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36";

export class FsvidExtractor extends Extractor {
  readonly name = "FSVid";
  readonly mainUrl = "https://fsvid.lol";

  async extract(link: string): Promise<Video> {
    const response = await httpOk(link, {
      headers: {
        "User-Agent": USER_AGENT,
        "Referer": `${this.mainUrl}/`,
      },
    });

    const packed =
      "eval(function(p,a,c,k,e,d)" +
      substringBefore(substringAfter(response.body, "eval(function(p,a,c,k,e,d)"), "</script>");
    if (!packed.startsWith("eval")) throw new Error("Packed JS not found");

    const unpacked = new JsUnpacker(packed).unpack();
    if (!unpacked) throw new Error("Unpack failed");

    let source = matchGroup(unpacked, /src\s*:\s*["'](https?:\/\/[^"']+)["']/);
    if (!source) {
      const patterns = [
        /sources:\s*\[\s*\{\s*src\s*:\s*\((function\(s\)\{.*?\})\)\s*\(\s*["']([A-Za-z0-9+/=]+)["']/s,
        /\((function\(s\)\{.*?\})\)\s*\(\s*["']([A-Za-z0-9+/=]+)["']/s,
      ];
      for (const pattern of patterns) {
        const fnCode = matchGroup(unpacked, pattern, 1);
        const payload = matchGroup(unpacked, pattern, 2);
        if (fnCode && payload) {
          const decrypted = this.decryptSource(fnCode, payload, link);
          if (decrypted) source = decrypted;
          break;
        }
      }
    }

    if (!source) throw new Error("Stream URL not found");

    return new Video({
      source,
      headers: {
        "User-Agent": USER_AGENT,
        "Referer": `${this.mainUrl}/`,
      },
    });
  }

  /** Equivale a FsvidExtractor.decryptSource. */
  private decryptSource(fnCode: string, payload: string, link: string): string {
    try {
      const host = new URL(link).host;
      let hostSum = 0;
      for (const char of host) hostSum = (hostSum + char.charCodeAt(0)) & 255;

      const calc = Number.parseInt(
        matchGroup(fnCode, /calc\(1in\s*\+\s*(\d+)px\)/) ?? "56",
        10,
      ) || 56;
      const width = Number.parseFloat(matchGroup(fnCode, /width:(\d+)%/) ?? "0.5");
      const widthValue = Math.trunc((calc + 96) * (width / 100));

      const kkMatch = matchGroup(fnCode, /kk\s*=\s*\(\s*(0x[0-9a-fA-F]+|\d+)\s*\+\s*i\s*\*\s*(\d+)/);
      const kkRaw = kkMatch ? matchGroup(fnCode, /kk\s*=\s*\(\s*(0x[0-9a-fA-F]+|\d+)\s*\+\s*i\s*\*\s*(\d+)/, 1) : null;
      const stepRaw = kkMatch ? matchGroup(fnCode, /kk\s*=\s*\(\s*(0x[0-9a-fA-F]+|\d+)\s*\+\s*i\s*\*\s*(\d+)/, 2) : null;

      const kkBase = kkRaw
        ? kkRaw.toLowerCase().startsWith("0x")
          ? Number.parseInt(kkRaw.slice(2), 16)
          : Number.parseInt(kkRaw, 10)
        : 61;
      const kkStep = stepRaw ? Number.parseInt(stepRaw, 10) : 89;

      const bytes = [...Buffer.from(payload, "base64")].reverse();
      let result = "";
      for (let i = 0; i < bytes.length; i++) {
        result += String.fromCharCode(
          (((i * kkStep + kkBase + hostSum + widthValue) & 255) ^ (bytes[i] & 255)),
        );
      }
      return result.startsWith("http") ? result : "";
    } catch {
      return "";
    }
  }
}
