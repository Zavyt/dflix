/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor VidPly
 * -------------------------
 * Traducción de VidPlyExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Cambia `/d/` por `/e/` (sin distinguir mayúsculas) y pide la página.
 *   2. Extrae la ruta `$.get('/pass_md5/…')` y el token de `return …?token=…&expiry=`.
 *   3. Pide la ruta pass_md5 con Referer del host.
 *   4. Si la respuesta termina en `~`, añade 10 caracteres aleatorios,
 *      `?token=…&expiry=<ahora>`.
 *
 * URL principal: https://vidply.com/
 */
import { Video } from "../models";
import { httpDoc, httpOk } from "../core/http";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

const ALLOWED_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";

export class VidPlyExtractor extends Extractor {
  readonly name = "VidPly";
  readonly mainUrl = "https://vidply.com/";

  async extract(link: string): Promise<Video> {
    const embedUrl = link.replace(/\/d\//gi, "/e/");

    const doc = await httpDoc(embedUrl, { headers: { "Accept": "text/html" } });
    const html = doc.html();

    const passPath = matchGroup(html, /\$\.get\('(\/pass_md5\/[^']*)'/);
    if (!passPath) throw new Error("Could not find pass_md5 endpoint");

    const token = matchGroup(html, /return\s*[^?]+\?token=([^&]+)&expiry=/);
    if (!token) throw new Error("Could not find token in makePlay function");

    const response = await httpOk(`${this.mainUrl.replace(/\/+$/, "")}${passPath}`, {
      headers: { "Referer": this.mainUrl },
    });

    const base = response.body.trim();
    if (!base) throw new Error("Empty video URL received");

    let source = base;
    if (base.endsWith("~")) {
      let random = "";
      for (let i = 0; i < 10; i++) {
        random += ALLOWED_CHARS[Math.floor(Math.random() * ALLOWED_CHARS.length)];
      }
      source += `${random}?token=${token}&expiry=${Date.now()}`;
    }

    return new Video({
      source,
      headers: {
        "Referer": this.mainUrl,
        "User-Agent": USER_AGENT,
      },
    });
  }
}
