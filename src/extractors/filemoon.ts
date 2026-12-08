/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Filemoon
 * ---------------------------
 * Filemoon (Byse) sirve una SPA que construye la URL del HLS después de
 * pulsar el botón central y resolver una prueba de trabajo en JavaScript
 * (`sha256-leading-zero-bits`). No hay un enlace directo en el HTML, así
 * que se usa el navegador de respaldo: abre el embed, pulsa el player y
 * captura la petición `.m3u8`.
 *
 * Si el sitio mostrara un captcha humano, el navegador se queda esperando
 * y el extractor devuelve un error claro; no se intenta saltar captchas.
 * Con `DFLIX_BROWSER_HEADLESS=0` + Xvfb el flujo corre en una pantalla
 * virtual y puede resolverse manualmente por VNC si hiciera falta.
 *
 * URL principal: https://filemoon.site
 */
import { Video } from "../models";
import { BROWSER_USER_AGENT, resolveMediaFromEmbed } from "../core/browser";
import { Extractor } from "./base";

export class FilemoonExtractor extends Extractor {
  readonly name = "Filemoon";
  readonly mainUrl = "https://filemoon.site";
  readonly aliasUrls = [
    "https://bf0skv.org",
    "https://bysejikuar.com",
    "https://moflix-stream.link",
    "https://bysezoxexe.com",
    "https://bysebuho.com",
    "https://filemoon.sx",
    "https://bysekoze.com",
    "https://bysesayeveum.com",
    "https://bysezejataos.com",
    "https://byselapuix.com",
    "https://bysesukior.com",
  ];

  async extract(link: string): Promise<Video> {
    const media = await resolveMediaFromEmbed(link, {
      referer: this.mainUrl,
      timeout: Math.max(20_000, Number(process.env.DFLIX_PLAYER_TIMEOUT || 45_000)),
    });

    const source = media.url;
    if (!source) throw new Error("Filemoon: no se encontró la URL del vídeo");

    let referer = media.referer || this.mainUrl;
    try {
      referer = new URL(media.referer || link).origin + "/";
    } catch {
      // Se conserva el referer capturado.
    }

    return new Video({
      source,
      type: /\.m3u8(?:[?#]|$)/i.test(source) ? "hls" : "mp4",
      headers: {
        // SprintCDN (Filemoon) devuelve 404 si el User-Agent no coincide
        // con el del navegador que resolvió el challenge.
        "User-Agent": BROWSER_USER_AGENT,
        "Referer": referer,
      },
    });
  }
}
