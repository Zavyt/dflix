/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor DeltaBit
 * ---------------------------
 * Traducción de DeltaBitExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. GET de la página con cabeceras de Chrome 131.
 *   2. Extrae `hash`, `id` y `fname` de los inputs.
 *   3. Espera 5,5 s y hace POST a `/download1` con `op=download1`,
 *      `id`, `fname`, `hash` y cookie `file_id=<hash antes de ->; aff=5`.
 *   4. Lee `sources: ["…"]`.
 *
 * URL principal: https://deltabit.co
 */
import { Video } from "../models";
import { httpOk, httpPostForm } from "../core/http";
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

export class DeltaBitExtractor extends Extractor {
  readonly name = "DeltaBit";
  readonly mainUrl = "https://deltabit.co";

  async extract(link: string): Promise<Video> {
    const page = await httpOk(link, { headers: HEADERS });
    const html = page.body;
    const finalUrl = page.url || link;

    const hash = matchGroup(html, /name=["']hash["']\s+value=["']([^"']+)["']/);
    if (!hash) throw new Error("DeltaBit: hash not found in page");

    const id =
      matchGroup(html, /name=["']id["']\s+value=["']([^"']+)["']/) ??
      substringAfterLast(finalUrl.replace(/\/+$/, ""), "/");
    const fname = matchGroup(html, /name=["']fname["']\s+value=["']([^"']+)["']/) ?? "";
    const fileId = substringBefore(hash, "-");

    // El APK espera para que el formulario marque `imhuman`.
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
        imhuman: "",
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

    const source = matchGroup(response.body, /sources:\s*\[\s*["']([^"']+)["']/);
    if (!source) throw new Error("DeltaBit: video source not found in response");

    return new Video({
      source,
      headers: {
        "User-Agent": USER_AGENT,
        "Referer": `${this.mainUrl}/`,
      },
    });
  }
}
