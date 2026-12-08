/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Veev
 * -----------------------
 * Traducción de VeevExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Normaliza el enlace a `https://<host>/e/<id>` y descarga el embed.
 *   2. Busca `fc`/`_vvto[…]`, decodifica con el LZW propio de Veev y consulta
 *      `/dl?op=player_api&cmd=gi&file_code=…&ch=…`.
 *   3. Lee `file.dv[0].s`, lo decodifica y devuelve el vídeo con su MIME.
 *
 * URL principal: https://veev.to
 */
import { Video } from "../models";
import { httpOk } from "../core/http";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:109.0) Gecko/20100101 Firefox/115.0";

const URL_PATTERN =
  /(?:\/\/|\.)((?:veev|kinoger|poophq|doods)\.(?:to|pw|com))\/(?:e|d)\/([0-9a-zA-Z]+)/;

function veevDecode(input: string): string {
  const dictionary = new Map<number, string>();
  let previous = String(input[0] ?? "");
  let result = previous;
  const rest = input.slice(1);
  let nextCode = 256;

  for (const char of rest) {
    const code = char.charCodeAt(0);
    let entry: string;
    if (code < 256) {
      entry = char;
    } else {
      entry = dictionary.get(code) ?? previous + (previous[0] ?? "");
    }
    result += entry;
    dictionary.set(nextCode, previous + (entry[0] ?? ""));
    nextCode++;
    previous = entry;
  }
  return result;
}

function digit(value: string | undefined): number {
  return value && /\d/.test(value) ? Number.parseInt(value, 10) : 0;
}

function buildArray(encoded: string): number[][] {
  const chars = [...encoded];
  const result: number[][] = [];
  let length = digit(chars.shift());
  while (length !== 0) {
    const row: number[] = [];
    for (let i = 0; i < length; i++) row.unshift(digit(chars.shift()));
    result.push(row);
    length = digit(chars.shift());
  }
  return result;
}

function decodeUrl(value: string, steps: number[]): string {
  let current = value;
  for (const step of steps) {
    if (step === 1) current = [...current].reverse().join("");
    const bytes: number[] = [];
    for (let i = 0; i + 1 < current.length; i += 2) {
      bytes.push(Number.parseInt(current.slice(i, i + 2), 16));
    }
    current = Buffer.from(bytes).toString("utf8").replaceAll("dXRmOA==", "");
  }
  return current;
}

function mimeType(value: string): string | null {
  const mime = value.toLowerCase();
  if (mime === "application/x-mpegurl" || mime === "application/vnd.apple.mpegurl") return "hls";
  if (mime === "video/mp4") return "mp4";
  if (mime === "video/webm" || mime === "video/x-matroska") return "webm";
  if (mime === "video/avi") return "avi";
  return null;
}

export class VeevExtractor extends Extractor {
  readonly name = "Veev";
  readonly mainUrl = "https://veev.to";
  readonly aliasUrls = [
    "https://veev.to",
    "https://kinoger.pw",
    "https://poophq.com",
    "https://doods.to",
  ];

  async extract(link: string): Promise<Video> {
    const match = URL_PATTERN.exec(link);
    if (!match) throw new Error("Invalid Veev URL");

    const host = match[1];
    let fileCode = match[2];
    const embedUrl = `https://${host}/e/${fileCode}`;
    const origin = `https://${host}`;

    const page = await httpOk(embedUrl, {
      headers: {
        "User-Agent": USER_AGENT,
        "Referer": link,
        "Origin": link,
      },
    });

    const finalMatch = URL_PATTERN.exec(page.url || embedUrl);
    if (finalMatch) fileCode = finalMatch[2];

    const candidates: string[] = [];
    const candidateRegex = /[.\s'](?:fc|_vvto\[[^\]]*)(?:['\]]*)?\s*[:=]\s*['"]([^'"]+)/g;
    for (const candidate of page.body.matchAll(candidateRegex)) {
      candidates.push(candidate[1]);
    }
    if (candidates.length === 0) throw new Error("Video removed");

    let decoded = "";
    for (const candidate of [...candidates].reverse()) {
      let attempt = candidate;
      try {
        attempt = veevDecode(candidate);
      } catch {
        attempt = candidate;
      }
      if (attempt !== candidate) {
        decoded = attempt;
        break;
      }
    }
    if (!decoded) throw new Error("Unable to locate video");

    const url = new URL(link);
    const dlUrl =
      `${url.protocol}//${url.host}/dl?op=player_api&cmd=gi` +
      `&file_code=${fileCode}` +
      `&r=${encodeURIComponent(link)}` +
      `&ch=${decoded}&ie=1`;

    const response = await httpOk(dlUrl, {
      headers: {
        "User-Agent": USER_AGENT,
        "Referer": link,
        "Origin": this.mainUrl,
      },
    });

    const data = JSON.parse(response.body) as {
      file?: {
        file_status?: string;
        file_mime_type?: string;
        dv?: Array<{ s?: string }> | null;
      } | null;
    };
    const file = data.file;
    if (!file) throw new Error("Video removed");
    if (file.file_status !== "OK") throw new Error("Video removed");

    const encoded = file.dv?.[0]?.s ?? "";
    const arrays = buildArray(decoded);
    const source = decodeUrl(veevDecode(encoded), arrays[0] ?? []);

    return new Video({
      source,
      type: mimeType(file.file_mime_type ?? ""),
      headers: {
        "User-Agent": USER_AGENT,
        "Referer": link,
        "Origin": this.mainUrl,
      },
    });
  }
}
