/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · SSR (server-side rendering)
 * ------------------------------------
 * El servidor lee public/index.html y le incrusta, antes de </body>,
 * un <script> con window.__DFLIX_SSR__: el catálogo ya pedido (en
 * vivo a TMDB o el JSON de prueba) y, en la ruta de detalle, la
 * ficha completa del título. Así el HTML que llega al navegador ya
 * trae los datos: el héroe y las filas se pintan al instante y los
 * buscadores ven el contenido (SEO).
 *
 * El cliente (public/js/app.js) detecta window.__DFLIX_SSR__ y usa
 * ese catálogo en la primera carga, sin volver a pedirlo.
 */

const esc = (s: string) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** JSON seguro para incrustar dentro de un <script> (sin </script>). */
function safeJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

/** Incrusta los datos del SSR en el HTML: añade un <script> con window.__DFLIX_SSR__ justo antes de </body> (o al final si no hay </body>). */
export function injectSsr(html: string, data: Record<string, unknown>): string {
  const script = `<script>window.__DFLIX_SSR__ = ${safeJson(data)};</script>`;
  if (html.includes("</body>")) return html.replace("</body>", `${script}\n</body>`);
  return html + script;
}

/** Etiquetas SEO/OG de la home (con el destacado principal). */
export function homeMeta(html: string, featured: any | null): string {
  const title = featured
    ? `Dflix — ${featured.title} y más películas, series y anime`
    : "Dflix — Películas, series y anime";
  const desc = featured?.overview
    ? featured.overview.slice(0, 155)
    : "Dflix — catálogo de películas, series y anime. Interfaz creada por Antonio Mirabal. No alojamos ningún contenido en nuestros servidores.";
  const img = featured?.backdrop_path || featured?.poster_path || "";
  return html
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace(
      /<meta name="description" content="[^"]*" \/>/,
      `<meta name="description" content="${esc(desc)}" />` +
        `\n<meta property="og:title" content="${esc(title)}" />` +
        `\n<meta property="og:description" content="${esc(desc)}" />` +
        (img ? `\n<meta property="og:image" content="${esc(img)}" />` : "") +
        `\n<meta property="og:type" content="website" />`
    );
}

/** Etiquetas SEO/OG de la ficha de un título. */
export function detailMeta(html: string, item: any): string {
  const title = `Dflix — ${item.title} (${item.year || ""})`;
  const desc = (item.overview || "Catálogo de películas, series y anime.").slice(0, 155);
  const img = item.backdrop_path || item.poster_path || "";
  const typeLbl = item.media_type === "movie" ? "Película" : item.media_type === "anime" ? "Anime" : "Serie";
  return html
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace(
      /<meta name="description" content="[^"]*" \/>/,
      `<meta name="description" content="${esc(desc)}" />` +
        `\n<meta property="og:title" content="${esc(title)}" />` +
        `\n<meta property="og:description" content="${esc(desc)}" />` +
        (img ? `\n<meta property="og:image" content="${esc(img)}" />` : "") +
        `\n<meta property="og:type" content="video.${item.media_type === "movie" ? "movie" : "tv_show"}" />` +
        `\n<meta property="og:video:series" content="${esc(typeLbl)}" />`
    );
}
