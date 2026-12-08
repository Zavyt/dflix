/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Streamhub
 * ----------------------------
 * Traducción de StreamhubExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Cambia `/d/` por `/e/` en el enlace y descarga la página.
 *   2. Recorta y desofusca el bloque `eval(function(p,a,c,k,e,d)…`.
 *   3. Toma el primer `src:"…"` de `{sources:[…]}`.
 *   4. Añade los subtítulos `video > track` excepto "Upload SRT",
 *      ordenados por etiqueta.
 *
 * URL principal: https://streamhub.to
 */
import { Subtitle, Video } from "../models";
import { httpDoc } from "../core/http";
import { JsUnpacker } from "../core/js-unpacker";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

export class StreamhubExtractor extends Extractor {
  readonly name = "Streamhub";
  readonly mainUrl = "https://streamhub.to";

  async extract(link: string): Promise<Video> {
    const embedUrl = link.replaceAll("streamhub.to/d/", "streamhub.to/e/");
    const doc = await httpDoc(embedUrl);

    const packed = matchGroup(
      doc.html(),
      /(eval\(function\(p,a,c,k,e,d\)(.|\n)*?)<\/script>/,
    );
    if (!packed) throw new Error("Packed JS not found");

    const unpacked = new JsUnpacker(packed).unpack();
    if (!unpacked) throw new Error("Unpacked is null");

    const sources = matchGroup(unpacked, /\{sources:\[(.*?)]/);
    if (!sources) throw new Error("No sources found");
    const source = matchGroup(sources, /src:"(.*?)"/) ?? "";

    const subtitles: Subtitle[] = [];
    doc("video > track").each((_, element) => {
      const label = doc(element).attr("label") ?? "";
      const file = doc(element).attr("src") ?? "";
      if (label !== "Upload SRT") subtitles.push(new Subtitle({ label, file }));
    });
    subtitles.sort((a, b) => a.label.localeCompare(b.label));

    return new Video({ source, subtitles });
  }
}
