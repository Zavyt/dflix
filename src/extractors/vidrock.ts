/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Vidrock
 * --------------------------
 * Traducción de VidrockExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. El enlace puede llevar `#<servidor>`; se consulta el JSON de streams
 *      del enlace base.
 *   2. Sin fragmento se usa el primer servidor con `url`; con fragmento se
 *      busca ese nombre sin distinguir mayúsculas.
 *   3. Si el servidor es "Atlas", se consultan sus calidades y se usa la de
 *      mayor resolución.
 *
 * URL principal: https://vidrock.net
 */
import { createCipheriv } from "node:crypto";
import { Video, VideoServer, type VideoType } from "../models";
import { httpJson } from "../core/http";
import { Extractor } from "./base";

const PASSPHRASE = "x7k9mPqT2rWvY8zA5bC3nF6hJ2lK4mN9";

type Streams = Record<string, { url?: string } | undefined>;

interface AtlasQuality {
  resolution?: number;
  url?: string;
}

export class VidrockExtractor extends Extractor {
  readonly name = "Vidrock";
  readonly mainUrl = "https://vidrock.net";

  async extract(link: string): Promise<Video> {
    const hashIndex = link.indexOf("#");
    const selectedName = hashIndex >= 0 ? link.slice(hashIndex + 1) : null;
    const baseUrl = hashIndex >= 0 ? link.slice(0, hashIndex) : link;

    const streams = await httpJson<Streams>(baseUrl);

    let entry: [string, { url?: string } | undefined] | undefined;
    if (!selectedName) {
      entry = Object.entries(streams).find(([, value]) => (value?.url ?? "").length > 0);
    } else {
      entry = Object.entries(streams).find(
        ([name]) => name.toLowerCase() === selectedName.toLowerCase(),
      );
    }
    if (!entry) throw new Error("No video sources found");

    const [serverName, value] = entry;
    let source = value?.url ?? "";
    let type: string = "hls";

    if (serverName.toLowerCase() === "atlas") {
      try {
        const qualities = await httpJson<AtlasQuality[]>(source);
        const best = qualities.reduce<AtlasQuality | null>((current, quality) => {
          if (!quality.url) return current;
          if (!current || (quality.resolution ?? 0) > (current.resolution ?? 0)) return quality;
          return current;
        }, null);
        if (best?.url) {
          source = best.url;
          type = "mp4";
        }
      } catch {
        // Se conserva el HLS de Atlas.
      }
    }

    return new Video({
      source,
      type,
      headers: {
        "Referer": `${this.mainUrl}/`,
        "Origin": this.mainUrl,
      },
    });
  }

  async servers(type: VideoType): Promise<VideoServer[]> {
    try {
      const raw =
        type.kind === "movie"
          ? type.id
          : `${type.tvShow?.id ?? ""}_${type.season ?? 0}_${type.number ?? 0}`;
      const encrypted = this.encryptAndEncode(raw);
      const apiUrl =
        type.kind === "movie"
          ? `${this.mainUrl}/api/movie/${encrypted}`
          : `${this.mainUrl}/api/tv/${encrypted}`;

      const streams = await httpJson<Streams>(apiUrl);
      const servers: VideoServer[] = [];
      for (const [name, value] of Object.entries(streams)) {
        const url = value?.url ?? "";
        if (!url) continue;
        servers.push(
          new VideoServer({
            id: `${name}-${url} (Vidrock)`,
            name: `${name} (Vidrock)`,
            src: `${apiUrl}#${name}`,
          }),
        );
      }
      return servers;
    } catch {
      return [];
    }
  }

  private encryptAndEncode(data: string): string {
    const key = Buffer.from(PASSPHRASE, "utf8");
    const iv = key.subarray(0, 16);
    const cipher = createCipheriv("aes-256-cbc", key, iv);
    return Buffer.concat([cipher.update(data, "utf8"), cipher.final()]).toString("base64url");
  }
}
