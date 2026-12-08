/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Provider IPTV CineCity / MAGISTV
 * ----------------------------------------
 * Traducción de CineCityProvider.java (v1.7.252). Es un provider de TV
 * en directo que descarga una lista M3U ofuscada en base64, agrupa los
 * canales y usa el propio id (también base64) para reconstruir la URL,
 * el User-Agent y el Referer de cada canal.
 *
 * Se conserva el vídeo de respaldo original para canales muertos y las
 * comprobaciones de MPD/M3U8 del APK (DRM, listas falsas, HTML).
 */
import {
  Category,
  Episode,
  Genre,
  Movie,
  People,
  Season,
  TvShow,
  Video,
  VideoServer,
  type VideoType,
} from "../models";
import { base64Decode, base64Encode } from "../core/utils";
import { httpText } from "../core/http";
import { parseM3U, type M3UChannel } from "../core/m3u";
import { IptvProvider } from "./base";

const NAME = "MAGISTV";
const BASE_URL = "https://raw.githubusercontent.com";
const LOGO = "https://i.ibb.co/39Ld2wbt/MAGISTV.png";
const LANGUAGE = "es";
const CACHE_DURATION = 30 * 60 * 1000;
const FALLBACK_VIDEO_URL =
  "https://raw.githubusercontent.com/NANDOFS/ModoPrueba/main/VIDEO/SIN-SE%C3%91AL.mp4";
const OBFUSCATED_PLAYLIST =
  "aHR0cHM6Ly9yYXcuZ2l0aHVidXNlcmNvbnRlbnQuY29tL0NJTkVDSVRZMjAyMy9jaW5lY2l0eS9jaW5lY2l0eS5uZXQvcHJpbmNpcGFsLm0zdQ==";
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/118.0.0.0 Safari/537.36";

interface Channel {
  name: string;
  url: string;
  logo: string;
  group: string;
  userAgent: string;
  referrer: string;
}

export class CineCityProvider extends IptvProvider {
  readonly name = NAME;
  readonly baseUrl = BASE_URL;
  readonly logo = LOGO;
  readonly language = LANGUAGE;
  readonly support = { movies: false, tvShows: true, iptv: true };

  private cachedChannels: Channel[] | null = null;
  private lastFetchTime = 0;

  private async getAllChannels(): Promise<Channel[]> {
    const now = Date.now();
    if (this.cachedChannels && now - this.lastFetchTime < CACHE_DURATION) {
      return this.cachedChannels;
    }

    try {
      const playlistUrl = base64Decode(OBFUSCATED_PLAYLIST);
      const response = await httpText(playlistUrl, { headers: { "User-Agent": USER_AGENT } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const channels = parseM3U(response.body).map((channel) => toChannel(channel));
      this.cachedChannels = channels;
      this.lastFetchTime = now;
      return channels;
    } catch {
      return this.cachedChannels ?? [];
    }
  }

  private createId(channel: Channel): string {
    return base64Encode(
      `${channel.url}|${channel.name}|${channel.logo}|${channel.userAgent}|${channel.referrer}`,
    );
  }

  private decodeId(id: string): [url: string, name: string, logo: string] {
    if (id === "creador-info" || id === "apoyo-nando") return [id, "", ""];
    try {
      const parts = base64Decode(id).split("|");
      return [parts[0] ?? id, parts[1] ?? "Canal Desconocido", parts[2] ?? ""];
    } catch {
      return [id, "Canal Desconocido", ""];
    }
  }

  private metadataFromId(id: string): { ua?: string; referer?: string } {
    try {
      const parts = base64Decode(id).split("|");
      return {
        ua: parts[3] || undefined,
        referer: parts[4] || undefined,
      };
    } catch {
      return {};
    }
  }

  private channelShow(channel: Channel): TvShow {
    const poster = channel.logo;
    return new TvShow({ id: this.createId(channel), title: channel.name, poster, banner: poster });
  }

  async getHome(): Promise<Category[]> {
    const channels = await this.getAllChannels();
    const categories: Category[] = [];

    const grouped = new Map<string, Channel[]>();
    for (const channel of channels) {
      if (!channel.group) continue;
      const list = grouped.get(channel.group) ?? [];
      list.push(channel);
      grouped.set(channel.group, list);
    }

    for (const [group, list] of grouped) {
      const shows = uniqueByName(list).slice(0, 30).map((channel) => this.channelShow(channel));
      categories.push(new Category({ name: group, list: shows }));
    }
    categories.sort((a, b) => a.name.localeCompare(b.name));

    const ungrouped = channels.filter((channel) => !channel.group);
    if (ungrouped.length) {
      categories.push(new Category({
        name: "General / Sin Categoría",
        list: uniqueByName(ungrouped).slice(0, 30).map((channel) => this.channelShow(channel)),
      }));
    }

    categories.push(new Category({
      name: "Soporte y Ayuda",
      list: [this.getInfoItem("creador-info"), this.getInfoItem("apoyo-nando")],
    }));
    return categories;
  }

  async search(query: string, page = 1): Promise<TvShow[]> {
    if (page > 1) return [];
    const channels = await this.getAllChannels();
    const needle = query.toLowerCase();
    const matches = channels.filter(
      (channel) =>
        channel.name.toLowerCase().includes(needle) ||
        channel.group.toLowerCase().includes(needle),
    );
    return uniqueByName(matches).slice(0, 80).map((channel) => this.channelShow(channel));
  }

  async getGenre(genre: string, page = 1): Promise<Genre> {
    const channels = await this.getAllChannels();
    const matches = channels.filter((channel) => channel.group.toLowerCase().includes(genre.toLowerCase()));
    const pageItems = uniqueByName(matches).slice((page - 1) * 40, page * 40);
    return new Genre({
      id: genre,
      name: genre,
      shows: pageItems.map((channel) => this.channelShow(channel)),
    });
  }

  async getPeople(id: string): Promise<People> {
    return new People({ id, name: "CineCity", image: this.logo });
  }

  async getTvShow(id: string): Promise<TvShow> {
    if (id === "creador-info" || id === "apoyo-nando") return this.getInfoItem(id);
    const [, name, image] = this.decodeId(id);
    return new TvShow({
      id,
      title: name,
      overview: `Transmisión: ${name}\nFuente: CineCity M3U.`,
      poster: image,
      banner: image,
      seasons: [new Season({ id, number: 1, title: "Reproducir" })],
    });
  }

  async getEpisodesBySeason(id: string): Promise<Episode[]> {
    if (id === "creador-info" || id === "apoyo-nando") return [];
    return [new Episode({ id, number: 1, title: "Ver Ahora" })];
  }

  async getServers(id: string, _type: VideoType): Promise<VideoServer[]> {
    if (id === "creador-info" || id === "apoyo-nando") return [];
    return [new VideoServer({ id, name: "CineCity Stream" })];
  }

  async getVideo(server: VideoServer): Promise<Video> {
    const [url] = this.decodeId(server.id);
    const metadata = this.metadataFromId(server.id);
    const headers: Record<string, string> = {};
    if (metadata.ua) headers["User-Agent"] = metadata.ua;
    if (metadata.referer) headers["Referer"] = metadata.referer;

    try {
      const response = await httpText(url, { headers });
      if (!response.ok) return this.fallbackVideo();

      const contentType = response.headers.get("content-type") ?? "";
      if (contentType.toLowerCase().includes("text/html")) return this.fallbackVideo();

      if (url.includes(".mpd")) {
        if (!response.body.includes("<MPD")) return this.fallbackVideo();
        if (response.body.includes("ContentProtection") || response.body.includes("cenc:pssh")) {
          return this.fallbackVideo();
        }
      } else if (url.includes(".m3u8") && !response.body.includes("#EXTM3U")) {
        return this.fallbackVideo();
      }

      return new Video({
        source: url,
        headers: Object.keys(headers).length ? headers : null,
      });
    } catch {
      return this.fallbackVideo();
    }
  }

  async getMovies(): Promise<Movie[]> {
    return [];
  }

  async getTvShows(page = 1): Promise<TvShow[]> {
    const channels = await this.getAllChannels();
    const start = (page - 1) * 50;
    if (start >= channels.length) return [];
    return channels.slice(start, start + 50).map((channel) => this.channelShow(channel));
  }

  async getMovie(id: string): Promise<Movie> {
    return new Movie({ id, title: "Live" });
  }

  private fallbackVideo(): Video {
    return new Video({ source: FALLBACK_VIDEO_URL });
  }

  private getInfoItem(id: string): TvShow {
    const isReport = id === "creador-info";
    const image = isReport
      ? "https://i.ibb.co/dsknGBHT/Imagen-de-Whats-App-2025-09-06-a-las-19-00-50-e8e5bcaa.jpg"
      : "https://i.ibb.co/B5gKLkqS/nuevo-formato-2-K-202604112205.jpg";
    return new TvShow({
      id,
      title: isReport ? "Reportar problemas" : "Apoya al Proveedor",
      overview: isReport
        ? "Si algún canal no funciona, por favor repórtalo en Telegram."
        : "Donación voluntaria para los servidores.",
      poster: image,
      banner: image,
    });
  }
}

function uniqueByName(channels: Channel[]): Channel[] {
  const seen = new Set<string>();
  return channels.filter((channel) => {
    if (seen.has(channel.name)) return false;
    seen.add(channel.name);
    return true;
  });
}

function toChannel(channel: M3UChannel): Channel {
  return {
    name: channel.name,
    url: channel.url,
    logo: channel.logo ?? "",
    group: channel.group ?? "",
    userAgent: channel.userAgent ?? channel.attrs["http-user-agent"] ?? channel.attrs["user-agent"] ?? "",
    referrer: channel.referrer ?? channel.attrs["http-referrer"] ?? channel.attrs["referrer"] ?? "",
  };
}

