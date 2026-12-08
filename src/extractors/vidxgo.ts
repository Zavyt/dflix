/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor VidxGo
 * -------------------------
 * Traducción de VidxGoExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. GET del enlace con Referer del host y UA Chrome 120.
 *   2. Para `/t/` toma `"url"` y `"expire"` de la respuesta.
 *   3. Para películas recorre los scripts `(function(){…})();`, decodifica
 *      `atob(...)` con XOR usando `var k`, y extrae `currentSrc`.
 *   4. Devuelve el vídeo con `maintainToken` y las cabeceras del APK.
 *
 * El refresco periódico de token (`TokenManager` + corrutinas) no aplica a
 * este runtime; se conserva la URL y `maintainToken`.
 *
 * URL principal: https://v.vidxgo.co
 */
import { Video } from "../models";
import { httpText } from "../core/http";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36";

export class VidxGoExtractor extends Extractor {
  readonly name = "VidxGo";
  readonly mainUrl = "https://v.vidxgo.co";

  async extract(link: string): Promise<Video> {
    const url = new URL(link);
    const origin = `${url.protocol}//${url.host}/`;

    const response = await httpText(link, {
      headers: {
        "Referer": origin,
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
          "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        ...(link.includes("/t/") ? {} : { "sec-fetch-dest": "iframe" }),
      },
    });
    const html = response.body;

    if (link.includes("/t/")) {
      const raw = matchGroup(html, /"url"\s*:\s*"([^"]+)"/);
      if (!raw) throw new Error("VidxGo: Could not find url in TV series response");
      return this.video(raw.replaceAll("\\/", "/"));
    }

    let source: string | null = null;
    const scripts = html.matchAll(
      /<script[\s\S]*?>[\s\S]*?\(function\(\)\s*\{[\s\S]*?\}\s*\)\(\);[\s\S]*?<\/script>/gi,
    );
    for (const script of scripts) {
      const key = matchGroup(script[0], /var\s+k\s*=\s*['"]([^'"]+)['"]/);
      const encoded = matchGroup(script[0], /atob\(['"]([^'"]+)['"]\)/);
      if (!key || !encoded) continue;

      try {
        const bytes = Buffer.from(encoded, "base64");
        let decoded = "";
        for (let i = 0; i < bytes.length; i++) {
          decoded += String.fromCharCode(
            (key.charCodeAt(i % key.length) & 255) ^ (bytes[i] & 255),
          );
        }
        const current = matchGroup(decoded, /currentSrc\s*=\s*['"]([^'"]+)['"]/);
        if (current) {
          source = current;
          break;
        }
      } catch {
        // Se prueba el siguiente script.
      }
    }

    if (!source) throw new Error("VidxGo: Could not find currentSrc in any encrypted script");
    return this.video(source.replaceAll("\\/", "/"));
  }

  private video(source: string): Video {
    return new Video({
      source,
      maintainToken: true,
      headers: {
        "origin": "https://v.vidxgo.co",
        "referer": "https://v.vidxgo.co/",
        "sec-fetch-dest": "empty",
        "sec-fetch-site": "cross-site",
        "User-Agent": USER_AGENT,
      },
    });
  }
}
