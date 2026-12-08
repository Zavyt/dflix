/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Firestream
 * -----------------------------
 * Traducción de FirestreamExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Descarga el embed con UA Chrome 124 y Referer del host, guardando
 *      las cookies de la respuesta.
 *   2. Lee `#video-data` (JSON) y usa `video.signedVideoUrl` o
 *      `signedVideoSdUrl`.
 *   3. Si no hay URL, envía el `#token-blob` a `/api/videos/<slug>/resolve`.
 *   4. Devuelve la URL firmada y los subtítulos del JSON.
 *
 * URL principal: https://firestream.to
 */
import { Subtitle, Video } from "../models";
import { httpText, loadHtml } from "../core/http";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

interface FirestreamVideo {
  signedVideoUrl?: string | null;
  signedVideoSdUrl?: string | null;
  subtitles?: Array<{
    url?: string;
    label?: string;
    language?: string;
    default?: boolean;
  }> | null;
}

function stringValue(object: Record<string, unknown>, key: string): string | null {
  const value = object[key];
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function setCookies(headers: Headers): string[] {
  const withGetter = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof withGetter.getSetCookie === "function") return withGetter.getSetCookie();
  const single = headers.get("set-cookie");
  return single ? [single] : [];
}

export class FirestreamExtractor extends Extractor {
  readonly name = "Firestream";
  readonly mainUrl = "https://firestream.to";
  readonly aliasUrls = ["https://firestream.site"];

  async extract(link: string): Promise<Video> {
    const url = new URL(link);
    const origin = `${url.protocol}//${url.host}`;
    const slug = url.pathname.replace(/^\/+|\/+$/g, "").split("/").pop() ?? "";
    if (!slug) throw new Error("Firestream slug not found");

    const page = await httpText(link, {
      headers: {
        "User-Agent": USER_AGENT,
        "Accept": "text/html,application/xhtml+xml",
        "Referer": `${origin}/`,
      },
    });
    if (!page.ok) throw new Error(`Firestream embed HTTP ${page.status}`);
    if (!page.body.trim()) throw new Error("Firestream embed page is empty");

    const cookie = setCookies(page.headers)
      .map((line) => line.split(";")[0])
      .filter((line) => line.trim())
      .join("; ");

    const doc = loadHtml(page.body);
    const videoDataNode = doc("#video-data").first();

    let raw = (videoDataNode.html() ?? "").trim();
    if (!raw) raw = (videoDataNode.text() ?? "").trim();
    if (!raw) throw new Error("Firestream video-data not found");

    let parsed: { video?: FirestreamVideo | null };
    try {
      parsed = JSON.parse(raw) as { video?: FirestreamVideo | null };
    } catch (error) {
      throw new Error(`Firestream invalid video-data JSON: ${(error as Error).message}`, {
        cause: error,
      });
    }

    const video = parsed.video;
    if (!video) throw new Error("Firestream video object not found");

    let source = stringValue(video as Record<string, unknown>, "signedVideoUrl") ??
      stringValue(video as Record<string, unknown>, "signedVideoSdUrl");

    if (!source) {
      const tokenNode = doc("#token-blob").first();
      let blob = (tokenNode.html() ?? "").trim();
      if (!blob) blob = (tokenNode.text() ?? "").trim();
      if (!blob) throw new Error("Firestream token-blob not found");

      const resolve = await httpText(`${origin}/api/videos/${slug}/resolve`, {
        method: "POST",
        json: { blob },
        headers: {
          "User-Agent": USER_AGENT,
          "Accept": "application/json",
          "Content-Type": "application/json",
          "Origin": origin,
          "Referer": link,
          ...(cookie ? { "Cookie": cookie } : {}),
        },
      });

      if (!resolve.ok) {
        throw new Error(
          `Firestream resolve HTTP ${resolve.status}: ${resolve.body.slice(0, 250)}`,
        );
      }

      try {
        const resolved = JSON.parse(resolve.body) as Record<string, unknown>;
        source =
          stringValue(resolved, "signedVideoUrl") ??
          stringValue(resolved, "signedVideoSdUrl");
      } catch (error) {
        throw new Error(`Firestream invalid resolve JSON: ${(error as Error).message}`, {
          cause: error,
        });
      }
    }

    if (!source) throw new Error("Firestream signed video URL not found");

    const subtitles: Subtitle[] = [];
    for (const subtitle of video.subtitles ?? []) {
      if (!subtitle.url) continue;
      let file = subtitle.url;
      try {
        file = new URL(subtitle.url, `${origin}/`).toString();
      } catch {
        file = subtitle.url;
      }
      const label = subtitle.label ?? subtitle.language ?? "Subtitle";
      subtitles.push(
        new Subtitle({ label, file, default: subtitle.default === true }),
      );
    }

    return new Video({ source, subtitles });
  }
}
