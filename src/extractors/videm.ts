/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Videm
 * ------------------------
 * Traducción de VidemExtractor.java (v1.7.252).
 *
 * `extract` descarga el enlace con UA de Chrome 131 y Referer del host,
 * lee `url` del JSON y devuelve `mainUrl + url` como HLS.
 * `servers` queda traducido para los idiomas en/es/fr del APK.
 *
 * URL principal: https://videm.xyz
 */
import { Video, VideoServer, type VideoType } from "../models";
import { httpJson, httpText } from "../core/http";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const LANGUAGES: Record<string, string> = {
  en: "English",
  es: "Spanish",
  fr: "French",
};

interface VidemQ {
  t?: string;
  ssr?: { servers?: Array<{ lang?: string; ref?: string; name?: string }> | null } | null;
}

export class VidemExtractor extends Extractor {
  readonly name = "Videm";
  readonly mainUrl = "https://videm.xyz";

  async extract(link: string): Promise<Video> {
    const data = await httpJson<{ url?: string }>(link, {
      headers: {
        "User-Agent": USER_AGENT,
        "Referer": `${this.mainUrl}/`,
      },
    });

    if (!data.url) throw new Error("Stream URL not found in Videm API response");

    return new Video({
      source: this.mainUrl + data.url,
      type: "hls",
      headers: {
        "User-Agent": USER_AGENT,
        "Referer": `${this.mainUrl}/`,
      },
    });
  }

  async servers(type: VideoType, language: string): Promise<VideoServer[]> {
    const label = LANGUAGES[language];
    if (!label) return [];

    const embedUrl =
      type.kind === "movie"
        ? `${this.mainUrl}/embed/movie/${type.id}`
        : `${this.mainUrl}/embed/tv/${type.tvShow?.id ?? ""}/${type.season ?? 0}/${type.number ?? 0}`;

    try {
      const response = await httpText(embedUrl, {
        headers: {
          "User-Agent": USER_AGENT,
          "Referer": `${this.mainUrl}/`,
        },
      });

      const qJson = matchGroup(response.body, /var Q = (\{.*?\});/s);
      if (!qJson) throw new Error("Q JSON not found in HTML!");

      const q = JSON.parse(qJson) as VidemQ;
      const servers: VideoServer[] = [];
      for (const server of q.ssr?.servers ?? []) {
        if ((server.lang ?? "").toLowerCase() !== label.toLowerCase()) continue;
        const ref = server.ref ?? "";
        if (!ref) continue;
        servers.push(
          new VideoServer({
            id: `videm-${ref}`,
            name: `${server.name ?? "Server"} (Videm)`,
            src: `${this.mainUrl}/api.php?a=play&ref=${ref}&t=${q.t ?? ""}`,
          }),
        );
      }
      return servers;
    } catch {
      return [];
    }
  }
}
