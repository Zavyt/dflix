/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor PrimeSrc
 * ---------------------------
 * Traducción de PrimeSrcExtractor.java (v1.7.252).
 *
 * `extract` pide el JSON `{ "link": … }` y resuelve ese enlace con el
 * registro de extractores. `servers` consulta `/api/v1/s` por tmdb.
 *
 * URL principal: https://primesrc.me
 */
import { Video, VideoServer, type VideoType } from "../models";
import { httpJson } from "../core/http";
import { Extractor } from "./base";

interface PrimeSrcLink {
  link?: string | null;
}

interface PrimeSrcServers {
  servers?: Array<{ name?: string; key?: string }> | null;
}

export class PrimeSrcExtractor extends Extractor {
  readonly name = "PrimeSrc";
  readonly mainUrl = "https://primesrc.me";

  async extract(link: string): Promise<Video> {
    const data = await httpJson<PrimeSrcLink>(link);
    if (!data.link) throw new Error("PrimeSrc: link not found in response");

    const { extractors } = await import("./index");
    return extractors.extract(data.link);
  }

  async servers(type: VideoType): Promise<VideoServer[]> {
    const url =
      type.kind === "episode"
        ? `${this.mainUrl}/api/v1/s?tmdb=${type.tvShow?.id ?? ""}&season=${type.season ?? 0}&episode=${type.number ?? 0}&type=tv`
        : `${this.mainUrl}/api/v1/s?tmdb=${type.id}&type=movie`;

    try {
      const data = await httpJson<PrimeSrcServers>(url);
      const counters = new Map<string, number>();
      const servers: VideoServer[] = [];
      for (const server of data.servers ?? []) {
        const name = server.name ?? "";
        const key = server.key ?? "";
        const count = (counters.get(name) ?? 0) + 1;
        counters.set(name, count);
        servers.push(
          new VideoServer({
            id: `${name}-${key} (PrimeSrc)`,
            name: `${name}${count > 1 ? " " + count : ""} (PrimeSrc)`,
            src: `${this.mainUrl}/api/v1/l?key=${key}`,
          }),
        );
      }
      return servers;
    } catch {
      return [];
    }
  }
}
