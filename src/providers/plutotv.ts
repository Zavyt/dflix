/**
 * Autor: Antonio Mirabal · Creado: 2026-11-26
 * Dflix · Provider IPTV Pluto TV MX
 * ---------------------------------
 * Traducción de PlutoTvMxProvider.java (v1.7.252) contra la lista M3U
 * pública de Pluto TV México. No hay VOD: cada entrada es un canal en
 * directo. El id (base64) guarda la URL, el nombre, el logo y las
 * cabeceras que declare la lista, igual que en el APK.
 *
 * La home agrupa los canales por `group-title`; la búsqueda y el filtro
 * por género trabajan sobre el nombre del canal y su grupo. No se
 * inventan películas ni series: `getMovies()` devuelve una lista vacía.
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

const NAME = "Pluto TV MX";
const BASE_URL = "https://raw.githubusercontent.com";
const LOGO = "https://i.ibb.co/9mGNwYVS/Logo-Pluto-TV.jpg";
const LANGUAGE = "es";
const PLAYLIST_URL =
  "https://raw.githubusercontent.com/BuddyChewChew/app-m3u-generator/main/playlists/plutotv_mx.m3u";
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/118.0.0.0 Safari/537.36";
const CACHE_DURATION = 30 * 60 * 1000;

interface Channel {
  name: string;
  url: string;
  logo: string;
  group: string;
  userAgent: string;
  referrer: string;
}

export class PlutoTvMxProvider extends IptvProvider {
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
      const response = await httpText(PLAYLIST_URL, { headers: { "User-Agent": USER_AGENT } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const channels = parseM3U(response.body)
        .map((channel) => toChannel(channel))
        .filter((channel) => channel.url.startsWith("http"));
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

  private decodeId(id: string): { url: string; name: string; logo: string } {
    try {
      const parts = base64Decode(id).split("|");
      return {
        url: parts[0] ?? id,
        name: parts[1] ?? "Canal Desconocido",
        logo: parts[2] ?? "",
      };
    } catch {
      return { url: id, name: "Canal Desconocido", logo: "" };
    }
  }

  private headersFromId(id: string): Record<string, string> {
    try {
      const parts = base64Decode(id).split("|");
      const headers: Record<string, string> = {};
      if (parts[3]) headers["User-Agent"] = parts[3];
      if (parts[4]) headers["Referer"] = parts[4];
      return headers;
    } catch {
      return {};
    }
  }

  private channelShow(channel: Channel): TvShow {
    return new TvShow({
      id: this.createId(channel),
      title: channel.name,
      poster: channel.logo,
      banner: channel.logo,
      isAnime: false,
    });
  }

  private dedupe(channels: Channel[]): Channel[] {
    const seen = new Set<string>();
    return channels.filter((channel) => {
      if (seen.has(channel.name)) return false;
      seen.add(channel.name);
      return true;
    });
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
      const shows = this.dedupe(list).slice(0, 25).map((channel) => this.channelShow(channel));
      if (!shows.length) continue;
      categories.push(new Category({
        name: group,
        list: shows,
        moreUrl: `pluto://group/${encodeURIComponent(group)}`,
      }));
    }
    categories.sort((a, b) => a.name.localeCompare(b.name, "es"));

    const ungrouped = this.dedupe(channels.filter((channel) => !channel.group));
    if (ungrouped.length) {
      categories.push(new Category({
        name: "General",
        list: ungrouped.slice(0, 25).map((channel) => this.channelShow(channel)),
        moreUrl: "pluto://all",
      }));
    }
    return categories;
  }

  async search(query: string, page = 1): Promise<TvShow[]> {
    if (page > 1 || !query.trim()) return [];
    const channels = await this.getAllChannels();
    const needle = query.trim().toLowerCase();
    const matches = channels.filter(
      (channel) =>
        channel.name.toLowerCase().includes(needle) ||
        channel.group.toLowerCase().includes(needle),
    );
    return this.dedupe(matches).slice(0, 80).map((channel) => this.channelShow(channel));
  }

  async getGenre(genre: string, page = 1): Promise<Genre> {
    const channels = await this.getAllChannels();
    const needle = genre.trim().toLowerCase();
    const matches = this.dedupe(
      channels.filter((channel) => channel.group.toLowerCase().includes(needle)),
    );
    const start = Math.max(0, (page - 1) * 40);
    return new Genre({
      id: genre,
      name: genre,
      shows: matches.slice(start, start + 40).map((channel) => this.channelShow(channel)),
    });
  }

  async getCollection(url: string, page = 1): Promise<TvShow[]> {
    const channels = await this.getAllChannels();
    let target = channels;
    if (url.startsWith("pluto://group/")) {
      const group = decodeURIComponent(url.slice("pluto://group/".length));
      target = channels.filter((channel) => channel.group === group);
    }
    const unique = this.dedupe(target);
    const start = Math.max(0, (page - 1) * 60);
    return unique.slice(start, start + 60).map((channel) => this.channelShow(channel));
  }

  async getMovies(): Promise<Movie[]> {
    return [];
  }

  async getTvShows(page = 1): Promise<TvShow[]> {
    const channels = this.dedupe(await this.getAllChannels());
    const start = Math.max(0, (page - 1) * 50);
    return channels.slice(start, start + 50).map((channel) => this.channelShow(channel));
  }

  async getMovie(id: string): Promise<Movie> {
    const decoded = this.decodeId(id);
    return new Movie({ id, title: decoded.name || "Live", poster: decoded.logo });
  }

  async getPeople(id: string): Promise<People> {
    return new People({ id, name: NAME, image: LOGO });
  }

  async getTvShow(id: string): Promise<TvShow> {
    const decoded = this.decodeId(id);
    return new TvShow({
      id,
      title: decoded.name || "Canal Desconocido",
      overview: `Canal en directo de Pluto TV México: ${decoded.name}.`,
      poster: decoded.logo,
      banner: decoded.logo,
      seasons: [
        new Season({
          id,
          number: 1,
          title: "Señal en Vivo",
          episodes: [new Episode({ id, number: 1, title: "Reproducir señal" })],
        }),
      ],
    });
  }

  async getEpisodesBySeason(id: string): Promise<Episode[]> {
    return [new Episode({ id, number: 1, title: "Reproducir señal" })];
  }

  async getServers(id: string, _type: VideoType): Promise<VideoServer[]> {
    return [new VideoServer({ id, name: "Stream Directo" })];
  }

  async getVideo(server: VideoServer): Promise<Video> {
    const decoded = this.decodeId(server.id);
    return new Video({
      source: decoded.url,
      headers: Object.keys(this.headersFromId(server.id)).length
        ? this.headersFromId(server.id)
        : null,
      type: decoded.url.includes(".m3u8") ? "hls" : null,
    });
  }
}

function toChannel(channel: M3UChannel): Channel {
  return {
    name: channel.name,
    url: channel.url,
    logo: channel.logo ?? "",
    group: channel.group ?? "",
    userAgent:
      channel.userAgent ??
      channel.attrs["http-user-agent"] ??
      channel.attrs["user-agent"] ??
      "",
    referrer:
      channel.referrer ??
      channel.attrs["http-referrer"] ??
      channel.attrs["referrer"] ??
      channel.attrs["referer"] ??
      "",
  };
}
