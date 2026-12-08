/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor AfterDark
 * ----------------------------
 * Traducción de AfterDarkExtractor.java (v1.7.252).
 *
 * El APK no implementa `extract`: usa `servers(videoType)` para consultar
 * los `_serverFn` de AfterDark con un payload JSON y construir servidores
 * con su vídeo ya resuelto. Se conserva el error de `extract` y se traduce
 * `servers` con la lista de hashes del APK.
 *
 * URL principal: https://afterdark.best
 */
import { Video, VideoServer, type VideoType } from "../models";
import { httpOk, withQuery } from "../core/http";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36";

const PROVIDER_HASHES: Array<[string, string]> = [
  ["Premium", "aa86800c3ec95e610210f8378c316734ee92a09ee00f8c708c1a06c616651e8f"],
  ["Raven (fdla)", "63e997074c73a7b57239e53ac7618f3e1ef81bda3f0ab47ee0ecc82bf0493904"],
  ["Willow (zekd)", "ffe22be1dcd9d941bd4d09121338c70500fc067dcd94b1168079ba789e7c46c4"],
  ["Alpha (lkua)", "d7ae23a39378ba1864d998d52c010e969f8344ebaebf97436d9c7bf3b592667d"],
  ["Yuna (msfu)", "24758778992d2473ae2618adf856f8902a675718eef18169c854d07d1fcad298"],
  ["Ive (iodv)", "70b726570a3111d2c6d51ae57139e4af4b69392ebbf32293c5d7f7ec53922cd5"],
  ["Lumi (redu)", "e818c6028fbd6b8c58ce3cdb1d8be2972ffa0a486361fc07b7e9d2bd0c2d95f2"],
  ["Beta (zele)", "e89c6cdf5d5296dd5f0e864a030efdfcaa1896773fb9f0d7e6926acaed7f4a86"],
  ["Bunny (ofsa)", "dc4cc6245be6fec3d7ea391bfac09cb5d4090e5135629b0e6e81bacd3d10e8dc"],
  ["Gamma (offi)", "c3ce337885c3aae80534c9fa298aae6a4b37fa0188c09238610beeacd553caf1"],
];

const PROXIES: Record<string, string> = {
  voe: "https://proxy.afterdark.baby/boom-clap?url=",
  vidmoly: "https://proxy.afterdark.baby/elizabeth-taylor?url=",
  uqload: "https://proxy.afterdark.baby/alejandro?url=",
  vidzy: "https://proxy.afterdark.baby/rolly?url=",
};

export class AfterDarkExtractor extends Extractor {
  readonly name = "AfterDark";
  readonly mainUrl: string = "https://afterdark.best";

  constructor(mainUrl = "") {
    super();
    if (mainUrl.trim()) this.mainUrl = mainUrl;
  }

  async extract(): Promise<Video> {
    throw new Error("AfterDark: direct extraction not supported. Use servers(videoType).");
  }

  /** Equivale a AfterDarkExtractor.servers. */
  async servers(type: VideoType): Promise<VideoServer[]> {
    const payload = this.buildPayload(type);
    const encoded = encodeURIComponent(payload);
    const servers: VideoServer[] = [];
    const seen = new Set<string>();

    for (const [providerName, hash] of PROVIDER_HASHES) {
      let body: string;
      try {
        const response = await httpOk(
          withQuery(`${this.mainUrl}/_serverFn/${hash}`, { payload: encoded }),
          {
            headers: {
              "User-Agent": USER_AGENT,
              "Referer": `${this.mainUrl}/`,
              "X-Requested-With": "XMLHttpRequest",
              "x-tsr-serverfn": "true",
            },
          },
        );
        body = response.body;
      } catch {
        continue;
      }

      const pairRegex = /"k":\[([^\]]+)\],"v":\[([^\]]+)\]/g;
      for (const match of body.matchAll(pairRegex)) {
        const keys = match[1].split(",").map((key: string) => key.trim().replace(/^"|"$/g, ""));
        const values: string[] = [];
        for (const value of match[2].matchAll(/"s":"([^"]*)"/g)) values.push(value[1]);
        if (keys.length !== values.length) continue;

        const data: Record<string, string> = {};
        keys.forEach((key: string, index: number) => (data[key] = values[index]));

        const service = (data.service ?? "").toLowerCase();
        let url = data.url ?? data.embedUrl;
        if (!url) continue;

        if (providerName === "Premium") {
          // Se conserva la URL original.
        } else if (PROXIES[service]) {
          url = PROXIES[service] + encodeURIComponent(url);
        } else if (!service || service === "unknown") {
          continue;
        }

        if (!url.startsWith("http") || seen.has(url)) continue;
        seen.add(url);

        const provider = data.provider ?? providerName.split(" ")[0];
        const quality = data.quality ?? "hd";
        const language = data.language ?? "vf";
        const video = new Video({
          source: url,
          type: url.includes(".m3u8") ? "hls" : "mp4",
          headers: {
            "Referer": `${this.mainUrl}/`,
            "User-Agent": USER_AGENT,
          },
        });
        servers.push(
          new VideoServer({
            id: `afd_${servers.length}`,
            name: `${provider} • ${quality} • ${language}`,
            video,
          }),
        );
      }
    }

    return servers;
  }

  private buildPayload(type: VideoType): string {
    let title = "";
    let kind = "movie";
    let id = "";
    let imdbId = "0";
    let year = "";
    let season = 0;
    let episode = 0;

    if (type.kind === "movie") {
      title = type.title ?? "";
      id = type.id;
      imdbId = type.imdbId ?? "0";
      year = (type.releaseDate ?? "").split("-")[0] ?? "";
    } else {
      kind = "tv";
      title = type.tvShow?.title ?? "";
      id = type.tvShow?.id ?? "";
      imdbId = type.tvShow?.imdbId ?? "0";
      // El modelo de TV no expone releaseDate; el APK usaba el de la serie.
      year = "";
      season = type.season ?? 0;
      episode = type.number ?? 0;
    }

    return (
      `{"t":{"t":10,"i":0,"p":{"k":["data"],"v":[{"t":10,"i":1,"p":` +
      `{"k":["title","type","tmdbId","imdbId","releaseYear","season","episode"],` +
      `"v":[{"t":1,"s":"${title}"},{"t":1,"s":"${kind}"},{"t":1,"s":"${id}"},` +
      `{"t":1,"s":"${imdbId}"},{"t":1,"s":"${year}"},{"t":2,"s":${season}},` +
      `{"t":2,"s":${episode}}]},"o":0}]},"o":0},"f":63,"m":[]}`
    );
  }
}
