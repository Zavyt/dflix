/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Closeload
 * ----------------------------
 * Traducción de CloseloadExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Descarga la página con Referer de Ridomovies.
 *   2. Desempaqueta todos los bloques `eval(function(p,a,c,k,e,…` y los
 *      añade al HTML.
 *   3. Localiza la función `dc_xxx(value_parts)` y reconstruye su pipeline
 *      (`atob`, `reverse`, `rot`), luego aplica la mezcla de bytes con
 *      `acc` y `acc + N`.
 *   4. Devuelve la primera cadena resultante que empiece por http.
 *
 * URL principal: https://closeload.top/
 */
import { Video } from "../models";
import { httpDoc } from "../core/http";
import { JsUnpacker } from "../core/js-unpacker";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

const REFERER = "https://ridomovies.tv/";

type Step = { op: "atob" | "reverse" | "rot"; shift?: number };

function safeBase64Decode(value: string): string {
  let clean = value.replace(/\s+/g, "");
  const remainder = clean.length % 4;
  if (remainder > 0) clean += "=".repeat(4 - remainder);
  return Buffer.from(clean, "base64").toString("latin1");
}

function applySteps(input: string, steps: Step[]): string {
  let value = input;
  for (const step of steps) {
    if (step.op === "atob") {
      value = safeBase64Decode(value);
    } else if (step.op === "reverse") {
      value = [...value].reverse().join("");
    } else if (step.op === "rot") {
      const shift = step.shift ?? 0;
      let output = "";
      for (const char of value) {
        const code = char.charCodeAt(0);
        if (code >= 97 && code < 123) {
          output += String.fromCharCode(((code - 97 + shift) % 26) + 97);
        } else if (code >= 65 && code < 91) {
          output += String.fromCharCode(((code - 65 + shift) % 26) + 65);
        } else {
          output += char;
        }
      }
      value = output;
    }
  }
  return value;
}

export class CloseloadExtractor extends Extractor {
  readonly name = "Closeload";
  readonly mainUrl = "https://closeload.top/";
  readonly aliasUrls = ["https://ridorapid.closeload.top/"];

  async extract(link: string): Promise<Video> {
    const doc = await httpDoc(link, { headers: { "referer": REFERER } });
    const html = doc.html();

    let combined = html;
    for (const match of html.matchAll(/eval\s*\(\s*function\s*\(\s*p\s*,\s*a\s*,\s*c\s*,\s*k\s*,\s*e/g)) {
      const snippet = html.slice(match.index, Math.min(match.index + 5000, html.length));
      const unpacker = new JsUnpacker(snippet);
      if (unpacker.detect()) {
        const unpacked = unpacker.unpack();
        if (unpacked) combined += "\n" + unpacked;
      }
    }

    const fnMatch = /function\s+(dc_[a-zA-Z0-9_]+)\(value_parts\)\s*\{(.*?return unmix;?)\s*\}/s.exec(combined);
    if (!fnMatch) throw new Error("Decryption function not found");
    const fnName = fnMatch[1];
    const fnBody = fnMatch[2];

    const steps: Step[] = [];
    const stepRegex = /(atob\()|(reverse\(\))|(replace\(\/[a-zA-Z]\/g.*?o\s*-\s*base\s*\+\s*(\d+)\s*\)\s*%\s*26)/gs;
    for (const match of fnBody.matchAll(stepRegex)) {
      if (match[1]) steps.push({ op: "atob" });
      else if (match[2]) steps.push({ op: "reverse" });
      else if (match[3]) steps.push({ op: "rot", shift: Number.parseInt(match[4], 10) });
    }

    const accInit = Number.parseInt(matchGroup(fnBody, /var\s+acc\s*=\s*(\d+)/) ?? "2", 10);
    const accStep = Number.parseInt(
      matchGroup(fnBody, /acc\s*=\s*\(\s*acc\s*\+\s*(\d+)\s*\)\s*%\s*256/) ?? "9",
      10,
    );

    const callRegex = new RegExp(
      `${fnName}\\(\\s*\\[\\s*((?:"[^"]+",?\\s*)+)\\s*\\]\\s*\\)`,
      "g",
    );

    let source: string | null = null;
    for (const call of combined.matchAll(callRegex)) {
      let candidate = "";
      for (const literal of call[1].matchAll(/"([^"]+)"/g)) candidate += literal[1];
      candidate = candidate.replaceAll("\\/", "/");

      const transformed = applySteps(candidate, steps);
      const bytes = Buffer.from(transformed, "latin1");

      let acc = accInit;
      let decoded = "";
      for (const byte of bytes) {
        const value = byte & 255;
        const temp = (acc + accStep) % 256;
        decoded += String.fromCharCode(value ^ temp);
        acc = (temp + value) % 256;
      }

      const trimmed = decoded.trim();
      if (trimmed.startsWith("http")) {
        source = trimmed;
        break;
      }
    }

    if (!source) throw new Error("No video found");

    const url = new URL(link);
    return new Video({
      source,
      type: "hls",
      headers: {
        "Referer": `${url.protocol}//${url.host}/`,
      },
    });
  }
}
