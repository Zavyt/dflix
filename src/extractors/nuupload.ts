/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Nuupload
 * ---------------------------
 * Traducción de NuuploadExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Si el enlace trae `?url=`, resuelve ese enlace con el registro.
 *   2. Descarga la página y reúne HTML + scripts (desempaquetados).
 *   3. Busca un enlace delegado (iframe, botón, meta refresh, redirección
 *      JS o base64 `aHR0…`) y lo resuelve con el registro.
 *   4. Si no, busca `.m3u8`/`.mp4` directo, incluido el ofuscado con
 *      `String.fromCharCode(parseInt(atob(...)) - N)`, y resuelve la URL
 *      final de redirección.
 *
 * URL principal: https://nupload.top/
 */
import { Subtitle, Video } from "../models";
import { httpText, loadHtml } from "../core/http";
import { JsUnpacker } from "../core/js-unpacker";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const DIRECT_PATTERNS = [
  /["']file["']\s*[:=]\s*["']((?:https?:\/\/|\/)[^"']+\.(?:m3u8|mp4)[^"']*)["']/i,
  /["']src["']\s*[:=]\s*["']((?:https?:\/\/|\/)[^"']+\.(?:m3u8|mp4)[^"']*)["']/i,
  /["']hls\d*["']\s*[:=]\s*["']((?:https?:\/\/|\/)[^"']+\.m3u8[^"']*)["']/i,
  /sources?\s*:\s*\[\s*\{[^}]*file\s*:\s*["']((?:https?:\/\/|\/)[^"']+)["']/i,
  /(https?:\/\/[^"'\\\s<]+\.m3u8[^"'\\\s<]*)/i,
  /(https?:\/\/[^"'\\\s<]+\.mp4[^"'\\\s<]*)/i,
];

const DELEGATED_PATTERNS = [
  /window\.location(?:\.href|\.replace)?\(['"]([^'"]+)['"]\)/i,
  /window\.location\.href\s*=\s*['"]([^'"]+)['"]/i,
  /location\.href\s*=\s*['"]([^'"]+)['"]/i,
  /["']((?:https?:)?\/\/[^"'\\\s<]+(?:voe|streamtape|filemoon|vidhide|streamwish|upzone|nupload)[^"'\\\s<]*)["']/i,
];

function safeBase64(value: string): string | null {
  try {
    return Buffer.from(value, "base64").toString("utf8").trim();
  } catch {
    return null;
  }
}

export class NuuploadExtractor extends Extractor {
  readonly name = "Nuupload";
  readonly mainUrl = "https://nupload.top/";
  readonly aliasUrls = [
    "https://nupupload.top/",
    "https://nupload.top",
    "https://ap.nupload.me/",
    "https://nupload.me/",
  ];

  async extract(link: string): Promise<Video> {
    const directParam = this.decodeUrlParameter(link);
    if (directParam) {
      const { extractors } = await import("./index");
      return extractors.extract(directParam);
    }

    const page = await httpText(link, {
      headers: {
        "User-Agent": USER_AGENT,
        "Referer": this.mainUrl,
      },
    });
    const html = page.body;
    const finalUrl = page.url || link;
    const doc = loadHtml(html);

    const candidates = this.buildCandidates(html, doc);

    const delegated = this.findDelegatedLink(doc, finalUrl, candidates);
    if (delegated) {
      const { extractors } = await import("./index");
      return extractors.extract(delegated);
    }

    const direct = this.findDirectSource(doc, finalUrl, candidates);
    if (!direct) throw new Error("No playable source found for Nuupload");

    const source = await this.resolvePlayableUrl(direct, finalUrl);
    const type = source.toLowerCase().includes(".m3u8") ||
      this.isLikelyHlsSessionUrl(source, finalUrl, candidates)
      ? "hls"
      : source.toLowerCase().includes(".mp4")
        ? "mp4"
        : null;

    let origin = this.mainUrl;
    try {
      const url = new URL(finalUrl);
      origin = `${url.protocol}//${url.host}`;
    } catch {
      origin = this.mainUrl;
    }

    const subtitles: Subtitle[] = [];
    doc("track[src]").each((_, element) => {
      const file = (doc(element).attr("src") ?? "").trim();
      if (!file) return;
      const label =
        doc(element).attr("label") ||
        doc(element).attr("srclang") ||
        "Subtitle";
      const isDefault = doc(element).attr("default") !== undefined;
      subtitles.push(
        new Subtitle({
          label,
          file: this.absolutize(file, finalUrl),
          default: isDefault,
          initialDefault: isDefault,
        }),
      );
    });

    return new Video({
      source,
      subtitles,
      type,
      headers: {
        "Referer": `${origin}/`,
        "Origin": origin,
      },
    });
  }

  private buildCandidates(html: string, doc: ReturnType<typeof loadHtml>): string[] {
    const candidates = [html];
    doc("script").each((_, element) => {
      const data = doc(element).html() ?? "";
      if (!data.trim()) return;
      const unpacker = new JsUnpacker(data);
      const unpacked = unpacker.detect() ? unpacker.unpack() : null;
      if (unpacked) candidates.push(unpacked);
      candidates.push(data);
    });
    return [...new Set(candidates)];
  }

  private findDelegatedLink(
    doc: ReturnType<typeof loadHtml>,
    pageUrl: string,
    candidates: string[],
  ): string | null {
    const directCandidates: Array<string | undefined> = [
      doc("iframe[src]").first().attr("src"),
      doc("a[href*='embed'], a[href*='watch'], a[href*='voe'], a[href*='filemoon']").first().attr("href"),
    ];
    const refresh = doc("meta[http-equiv=refresh]").first().attr("content");
    if (refresh) directCandidates.push(refresh.substring(refresh.indexOf("url=") + 4));

    for (const candidate of directCandidates) {
      if (!candidate) continue;
      const normalized = this.normalizeDelegatedCandidate(candidate, pageUrl);
      if (normalized) return normalized;
    }

    for (const html of candidates) {
      for (const pattern of DELEGATED_PATTERNS) {
        for (const match of html.matchAll(new RegExp(pattern.source, pattern.flags + "g"))) {
          const value = match[match.length - 1] ?? "";
          const normalized = this.normalizeDelegatedCandidate(value, pageUrl);
          if (normalized) return normalized;
        }
      }

      for (const encoded of html.matchAll(/["'](aHR0[a-zA-Z0-9+/=]{20,})["']/g)) {
        const decoded = safeBase64(encoded[1]);
        if (!decoded) continue;
        const normalized = this.normalizeDelegatedCandidate(decoded, pageUrl);
        if (normalized) return normalized;
      }
    }
    return null;
  }

  private findDirectSource(
    doc: ReturnType<typeof loadHtml>,
    pageUrl: string,
    candidates: string[],
  ): string | null {
    const element = doc("source[src], video[src]").first();
    const attr = element.attr("src")?.trim();
    if (attr) return this.absolutize(attr, pageUrl);

    for (const html of candidates) {
      const obfuscated = this.extractObfuscatedSource(html, pageUrl);
      if (obfuscated) return obfuscated;

      for (const pattern of DIRECT_PATTERNS) {
        const match = pattern.exec(html);
        const value = match?.[match.length - 1];
        if (value?.trim()) return this.absolutize(value, pageUrl);
      }

      for (const encoded of html.matchAll(/["'](aHR0[a-zA-Z0-9+/=]{20,})["']/g)) {
        const decoded = safeBase64(encoded[1]);
        if (!decoded?.startsWith("http")) continue;
        if (decoded.includes(".m3u8") || decoded.includes(".mp4")) {
          return this.absolutize(decoded, pageUrl);
        }
      }
    }
    return null;
  }

  private extractObfuscatedSource(html: string, pageUrl: string): string | null {
    const offset = Number.parseInt(
      matchGroup(
        html,
        /String\.fromCharCode\(parseInt\(atob\(value\)\.replace\(\/\\D\/g,''\)\)\s*-\s*(\d+)\)/,
      ) ?? "",
      10,
    );
    if (!Number.isFinite(offset)) return null;

    const arrayBody = matchGroup(
      html,
      /var\s+\w+\s*=\s*\[((?:"[^"]*"|'[^']*')(?:\s*,\s*(?:"[^"]*"|'[^']*'))*)]/,
    );
    if (!arrayBody) return null;

    const parts: string[] = [];
    for (const literal of arrayBody.matchAll(/["']([^"']+)["']/g)) parts.push(literal[1]);
    if (parts.length === 0) return null;

    let decoded = "";
    for (const part of parts) {
      const value = safeBase64(part);
      if (!value) continue;
      const digits = value.replace(/\D/g, "");
      const parsed = Number.parseInt(digits, 10);
      if (Number.isFinite(parsed)) decoded += String.fromCharCode(parsed - offset);
    }

    decoded = decoded.trim();
    if (!decoded.startsWith("http")) return null;

    const session = matchGroup(html, /var\s+sesz\s*=\s*["']([^"']+)["']/);
    if (session?.trim()) {
      decoded += `${decoded.includes("?") ? "&" : "?"}s=${session.trim()}`;
    }
    return this.absolutize(decoded, pageUrl);
  }

  private isLikelyHlsSessionUrl(source: string, pageUrl: string, candidates: string[]): boolean {
    if (!pageUrl.includes("/watch/") || !source.includes("?s=")) return false;
    return candidates.some((html) => {
      const lower = html.toLowerCase();
      return (
        (lower.includes("jwplayer(") && lower.includes('type:"hls"')) ||
        lower.includes("type:'hls'") ||
        lower.includes('type:"application/vnd.apple.mpegurl"') ||
        (lower.includes("file:") && lower.includes("?s="))
      );
    });
  }

  private async resolvePlayableUrl(source: string, pageUrl: string): Promise<string> {
    if (!source.startsWith("http")) return source;
    try {
      const url = new URL(pageUrl);
      const origin = `${url.protocol}//${url.host}`;
      const response = await httpText(source, {
        headers: {
          "User-Agent": USER_AGENT,
          "Referer": `${origin}/`,
          "Origin": origin,
          "Accept": "*/*",
        },
      });
      return response.url || source;
    } catch {
      return source;
    }
  }

  private normalizeDelegatedCandidate(candidate: string, pageUrl: string): string | null {
    let value = candidate.trim().replace(/^src=/, "").replace(/^["']|["']$/g, "");
    if (!value.trim()) return null;

    const wrapped = this.decodeUrlParameter(value);
    if (wrapped) return wrapped;

    value = this.absolutize(value, pageUrl);
    if (!value.startsWith("http") || value === pageUrl || this.isInternalUrl(value)) return null;
    return value;
  }

  private decodeUrlParameter(candidate: string): string | null {
    try {
      const value = new URL(candidate).searchParams.get("url");
      if (!value) return null;
      const decoded = decodeURIComponent(value);
      return decoded.startsWith("http") ? decoded : null;
    } catch {
      return null;
    }
  }

  private absolutize(value: string, pageUrl: string): string {
    const trimmed = value.trim();
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) return trimmed;
    if (trimmed.startsWith("//")) return "https:" + trimmed;
    if (!trimmed.startsWith("/")) return trimmed;
    try {
      const url = new URL(pageUrl);
      return `${url.protocol}//${url.host}${trimmed}`;
    } catch {
      return trimmed;
    }
  }

  private isInternalUrl(url: string): boolean {
    try {
      const host = new URL(url).hostname.toLowerCase();
      return (
        host.includes("nupload.top") ||
        host.includes("nupload.me") ||
        host.includes("nupupload.top")
      );
    } catch {
      return false;
    }
  }
}
