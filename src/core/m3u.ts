/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Parser de listas M3U/M3U8
 * ---------------------------------
 * Lo usan los providers de TV en directo (Pluto TV, IPTV-org, MAGIS TV…).
 * Traduce el parseo que el APK hacía a mano en cada provider, incluyendo
 * atributos de #EXTINF, #EXTVLCOPT (User-Agent/Referer) y #KODIPROP.
 */

export interface M3UChannel {
  name: string;
  url: string;
  logo: string | null;
  group: string | null;
  userAgent: string | null;
  referrer: string | null;
  /** Duración declarada (normalmente -1 para streams). */
  duration: number;
  /** Metadatos adicionales de #EXTINF. */
  attrs: Record<string, string>;
}

/** Parsea una lista M3U y devuelve sus canales. */
export function parseM3U(playlist: string, baseUrl?: string): M3UChannel[] {
  const lines = playlist.replace(/\r/g, "").split("\n");
  const channels: M3UChannel[] = [];
  let current: Partial<M3UChannel> | null = null;
  let duration = -1;
  let attrs: Record<string, string> = {};
  let userAgent: string | null = null;
  let referrer: string | null = null;

  const flush = () => {
    current = null;
    duration = -1;
    attrs = {};
    userAgent = null;
    referrer = null;
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    if (/^#EXTM3U/i.test(line)) continue;

    if (/^#EXTINF:/i.test(line)) {
      const body = line.slice(line.indexOf(":") + 1);
      const comma = body.indexOf(",");
      const info = comma >= 0 ? body.slice(0, comma) : body;
      const name = comma >= 0 ? body.slice(comma + 1).trim() : "";
      const parsedDuration = Number.parseFloat(info.split(/\s+/)[0]);
      duration = Number.isFinite(parsedDuration) ? parsedDuration : -1;
      attrs = parseAttributes(info);
      current = {
        name: name || attrs["tvg-name"] || attrs["tvg-id"] || "Sin nombre",
        logo: attrs["tvg-logo"] || null,
        group: attrs["group-title"] || null,
      };
      continue;
    }

    if (/^#EXTVLCOPT:/i.test(line)) {
      const value = line.slice(line.indexOf(":") + 1);
      const eq = value.indexOf("=");
      if (eq > 0) {
        const key = value.slice(0, eq).toLowerCase();
        const val = value.slice(eq + 1);
        if (key.includes("user-agent")) userAgent = val;
        if (key.includes("referrer") || key.includes("referer")) referrer = val;
      }
      continue;
    }

    if (/^#KODIPROP:/i.test(line)) {
      const value = line.slice(line.indexOf(":") + 1);
      const eq = value.indexOf("=");
      if (eq > 0) {
        const key = value.slice(0, eq).toLowerCase();
        const val = value.slice(eq + 1);
        if (key.includes("user-agent") || key.includes("useragent")) userAgent = val;
        if (key.includes("referer")) referrer = val;
      }
      continue;
    }

    if (line.startsWith("#")) continue;

    if (current) {
      const url = baseUrl ? new URL(line, baseUrl).toString() : line;
      channels.push({
        name: current.name || "Sin nombre",
        url,
        logo: current.logo || null,
        group: current.group || null,
        userAgent: userAgent || attrs["user-agent"] || null,
        referrer: referrer || attrs["referrer"] || attrs["referer"] || null,
        duration,
        attrs,
      });
      flush();
    }
  }
  return channels;
}

function parseAttributes(info: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const regex = /([\w-]+)="([^"]*)"/g;
  for (const match of info.matchAll(regex)) attrs[match[1].toLowerCase()] = match[2];
  return attrs;
}

/** Busca canales por nombre o grupo (búsqueda de los providers IPTV). */
export function searchM3U(channels: M3UChannel[], query: string): M3UChannel[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return channels;
  return channels.filter((chan) =>
    chan.name.toLowerCase().includes(needle) ||
    (chan.group || "").toLowerCase().includes(needle));
}
