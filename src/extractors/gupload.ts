/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Gupload
 * --------------------------
 * Traducción de GuploadExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Descarga la página con el User-Agent de Nekostream (Chrome 131).
 *   2. Busca el objeto `config`/`const config` y su `videoUrl`.
 *   3. Si no existe, reconstruye `_cfg = _dp/_xd("…")` con la clave `_p`
 *      (base64 tras `~` + XOR con la clave) y lee `videoUrl`.
 *
 * URL principal: https://gupload.xyz
 */
import { Video } from "../models";
import { httpText } from "../core/http";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export class GuploadExtractor extends Extractor {
  readonly name = "Gupload";
  readonly mainUrl = "https://gupload.xyz";

  async extract(link: string): Promise<Video> {
    const response = await httpText(link, {
      headers: { "User-Agent": USER_AGENT },
    });
    const html = response.body;

    let origin = this.mainUrl;
    try {
      const url = new URL(link);
      origin = `${url.protocol}//${url.host}`;
    } catch {
      origin = this.mainUrl;
    }

    const source =
      this.findDirectConfigVideoUrl(html) ?? this.findLegacyConfigVideoUrl(html);
    if (!source) throw new Error("Video URL not found in Gupload page");

    return new Video({
      source,
      headers: {
        "User-Agent": USER_AGENT,
        "Referer": origin,
      },
    });
  }

  private findDirectConfigVideoUrl(html: string): string | null {
    const configText =
      this.findObjectLiteralAfter(html, "const config") ??
      this.findObjectLiteralAfter(html, "var config") ??
      this.findObjectLiteralAfter(html, "let config");
    if (!configText) return null;

    try {
      const config = JSON.parse(configText) as { videoUrl?: string };
      const videoUrl = config.videoUrl ?? "";
      return videoUrl.trim() ? videoUrl : null;
    } catch {
      return null;
    }
  }

  private findLegacyConfigVideoUrl(html: string): string | null {
    const arrayBody = matchGroup(html, /_p\s*=\s*\[([^\]]+)]/);
    if (!arrayBody) return null;

    let key = "";
    for (const match of arrayBody.matchAll(/["']([^"']+)["']/g)) key += match[1];
    if (!key) return null;

    const encoded = matchGroup(html, /_cfg\s*=\s*_(?:dp|xd)\(["']([^"']+)["']\)/);
    if (!encoded) return null;

    const decoded = this.xd(encoded, key);
    if (!decoded) return null;

    try {
      const config = JSON.parse(decoded) as { videoUrl?: string };
      const videoUrl = config.videoUrl ?? "";
      return videoUrl.trim() ? videoUrl : null;
    } catch {
      return null;
    }
  }

  private findObjectLiteralAfter(text: string, marker: string): string | null {
    const markerIndex = text.indexOf(marker);
    if (markerIndex === -1) return null;
    const start = text.indexOf("{", markerIndex);
    if (start === -1) return null;

    let quote: string | null = null;
    let escaped = false;
    let depth = 0;
    for (let i = start; i < text.length; i++) {
      const char = text[i];
      if (quote) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === quote) quote = null;
      } else if (char === '"' || char === "'") {
        quote = char;
      } else if (char === "{") {
        depth++;
      } else if (char === "}") {
        depth--;
        if (depth === 0) return text.slice(start, i + 1);
      }
    }
    return null;
  }

  private xd(encoded: string, key: string): string | null {
    try {
      if (!encoded.includes("~")) return null;
      const bytes = Buffer.from(encoded.substring(encoded.indexOf("~") + 1), "base64");
      let result = "";
      for (let i = 0; i < bytes.length; i++) {
        result += String.fromCharCode(bytes[i] ^ key.charCodeAt(i % key.length));
      }
      return result;
    } catch {
      return null;
    }
  }
}
