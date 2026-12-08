/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Turbovid
 * ---------------------------
 * Traducción de TurbovidExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. GET de la página con cabeceras de Chrome 131.
 *   2. Extrae `hash`, `id` y `fname`; espera 5,5 s.
 *   3. POST a `/<id>` con `op=download1`, `imhuman=Proceed to video` y
 *      cookie `file_id=<hash antes de ->; aff=5`.
 *   4. Desempaqueta el `eval(function(p,a,c,k,e,…))` de la respuesta y
 *      devuelve `sources: ["…"]`.
 *
 * URL principal: https://turbovid.me
 */
import { Video } from "../models";
import { httpOk, httpPostForm } from "../core/http";
import { JsUnpacker } from "../core/js-unpacker";
import { matchGroup, sleep, substringAfterLast, substringBefore } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const HEADERS = {
  "User-Agent": USER_AGENT,
  "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "it-IT,it;q=0.9,en-US;q=0.8,en;q=0.7",
};

export class TurbovidExtractor extends Extractor {
  readonly name = "Turbovid";
  readonly mainUrl = "https://turbovid.me";

  async extract(link: string): Promise<Video> {
    const page = await httpOk(link, { headers: HEADERS });
    const html = page.body;
    const finalUrl = page.url || link;

    const hash = matchGroup(html, /name=["']hash["']\s+value=["']([^"']+)["']/);
    if (!hash) throw new Error("Turbovid: hash not found in page");

    const id =
      matchGroup(html, /name=["']id["']\s+value=["']([^"']+)["']/) ??
      substringAfterLast(finalUrl.replace(/\/+$/, ""), "/");
    const fname = matchGroup(html, /name=["']fname["']\s+value=["']([^"']+)["']/) ?? "";
    const fileId = substringBefore(hash, "-");

    await sleep(5500);

    const response = await httpPostForm(
      `${this.mainUrl}/${id}`,
      {
        op: "download1",
        usr_login: "",
        id,
        fname,
        referer: "",
        hash,
        imhuman: "Proceed to video",
      },
      {
        headers: {
          ...HEADERS,
          "Origin": this.mainUrl,
          "Referer": finalUrl,
          "Cookie": `file_id=${fileId}; aff=5; ref_url=${finalUrl}`,
        },
      },
    );

    let body = response.body;
    const packed =
      matchGroup(body, /<script[^>]*>\s*(eval\(function\(p,a,c,k,e,[rd].+?)\s*<\/script>/s) ??
      matchGroup(body, /(eval\(function\(p,a,c,k,e,[rd].+?\)\))/s);
    if (packed) {
      const unpacked = new JsUnpacker(packed).unpack();
      if (unpacked) body = unpacked;
    }

    const source =
      matchGroup(body, /sources:\s*\[\s*["']([^"']+)["']/) ??
      matchGroup(response.body, /sources:\s*\[\s*["']([^"']+)["']/);
    if (!source) throw new Error("Turbovid: video source not found in response");

    return new Video({
      source,
      headers: {
        "User-Agent": USER_AGENT,
        "Referer": `${this.mainUrl}/`,
      },
    });
  }
}
