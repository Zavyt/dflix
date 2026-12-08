/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor MixDrop
 * -------------------------
 * Traducción de MixDropExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Normaliza dominios antiguos (mixdrop.vip/si → mxdrop.click) y las
 *      rutas /emb/ y /f/ a /e/.
 *   2. Descarga la página del reproductor con Referer del host.
 *   3. Desempaqueta el `eval(function(p,a,c,k,e,d)…)` y busca `wurl`.
 *   4. Devuelve la URL directa con el User-Agent del APK.
 *
 * URL principal: https://mixdrop.co
 */
import { Video } from "../models";
import { httpOk } from "../core/http";
import { JsUnpacker } from "../core/js-unpacker";
import { Extractor } from "./base";

const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

export class MixDropExtractor extends Extractor {
  readonly name = "MixDrop";
  readonly mainUrl = "https://mixdrop.co";
  readonly aliasUrls = [
    "https://mixdrop.bz",
    "https://mixdrop.ag",
    "https://mixdrop.ch",
    "https://mixdrop.to",
    "https://mixdrop.cv",
    "https://mxdrop.to",
    "https://mixdrop.club",
    "https://m1xdrop.net",
    "https://miiixdrop.net",
    "https://miixdrop.net",
    "https://mxdrop.click",
    "https://mixdrop.vip",
    "https://mixdrop.si",
  ];
  readonly rotatingDomain = [/^md[3bfyz][a-z0-9]*\.[a-z0-9]+/i];

  async extract(link: string): Promise<Video> {
    // Normalización literal del Java.
    let url = link
      .replaceAll("mixdrop.vip", "mxdrop.click")
      .replaceAll("mixdrop.si", "mxdrop.click")
      .replaceAll("/emb/", "/e/")
      .replaceAll("/f/", "/e/")
      .replaceAll(".club/", ".ag/");

    const canonical = /^(https?:\/\/[^/]+\/e\/[^/?#]+).*$/i.exec(url);
    if (canonical) url = canonical[1];

    const response = await httpOk(url, {
      headers: {
        "User-Agent": DEFAULT_USER_AGENT,
        "Accept":
          "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
        "Accept-Language": "it-IT,it;q=0.9,en-US;q=0.8,en;q=0.7",
        "X-Requested-With": "XMLHttpRequest",
        "Referer": this.mainUrl,
      },
    });

    let html = response.body;
    const packed = /(eval\(function\(p,a,c,k,e,d\)[\s\S]*?)<\/script>/i.exec(html);
    if (packed) {
      const unpacked = new JsUnpacker(packed[1]).unpack();
      if (unpacked) html = unpacked;
    }

    const sourceMatch = /wurl.*?=.*?"(.*?)";/i.exec(html);
    if (!sourceMatch?.[1]) throw new Error("MixDrop: Source not found");

    let source = sourceMatch[1];
    if (source.startsWith("//")) source = "https:" + source;
    else if (!source.startsWith("http")) source = "https://" + source;

    return new Video({
      source,
      headers: { "User-Agent": DEFAULT_USER_AGENT },
      extraBuffering: true,
    });
  }
}
