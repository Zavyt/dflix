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
 *
 * Los HTML se importan como texto (`with { type: "text" }`) para que
 * viajen dentro del bundle del servidor. En Vercel, la función no ve
 * los archivos de `public/` en disco (se sirven como estáticos), así
 * que leerlos con `Bun.file` en caliente devolvía 500 en el home.
 *
 * Los tipos de Bun declaran los `.html` como `HTMLBundle`; con
 * `with { type: "text" }` el valor en caliente es un `string`, por eso
 * cada importación se convierte con `as unknown as string`.
 */
import indexHtml from "../public/index.html" with { type: "text" };
import catalogHtml from "../public/partials/catalog.html" with { type: "text" };
import detailHtml from "../public/partials/detail.html" with { type: "text" };
import footerHtml from "../public/partials/footer.html" with { type: "text" };
import homeHtml from "../public/partials/home.html" with { type: "text" };
import listHtml from "../public/partials/list.html" with { type: "text" };
import navbarHtml from "../public/partials/navbar.html" with { type: "text" };
import notificationsHtml from "../public/partials/notifications.html" with { type: "text" };
import playerHtml from "../public/partials/player.html" with { type: "text" };
import profileDrawerHtml from "../public/partials/profile-drawer.html" with { type: "text" };
import profileEditorHtml from "../public/partials/profile-editor.html" with { type: "text" };
import profilesHtml from "../public/partials/profiles.html" with { type: "text" };
import scriptsHtml from "../public/partials/scripts.html" with { type: "text" };
import settingsHtml from "../public/partials/settings.html" with { type: "text" };
import shellExtrasHtml from "../public/partials/shell-extras.html" with { type: "text" };
import topbarHtml from "../public/partials/topbar.html" with { type: "text" };
import trailerHtml from "../public/partials/trailer.html" with { type: "text" };
import tvHtml from "../public/partials/tv.html" with { type: "text" };

const INCLUDE_RE = /<!--\s*@include\s+([A-Za-z0-9_./-]+)\s*-->/g;
const MAX_DEPTH = 16;

const PARTIALS: Record<string, string> = {
  "partials/catalog.html": catalogHtml as unknown as string,
  "partials/detail.html": detailHtml as unknown as string,
  "partials/footer.html": footerHtml as unknown as string,
  "partials/home.html": homeHtml as unknown as string,
  "partials/list.html": listHtml as unknown as string,
  "partials/navbar.html": navbarHtml as unknown as string,
  "partials/notifications.html": notificationsHtml as unknown as string,
  "partials/player.html": playerHtml as unknown as string,
  "partials/profile-drawer.html": profileDrawerHtml as unknown as string,
  "partials/profile-editor.html": profileEditorHtml as unknown as string,
  "partials/profiles.html": profilesHtml as unknown as string,
  "partials/scripts.html": scriptsHtml as unknown as string,
  "partials/settings.html": settingsHtml as unknown as string,
  "partials/shell-extras.html": shellExtrasHtml as unknown as string,
  "partials/topbar.html": topbarHtml as unknown as string,
  "partials/trailer.html": trailerHtml as unknown as string,
  "partials/tv.html": tvHtml as unknown as string,
};

/** Convierte un nombre de partial en su contenido, con las mismas reglas de antes. */
function partialContent(name: string): string {
  const clean = String(name || "").replace(/\\/g, "/").replace(/^\.?\//, "");
  if (!clean.startsWith("partials/") || clean.includes("..") || !clean.endsWith(".html")) {
    throw new Error(`Partial no válido: ${name}`);
  }
  const content = PARTIALS[clean];
  if (content === undefined) {
    throw new Error(`Partial no encontrado: ${name}`);
  }
  return content;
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
    const partial = partialContent(name);
    out += html.slice(cursor, match.index);
    out += await expand(partial, [...stack, name], depth + 1);
    cursor = match.index! + match[0].length;
  }
  out += html.slice(cursor);
  return out;
}

/** Lee y compone el esqueleto público (index + partials). */
export async function readIndexHtml(): Promise<string> {
  return expand(indexHtml as unknown as string, [], 0);
}
