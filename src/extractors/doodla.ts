/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor DoodStream (DoodLa)
 * --------------------------------------
 * Traducción de DoodLaExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Cambia `/d/` por `/e/` y descarga la página con cabeceras de
 *      navegador y Referer del enlace original.
 *   2. Localiza la ruta `/pass_md5/…` y el token de la página.
 *   3. Pide esa ruta con Range y Referer de la página.
 *   4. Compone prefijo + 10 caracteres aleatorios + `?token=…&expiry=…`.
 *   5. Devuelve el vídeo con Referer, Origin, User-Agent móvil y cookies.
 *
 * El Java descompilado tenía invertida la comprobación de respuesta vacía
 * (`if (!isBlank) throw`); aquí se lanza cuando está vacía, que es el
 * comportamiento coherente con el mensaje "Empty Dood pass_md5 response".
 *
 * URL principal: https://dood.la
 */
import { Video } from "../models";
import { getCookieHeader, httpOk } from "../core/http";
import { matchGroup, substringAfterLast } from "../core/utils";
import { Extractor } from "./base";

const BROWSER_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
};

const PLAYBACK_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) " +
  "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

function originOf(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return "";
  }
}

function randomString(length: number): string {
  let result = "";
  for (let i = 0; i < length; i++) {
    result += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  }
  return result;
}

export class DoodLaExtractor extends Extractor {
  readonly name = "DoodStream";
  readonly mainUrl: string = "https://dood.la";
  readonly aliasUrls = [
    "https://dsvplay.com",
    "https://mikaylaarealike.com",
    "https://myvidplay.com",
    "https://playmogo.com",
    "https://do7go.com",
    "https://d000d.com",
  ];

  async extract(link: string): Promise<Video> {
    const embedUrl = link.replaceAll("/d/", "/e/");

    const page = await httpOk(embedUrl, {
      headers: { ...BROWSER_HEADERS, "Referer": link },
    });
    const pageUrl = page.url || embedUrl;
    const baseUrl = originOf(pageUrl);
    const html = page.body;

    const passPath = matchGroup(html, /\/pass_md5\/[^'"\s<]+/);
    if (!passPath) throw new Error("Could not find md5 path");

    const token = matchGroup(html, /[?&]token=([A-Za-z0-9_-]+)/);
    const passUrl = baseUrl + passPath;

    const pass = await httpOk(passUrl, {
      headers: {
        "User-Agent": BROWSER_HEADERS["User-Agent"],
        "Accept": "*/*",
        "Range": "bytes=0-",
        "Referer": pageUrl,
      },
    });

    const prefix = pass.body.trim();
    if (!prefix) throw new Error("Empty Dood pass_md5 response");

    const finalToken = token ?? substringAfterLast(passUrl, "/");
    const source = `${prefix}${randomString(10)}?token=${finalToken}&expiry=${Date.now()}`;

    const cookie = getCookieHeader(pageUrl).trim();
    const headers: Record<string, string> = {
      "Referer": pageUrl,
      "Origin": baseUrl,
      "User-Agent": PLAYBACK_USER_AGENT,
      "Accept": "*/*",
    };
    if (cookie) headers["Cookie"] = cookie;

    return new Video({ source, headers });
  }
}

/** Variante del APK para dood.li (misma lógica, otra URL base). */
export class DoodLiExtractor extends DoodLaExtractor {
  readonly mainUrl = "https://dood.li";
}

/** Variante del APK para vide0.net (misma lógica, otra URL base). */
export class DoodExtractor extends DoodLaExtractor {
  readonly mainUrl = "https://vide0.net";
}
