/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Vidzee
 * -------------------------
 * Traducción de VidzeeExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Intenta los endpoints directos de core.vidzee.wtf (`ipcloud`,
 *      `dcloud`, `tik`), con cabeceras por respuesta.
 *   2. Si falla, obtiene la master key (`/api-key`, AES-GCM) y descifra el
 *      primer enlace de `url[]` con AES-CBC.
 *   3. Añade los subtítulos de `tracks[]`.
 *
 * URL principal: https://player.vidzee.wtf
 */
import { createDecipheriv, createHash } from "node:crypto";
import { Subtitle, Video, VideoServer, type VideoType } from "../models";
import { httpText } from "../core/http";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36";

const CORE_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

const STATIC_PASS = "4f2a9c7d1e8b3a6f0d5c2e9a7b1f4d8c";

const SERVERS = [
  "Nflix", "Duke", "Glory", "Nazy", "Atlas", "Drag", "Achilles", "Viet",
  "Velocità", "Hindi", "Bengali", "Tamil", "Telugu", "Malayalam",
];

interface DirectResponse {
  url?: string;
  headers?: Record<string, string> | null;
}

export class VidzeeExtractor extends Extractor {
  readonly name = "Vidzee";
  readonly mainUrl = "https://player.vidzee.wtf";
  private readonly coreApi = "https://core.vidzee.wtf";

  async extract(link: string): Promise<Video> {
    const direct = await this.tryDirectStream(link);
    if (direct) return direct;

    const masterKey = await this.getMasterKey();
    if (!masterKey) throw new Error("Failed to get Vidzee master key");

    try {
      const response = await httpText(link, {
        headers: {
          "User-Agent": USER_AGENT,
          "Origin": this.mainUrl,
          "Referer": `${this.mainUrl}/`,
        },
      });
      const data = JSON.parse(response.body) as {
        url?: Array<{ link?: string }> | null;
        tracks?: Array<{ url?: string; lang?: string }> | null;
      };

      const urls = data.url;
      if (!urls) throw new Error("No URLs found");
      if (urls.length === 0) throw new Error("Empty URL array");

      const encrypted = urls[0]?.link ?? "";
      if (!encrypted) throw new Error("Empty encrypted link");

      const source = this.decryptLink(encrypted, masterKey);
      if (!source) throw new Error("Failed to decrypt link");

      const subtitles: Subtitle[] = [];
      for (const track of data.tracks ?? []) {
        const file = track.url ?? "";
        if (file) subtitles.push(new Subtitle({ label: track.lang ?? "Unknown", file }));
      }

      return new Video({
        source,
        subtitles,
        type: link.includes("sr=1") ? "mp4" : "hls",
        headers: {
          "Referer": this.mainUrl,
          "Origin": this.mainUrl,
          "User-Agent": USER_AGENT,
        },
      });
    } catch (error) {
      throw new Error(`Failed to extract video: ${(error as Error).message}`, {
        cause: error,
      });
    }
  }

  servers(type: VideoType): VideoServer[] {
    const api =
      type.kind === "movie"
        ? `${this.mainUrl}/api/server?id=${type.id}`
        : `${this.mainUrl}/api/server?id=${type.tvShow?.id ?? ""}&ss=${type.season ?? 0}&ep=${type.number ?? 0}`;

    return SERVERS.map(
      (name, index) =>
        new VideoServer({
          id: `${name} (Vidzee)`,
          name: `${name} (Vidzee)`,
          src: `${api}&sr=${index}`,
        }),
    );
  }

  private async tryDirectStream(link: string): Promise<Video | null> {
    let parsed: URL;
    try {
      parsed = new URL(link);
    } catch {
      return null;
    }

    const id = parsed.searchParams.get("id");
    if (!id?.trim()) return null;

    const ss = parsed.searchParams.get("ss");
    const ep = parsed.searchParams.get("ep");
    const isTv = Boolean(ss?.trim() && ep?.trim());
    const servers = isTv
      ? ["ipcloud", "dcloud", "tik"]
      : ["dcloud", "tik", "ipcloud"];

    for (const server of servers) {
      const url = isTv
        ? `${this.coreApi}/streams/tv/${id}/${ss}/${ep}?s=${server}&e=0`
        : `${this.coreApi}/streams/movie/${id}?s=${server}&e=0`;

      try {
        const response = await httpText(url, {
          headers: {
            "User-Agent": CORE_USER_AGENT,
            "Accept": "application/json,text/plain,*/*",
            "Origin": this.mainUrl,
            "Referer": `${this.mainUrl}/`,
          },
        });
        if (!response.ok) continue;

        const data = JSON.parse(response.body) as DirectResponse;
        const source = (data.url ?? "").trim();
        if (!source) continue;

        const headers: Record<string, string> = {
          "Referer": `${this.mainUrl}/`,
          "Origin": this.mainUrl,
          "User-Agent": CORE_USER_AGENT,
        };
        for (const [key, value] of Object.entries(data.headers ?? {})) {
          if (value?.trim()) headers[key] = value.trim();
        }

        const clean = source.split("?")[0];
        return new Video({
          source,
          headers,
          type: clean.toLowerCase().endsWith(".m3u8") ? "hls" : "mp4",
        });
      } catch {
        // Se prueba el siguiente servidor directo.
      }
    }

    return null;
  }

  private async getMasterKey(): Promise<string | null> {
    try {
      const response = await httpText(`${this.coreApi}/api-key`, {
        headers: {
          "User-Agent": CORE_USER_AGENT,
          "Origin": this.mainUrl,
          "Referer": `${this.mainUrl}/`,
        },
      });
      if (!response.ok) return null;

      const raw = Buffer.from(response.body, "base64");
      const iv = raw.subarray(0, 12);
      const tag = raw.subarray(12, 28);
      const ciphertext = raw.subarray(28);
      const key = createHash("sha256").update(STATIC_PASS, "utf8").digest();

      const decipher = createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    } catch {
      return null;
    }
  }

  private decryptLink(encLink: string, masterKey: string): string | null {
    try {
      const decoded = Buffer.from(encLink, "base64").toString("utf8");
      const [ivPart, cipherPart] = decoded.split(":");
      if (!ivPart || !cipherPart) return null;

      const iv = Buffer.from(ivPart, "base64");
      const ciphertext = Buffer.from(cipherPart, "base64");
      const key = Buffer.alloc(32);
      Buffer.from(masterKey, "utf8").copy(key, 0, 0, 32);

      const decipher = createDecipheriv("aes-256-cbc", key, iv);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    } catch {
      return null;
    }
  }
}
