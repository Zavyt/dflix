/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor MovieMaster
 * ------------------------------
 * Traducción de MovieMasterExtractor.java (v1.7.252).
 *
 * `extract` consulta el enlace y devuelve `url` como HLS.
 * `servers` obtiene `window.PM_UI`, consulta `/servers` y agrupa por idioma
 * (latino, castellano, subtitulado) como el APK.
 *
 * URL principal: https://api.moviemaster.lat
 */
import { Video, VideoServer, type VideoType } from "../models";
import { httpJson, httpText } from "../core/http";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

const LANGUAGE_ORDER = ["latino", "castellano", "subtitulado"];
const LANGUAGE_LABELS: Record<string, string> = {
  latino: "Latino",
  castellano: "Castellano",
  subtitulado: "Subtitulado",
};

function normalizeLanguage(lang: string): string {
  const upper = lang.toUpperCase();
  if (upper === "LAT") return "latino";
  if (upper === "ESP") return "castellano";
  if (upper === "SUB") return "subtitulado";
  return lang.toLowerCase();
}

export class MovieMasterExtractor extends Extractor {
  readonly name = "Moviemaster";
  readonly mainUrl = "https://api.moviemaster.lat";

  async extract(link: string): Promise<Video> {
    const data = await httpJson<{ url?: string }>(link, {
      headers: {
        "User-Agent": USER_AGENT,
        "Sec-Fetch-Dest": "empty",
        "Sec-Fetch-Mode": "cors",
      },
    });
    if (!data.url) throw new Error("Stream URL not found in MovieMaster response");

    return new Video({
      source: data.url,
      type: "hls",
      headers: {
        "User-Agent": USER_AGENT,
        "Referer": `${this.mainUrl}/`,
      },
    });
  }

  async servers(type: VideoType): Promise<VideoServer[]> {
    try {
      const embedUrl =
        type.kind === "movie"
          ? `${this.mainUrl}/e/movie/${type.id}`
          : `${this.mainUrl}/e/tv/${type.tvShow?.id ?? ""}/${type.season ?? 0}/${type.number ?? 0}`;

      const embed = await httpText(embedUrl, {
        headers: {
          "User-Agent": USER_AGENT,
          "Referer": `${this.mainUrl}/`,
          "Sec-Fetch-Dest": "iframe",
          "Sec-Fetch-Mode": "navigate",
        },
      });

      const ui = matchGroup(embed.body, /window\.PM_UI\s*=\s*["']([^"']+)["']/);
      if (!ui) return [];

      const params =
        type.kind === "movie"
          ? `tmdb=${type.id}&type=movie`
          : `tmdb=${type.tvShow?.id ?? ""}&type=tv&season=${type.season ?? 0}&episode=${type.number ?? 0}`;

      const response = await httpText(
        `${this.mainUrl}/servers?${params}&ui=${encodeURIComponent(ui)}`,
        {
          headers: {
            "User-Agent": USER_AGENT,
            "Sec-Fetch-Dest": "empty",
            "Sec-Fetch-Mode": "cors",
          },
        },
      );

      const data = JSON.parse(response.body) as {
        servers?: Array<{ id?: string; lang?: string }> | null;
      };

      const groups = new Map<string, string[]>();
      for (const server of data.servers ?? []) {
        const id = server.id ?? "";
        if (!id) continue;
        const language = normalizeLanguage(server.lang ?? "");
        const list = groups.get(language) ?? [];
        list.push(id);
        groups.set(language, list);
      }

      const ordered = [
        ...LANGUAGE_ORDER.filter((language) => groups.has(language)),
        ...[...groups.keys()].filter((language) => !LANGUAGE_ORDER.includes(language)),
      ];

      const servers: VideoServer[] = [];
      for (const language of ordered) {
        const ids = groups.get(language) ?? [];
        const label =
          LANGUAGE_LABELS[language] ??
          (language ? language[0].toUpperCase() + language.slice(1) : language);

        ids.forEach((id, index) => {
          servers.push(
            new VideoServer({
              id,
              name: `Moviemaster · Opción ${index + 1} · ${label}`,
              src: `${this.mainUrl}/video?${params}&embed=${id}&noiframe=1&r=1`,
            }),
          );
        });
      }
      return servers;
    } catch {
      return [];
    }
  }
}
