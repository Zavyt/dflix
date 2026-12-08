/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Uqload
 * -------------------------
 * Traducción de UqloadExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Limpia el enlace (sin query/hash) y calcula el origen.
 *   2. Si ya es `/embed-…` descarga la página; si no, extrae el código y
 *      POST a `/dl` con op=embed, file_code, auto=1 y referer.
 *   3. Busca el script `eval(function(p,a,c,k,e,d)…`, lo desofusca y toma
 *      `file: "…"`.
 *
 * URL principal: https://uqload.cx
 */
import { Video } from "../models";
import { httpOk, httpPostForm, loadHtml } from "../core/http";
import { JsUnpacker } from "../core/js-unpacker";
import { matchGroup, substringAfter, substringAfterLast, substringBefore } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

export class UqloadExtractor extends Extractor {
  readonly name = "Uqload";
  readonly mainUrl = "https://uqload.cx";
  readonly aliasUrls = ["https://uqload.is", "https://uqload.vc"];

  async extract(link: string): Promise<Video> {
    const url = new URL(link);
    const origin = `${url.protocol}//${url.host}`;
    const clean = substringBefore(substringBefore(link, "?"), "#").replace(/\/+$/, "");
    const referer = `${origin}/`;

    let html: string;
    if (clean.includes("/embed-")) {
      html = (await httpOk(link, { headers: { "Referer": referer } })).body;
    } else {
      const code = clean.includes("/e/")
        ? substringBefore(substringAfter(clean, "/e/"), "/")
        : substringAfterLast(clean, "/");

      const response = await httpPostForm(
        `${origin}/dl`,
        {
          op: "embed",
          file_code: code,
          auto: "1",
          referer,
        },
        { headers: { "Referer": referer } },
      );
      html = response.body;
    }

    const doc = loadHtml(html);
    let scriptHtml: string | null = null;
    for (const element of doc("script").toArray()) {
      const data = doc(element).html() ?? "";
      if (data.includes("eval(function(p,a,c,k,e,d)")) {
        scriptHtml = data;
        break;
      }
    }
    if (!scriptHtml) throw new Error("Script with eval function not found");

    const packed =
      "eval(function(p,a,c,k,e,d)" +
      substringAfter(scriptHtml, "eval(function(p,a,c,k,e,d)");
    const unpacked = new JsUnpacker(packed).unpack();
    if (!unpacked) throw new Error("Unpack failed");

    const source = matchGroup(unpacked, /file\s*:\s*["']([^"']+)["']/);
    if (!source) throw new Error("Sources not found in unpacked script");

    return new Video({
      source,
      headers: {
        "Referer": origin,
        "User-Agent": USER_AGENT,
      },
    });
  }
}
