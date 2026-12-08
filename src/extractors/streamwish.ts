/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor StreamWish
 * -----------------------------
 * Traducción de StreamWishExtractor.java (v1.7.252).
 *
 * El APK resuelve redirecciones con un WebView; aquí `fetch` las sigue y
 * se usa la URL final. Después:
 *   1. Desempaqueta los `<script>eval(...)</script>` y se queda con el que
 *      contiene `m3u8`.
 *   2. Ordena los `hlsN`/`file` por calidad descendente y usa el primero.
 *   3. Añade los subtítulos captions de `tracks: […]`.
 *
 * URL principal: https://streamwish.to
 */
import { Subtitle, Video } from "../models";
import { httpText, loadHtml } from "../core/http";
import { JsUnpacker } from "../core/js-unpacker";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export class StreamWishExtractor extends Extractor {
  readonly name: string = "Streamwish";
  readonly mainUrl: string = "https://streamwish.to";
  readonly aliasUrls = [
    "https://streamwish.com",
    "https://streamwish.to",
    "https://ajmidyad.sbs",
    "https://khadhnayad.sbs",
    "https://yadmalik.sbs",
    "https://hayaatieadhab.sbs",
    "https://kharabnahs.sbs",
    "https://atabkhha.sbs",
    "https://atabknha.sbs",
    "https://atabknhk.sbs",
    "https://atabknhs.sbs",
    "https://abkrzkr.sbs",
    "https://abkrzkz.sbs",
    "https://wishembed.pro",
    "https://mwish.pro",
    "https://strmwis.xyz",
    "https://awish.pro",
    "https://dwish.pro",
    "https://vidmoviesb.xyz",
    "https://embedwish.com",
    "https://cilootv.store",
    "https://uqloads.xyz",
    "https://tuktukcinema.store",
    "https://doodporn.xyz",
    "https://ankrzkz.sbs",
    "https://volvovideo.top",
    "https://streamwish.site",
    "https://wishfast.top",
    "https://ankrznm.sbs",
    "https://sfastwish.com",
    "https://eghjrutf.sbs",
    "https://eghzrutw.sbs",
    "https://playembed.online",
    "https://egsyxurh.sbs",
    "https://egtpgrvh.sbs",
    "https://flaswish.com",
    "https://obeywish.com",
    "https://cdnwish.com",
    "https://javsw.me",
    "https://cinemathek.online",
    "https://trgsfjll.sbs",
    "https://fsdcmo.sbs",
    "https://anime4low.sbs",
    "https://mohahhda.site",
    "https://ma2d.store",
    "https://dancima.shop",
    "https://swhoi.com",
    "https://gsfqzmqu.sbs",
    "https://jodwish.com",
    "https://swdyu.com",
    "https://strwish.com",
    "https://asnwish.com",
    "https://wishonly.site",
    "https://playerwish.com",
    "https://katomen.store",
    "https://streamwish.fun",
    "https://swishsrv.com",
    "https://iplayerhls.com",
    "https://hlsflast.com",
    "https://4yftwvrdz7.sbs",
    "https://ghbrisk.com",
    "https://eb8gfmjn71.sbs",
    "https://cybervynx.com",
    "https://edbrdl7pab.sbs",
    "https://stbhg.click",
    "https://dhcplay.com",
    "https://gradehgplus.com",
    "https://ultpreplayer.com",
    "https://hglink.to",
    "https://haxloppd.com",
    "https://streamwish.club",
    "https://streamwish.cc",
    "https://streamwish.biz",
    "https://swish.site",
    "https://wishon.site",
    "https://vidwish.site",
    "https://awish.top",
    "https://dwish.top",
    "https://mwish.top",
  ];

  protected referer = "";

  async extract(link: string): Promise<Video> {
    if (!this.referer) {
      try {
        const url = new URL(link);
        this.referer = `${url.protocol}//${url.host}/`;
      } catch {
        this.referer = this.mainUrl;
      }
    }

    const response = await httpText(link, {
      headers: { "referer": this.referer },
    });
    const finalUrl = response.url || link;
    const html = response.body;

    const unpacked = this.findPackedStream(html);
    if (!unpacked) throw new Error("Can't retrieve script");

    const candidates: Array<[number, string]> = [];
    const sourceRegex =
      /(?:["']?hls(\d*)["']?|["']?file["']?)\s*[:=]\s*["']((?:https?:\/\/|\/)[^"']+\.m3u8[^"']*)["']/g;
    for (const match of unpacked.matchAll(sourceRegex)) {
      const quality = Number.parseInt(match[1] || "0", 10);
      candidates.push([Number.isFinite(quality) ? quality : 0, match[2]]);
    }
    candidates.sort((a, b) => b[0] - a[0]);

    let source = candidates[0]?.[1];
    if (!source) throw new Error("Can't retrieve m3u8");

    let origin = this.mainUrl;
    try {
      const parsed = new URL(finalUrl);
      origin = `https://${parsed.host}`;
      if (source.startsWith("/")) source = `${parsed.protocol}//${parsed.host}${source}`;
    } catch {
      // Se conserva el origen principal.
    }

    const tracks = matchGroup(unpacked, /tracks:\s*\[(.*?)]/) ?? "";
    const subtitles: Subtitle[] = [];
    for (const match of tracks.matchAll(
      /file:\s*"(.*?)"(?:,label:\s*"(.*?)")?,kind:\s*"(.*?)"/g,
    )) {
      if (match[3] !== "captions") continue;
      subtitles.push(new Subtitle({ label: match[2] ?? "", file: match[1] }));
    }

    return new Video({
      source,
      subtitles,
      headers: {
        "Referer": this.referer,
        "Origin": origin,
        "User-Agent": USER_AGENT,
        "Accept": "*/*",
        "Accept-Language": "en-US,en;q=0.5",
        "Connection": "keep-alive",
      },
    });
  }

  /** Devuelve el primer script desofuscado que contiene `m3u8`. */
  private findPackedStream(html: string): string | null {
    const scripts = html.matchAll(/<script .*?>(eval[\s\S]*?)<\/script>/g);
    for (const script of scripts) {
      const unpacked = new JsUnpacker(script[1]).unpack();
      if (unpacked?.includes("m3u8")) return unpacked;
    }
    return null;
  }
}

/** Variante uqloads.xyz, que permite fijar el Referer antes de extraer. */
export class UqloadsXyz extends StreamWishExtractor {
  readonly name: string = "Uqloads";
  readonly mainUrl: string = "https://uqloads.xyz";

  async extractWithReferer(link: string, referer: string): Promise<Video> {
    this.referer = referer;
    return this.extract(link);
  }
}

export class SwiftPlayersExtractor extends StreamWishExtractor {
  readonly name: string = "SwiftPlayer";
  readonly mainUrl: string = "https://swiftplayers.com/";
}

export class SwishExtractor extends StreamWishExtractor {
  readonly name: string = "Swish";
  readonly mainUrl: string = "https://swishsrv.com/";
}

export class HlswishExtractor extends StreamWishExtractor {
  readonly name: string = "Hlswish";
  readonly mainUrl: string = "https://hlswish.com/";
}

export class PlayerwishExtractor extends StreamWishExtractor {
  readonly name: string = "Playerwish";
  readonly mainUrl: string = "https://playerwish.com/";
}
