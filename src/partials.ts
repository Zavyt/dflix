/**
 * Autor: Antonio Mirabal · Creado: 2026-12-05
 * Dflix · Composición de HTML por secciones
 * ------------------------------------------
 * `public/index.html` es solo el esqueleto de la página. Cada sección
 * (topbar, héroe, detalle, reproductor, footer, navbar…) vive en
 * `public/partials/*.html` y el servidor la une antes de inyectar el SSR.
 *
 * Sintaxis en el esqueleto o en otro partial:
 *
 *   <!-- @include partials/topbar.html -->
 *
 * La resolución es recursiva, con protección contra rutas fuera de
 * `public/partials/` y contra ciclos. El navegador nunca recibe los
 * marcadores: recibe el HTML final ya compuesto.
 */
import { join, normalize } from "node:path";

const PUBLIC_DIR = join(import.meta.dir, "..", "public");
const INCLUDE_RE = /<!--\s*@include\s+([A-Za-z0-9_./-]+)\s*-->/g;
const MAX_DEPTH = 16;

/** Convierte un nombre de partial en una ruta segura dentro de public/partials. */
function partialPath(name: string): string {
  const clean = normalize(String(name || "").replace(/\\/g, "/")).replace(/^\.?\//, "");
  if (!clean.startsWith("partials/") || clean.includes("..") || !clean.endsWith(".html")) {
    throw new Error(`Partial no válido: ${name}`);
  }
  const file = join(PUBLIC_DIR, clean);
  const root = normalize(join(PUBLIC_DIR, "partials")).replace(/\\/g, "/") + "/";
  if (!normalize(file).replace(/\\/g, "/").startsWith(root)) {
    throw new Error(`Partial fuera de public/partials: ${name}`);
  }
  return file;
}

/** Expande los `@include` de un HTML, controlando profundidad y ciclos. */
async function expand(html: string, stack: string[], depth: number): Promise<string> {
  if (depth > MAX_DEPTH) throw new Error("Demasiados includes anidados en index.html");
  const matches = [...html.matchAll(INCLUDE_RE)];
  if (!matches.length) return html;

  let out = "";
  let cursor = 0;
  for (const match of matches) {
    const name = match[1];
    if (stack.includes(name)) {
      throw new Error(`Ciclo de partials: ${[...stack, name].join(" → ")}`);
    }
    const file = partialPath(name);
    const partial = await Bun.file(file).text();
    out += html.slice(cursor, match.index);
    out += await expand(partial, [...stack, name], depth + 1);
    cursor = match.index! + match[0].length;
  }
  out += html.slice(cursor);
  return out;
}

/** Lee y compone el esqueleto público (index + partials). */
export async function readIndexHtml(): Promise<string> {
  const skeleton = await Bun.file(join(PUBLIC_DIR, "index.html")).text();
  return expand(skeleton, [], 0);
}
