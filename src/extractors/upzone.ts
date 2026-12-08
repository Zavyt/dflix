/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Upzone
 * -------------------------
 * Traducción de UpzoneExtractor.java (v1.7.252).
 *
 * El APK resuelve redirecciones con un WebView; aquí `fetch` las sigue.
 * Después busca un `.m3u8` directo o un enlace delegado (botón, iframe,
 * `source` o URL en scripts) y lo resuelve con el registro.
 *
 * URL principal: https://upzone.cc
 */
import { Video } from "../models";
import { httpDoc, httpText } from "../core/http";
import { JsUnpacker } from "../core/js-unpacker";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const DIRECT_PATTERNS = [
  /["']file["']\s*[:=]\s*["']((?:https?:\/\/|\/)[^"']+\.m3u8[^"']*)["']/,
  /["']src["']\s*[:=]\s*["']((?:https?:\/\/|\/)[^"']+\.m3u8[^"']*)["']/,
  /["']hls\d*["']\s*[:=]\s*["']((?:https?:\/\/|\/)[^"']+\.m3u8[^"']*)["']/,
  /source\s*=\s*["']((?:https?:\/\/|\/)[^"']+\.m3u8[^"']*)["']/,
  /(https?:\/\/[^"'\\\s]+\.m3u8[^"'\\\s<]*)/,
];

export class UpzoneExtractor extends Extractor {
  readonly name = "Upzone";
  readonly mainUrl = "https://upzone.cc";
  readonly aliasUrls = [
    "https://upzone.to",
    "https://upzone.net",
    "https://upzone.link",
  ];

  async extract(link: string): Promise<Video> {
    const response = await httpText(link, { headers: { "User-Agent": USER_AGENT } });
    const resolved = response.url || link;
    const pageUrl = resolved.includes("upzone") ? resolved : link;

    const referer = this.buildReferer(link);
    const doc = await httpDoc(pageUrl, {
      headers: {
        "Referer": referer,
        "User-Agent": USER_AGENT,
      },
    });

    const direct = this.extractDirectSource(doc.html(), pageUrl);
    if (direct) return this.buildVideo(direct, pageUrl);

    const delegated = this.extractDelegatedLink(doc, pageUrl);
    if (!delegated) throw new Error("Upzone source not found");

    const { extractors } = await import("./index");
    return extractors.extract(delegated);
  }

  private extractDirectSource(html: string, pageUrl: string): string | null {
    for (const pattern of DIRECT_PATTERNS) {
      const found = this.lastGroup(html, pattern);
      if (found) return this.absolutize(found, pageUrl);
    }

    const packed = /(eval\(function\(p,a,c,k,e,d\).*?<\/script>)/s.exec(html)?.[1];
    if (packed) {
      const unpacked = new JsUnpacker(packed.split("</script>")[0]).unpack() ?? "";
      for (const pattern of DIRECT_PATTERNS) {
        const found = this.lastGroup(unpacked, pattern);
        if (found) return this.absolutize(found, pageUrl);
      }
    }
    return null;
  }

  private extractDelegatedLink(doc: ReturnType<typeof httpDoc> extends Promise<infer T> ? T : never, pageUrl: string): string | null {
    const candidates: Array<string | undefined> = [
      doc("a.buttonprch[href]").first().attr("href"),
      doc("iframe[src]").first().attr("src"),
      doc("source[src]").first().attr("src"),
    ];

    for (const script of doc("script").toArray()) {
      const data = doc(script).html() ?? "";
      const url = /https?:\/\/[^"'\\\s<]+/.exec(data)?.[0];
      if (url) {
        candidates.push(url);
        break;
      }
    }

    const found = candidates.find((candidate) => candidate && candidate.trim());
    return found ? this.absolutize(found, pageUrl) : null;
  }

  private buildVideo(source: string, pageUrl: string): Video {
    let origin = this.mainUrl;
    try {
      const url = new URL(pageUrl);
      origin = `${url.protocol}//${url.host}`;
    } catch {
      origin = this.mainUrl;
    }

    return new Video({
      source,
      headers: {
        "Referer": `${origin}/`,
        "Origin": origin,
        "User-Agent": USER_AGENT,
        "Accept": "*/*",
      },
    });
  }

  private buildReferer(link: string): string {
    try {
      const url = new URL(link);
      const reff = url.searchParams.get("reff");
      if (reff?.trim()) return reff.startsWith("http") ? reff : `https://${reff}/`;
      return `${url.protocol}//${url.host}/`;
    } catch {
      return this.mainUrl;
    }
  }

  private absolutize(value: string, pageUrl: string): string {
    if (value.startsWith("http://") || value.startsWith("https://")) return value;
    if (value.startsWith("//")) return "https:" + value;
    if (!value.startsWith("/")) return value;
    try {
      const url = new URL(pageUrl);
      return `${url.protocol}//${url.host}${value}`;
    } catch {
      return value;
    }
  }

  private lastGroup(value: string, pattern: RegExp): string | null {
    const match = pattern.exec(value);
    if (!match) return null;
    return match[match.length - 1] ?? match[0] ?? null;
  }
}
