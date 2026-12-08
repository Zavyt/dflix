/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Turbovio
 * ---------------------------
 * Traducción de TurbovioExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Genera una clave AES diaria a partir de emojis + día y un IV a
 *      partir de emojis + host.
 *   2. Consulta `/api/stream?s=<id>` para los subtítulos.
 *   3. Cifra el id y consulta `/api/stream/tracking?c=<hex>`; descifra la
 *      cabecera `x-tracking` y usa `stream.tiktok`, `stream.hls` o
 *      `stream.direct`.
 *
 * URL principal: https://turboembed.com
 */
import { createCipheriv, createDecipheriv } from "node:crypto";
import { Subtitle, Video } from "../models";
import { httpText } from "../core/http";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

const KEY_CHARS = ["𝕊", "𝔼", "𝕮", "𝚁", "𝔼", "𝚃", "𝓚", "𝓔", "𝓨", "𝟙", "𝟚", "𝟛"];
const SALT_CHARS = ["🔐", "🗝️", "🔑", "🚪", "🛡️", "⚡"];

function hexPad(value: string): string {
  return value.length < 32 ? value.padEnd(32, "0") : value.slice(0, 32);
}

function generateKey(): string {
  let value = "";
  for (const char of KEY_CHARS) value += char.codePointAt(0)!.toString(16);
  value += Math.floor(Date.now() / 86_400_000).toString(16);
  return hexPad(value);
}

function generateIV(domainOrUrl: string): string {
  let value = "";
  for (const char of SALT_CHARS) value += char.codePointAt(0)!.toString(16);

  const host = domainOrUrl.includes("://")
    ? domainOrUrl.substring(domainOrUrl.indexOf("://") + 3).split("/")[0]
    : domainOrUrl;
  if (host) {
    for (const byte of Buffer.from(host, "utf8")) {
      value += byte.toString(16).padStart(2, "0");
    }
  }
  return hexPad(value);
}

function encrypt(plaintext: string, domainOrUrl: string): string {
  const key = Buffer.from(generateKey(), "hex");
  const iv = Buffer.from(generateIV(domainOrUrl), "hex");
  const cipher = createCipheriv("aes-128-cbc", key, iv);
  return Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]).toString("hex");
}

function decrypt(ciphertextHex: string, domainOrUrl: string): string {
  const key = Buffer.from(generateKey(), "hex");
  const iv = Buffer.from(generateIV(domainOrUrl), "hex");
  const decipher = createDecipheriv("aes-128-cbc", key, iv);
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextHex, "hex")),
    decipher.final(),
  ]).toString("utf8");
}

export class TurbovioExtractor extends Extractor {
  readonly name = "Turbovio";
  readonly mainUrl = "https://turboembed.com";

  async extract(link: string): Promise<Video> {
    const id = link.replace(/\/+$/, "").split("/").pop() ?? "";
    if (!id.trim()) throw new Error(`Turbovio: ID not found in link: ${link}`);

    const embedUrl = `${this.mainUrl}/${id}`;
    const subtitles: Subtitle[] = [];

    try {
      const streamResponse = await httpText(`${this.mainUrl}/api/stream?s=${id}`, {
        headers: {
          "User-Agent": USER_AGENT,
          "Referer": embedUrl,
          "Accept": "application/json, text/plain, */*",
        },
      });
      const data = JSON.parse(streamResponse.body) as {
        data?: { subtitles?: Array<{ url?: string; lang?: string }> | null } | null;
      };
      (data.data?.subtitles ?? []).forEach((subtitle, index) => {
        const file = subtitle.url ?? "";
        if (!file.trim()) return;
        subtitles.push(
          new Subtitle({
            label: subtitle.lang?.trim() ? subtitle.lang : `Subtitle ${index + 1}`,
            file,
          }),
        );
      });
    } catch {
      // El APK ignora los fallos al obtener subtítulos.
    }

    const encrypted = encrypt(id, this.mainUrl);
    const tracking = await httpText(
      `${this.mainUrl}/api/stream/tracking?c=${encrypted}`,
      {
        headers: {
          "User-Agent": USER_AGENT,
          "Referer": embedUrl,
          "Accept": "application/json, text/plain, */*",
        },
      },
    );

    const trackingHeader =
      tracking.headers.get("x-tracking") ?? tracking.headers.get("X-Tracking");
    if (!trackingHeader) {
      throw new Error("Turbovio: 'x-tracking' header not found in tracking response");
    }

    const payload = JSON.parse(decrypt(trackingHeader, this.mainUrl)) as {
      stream?: { tiktok?: string; hls?: string; direct?: string } | null;
    };
    const stream = payload.stream;
    if (!stream) throw new Error("Turbovio: 'stream' object missing in tracking response");

    const source = [stream.tiktok, stream.hls, stream.direct].find(
      (candidate) => candidate && candidate.trim().length > 0,
    );
    if (!source) throw new Error("Turbovio: No valid video source found");

    return new Video({
      source,
      subtitles,
      type: "hls",
      headers: {
        "User-Agent": USER_AGENT,
        "Referer": `${this.mainUrl}/`,
      },
    });
  }
}
