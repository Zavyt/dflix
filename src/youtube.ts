/**
 * Autor: Antonio Mirabal · Creado: 2026-12-06
 * Dflix · Respaldo de tráilers en YouTube
 * ---------------------------------------
 * Cuando TMDB y el provider no tienen un tráiler, se busca en YouTube
 * desde el servidor y se devuelve el primer resultado que parezca un
 * tráiler. Así el héroe y el detalle pueden reproducirlo de fondo con
 * un id real de YouTube, sin depender de que el navegador abra una
 * búsqueda externa.
 *
 * La búsqueda se cachea 30 minutos y se comparte entre peticiones para
 * no castigar a YouTube ni ralentizar la interfaz.
 */

export interface YoutubeTrailer {
  youtube_id: string;
  name: string;
  channel: string;
  watch_url: string;
  embed_url: string;
}

const CACHE_TTL = 30 * 60 * 1000;
const cache = new Map<string, { at: number; value: YoutubeTrailer | null }>();
const inflight = new Map<string, Promise<YoutubeTrailer | null>>();

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

/** Limpia la consulta para que no se convierta en una URL gigante. */
function cleanQuery(value: string): string {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, 160);
}

/** Extrae el objeto JSON de un `videoRenderer` a partir de su llave. */
function readObject(text: string, start: number): string | null {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') { inString = true; continue; }
    if (char === "{") depth++;
    else if (char === "}") {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

/** Puntúa un resultado: primero tráilers oficiales y vídeos cortos. */
function scoreCandidate(video: any): number {
  const title = String(video?.title?.runs?.[0]?.text || video?.title?.simpleText || "");
  const channel = String(video?.ownerText?.runs?.[0]?.text || "");
  const length = String(video?.lengthText?.simpleText || "");
  const badges = JSON.stringify(video?.badges || video?.thumbnailOverlays || "");
  if (!title) return -1;
  if (/live|en directo|estreno en vivo/i.test(title) || /LIVE/i.test(badges)) return -100;
  let score = 0;
  if (/trailer|tráiler|teaser|avance/i.test(title)) score += 70;
  if (/official|oficial/i.test(title)) score += 15;
  if (/trailer|tráiler/i.test(title)) score += 20;
  if (/4k|hd/i.test(title)) score += 2;
  if (/canal oficial|official/i.test(channel)) score += 4;
  const seconds = parseLength(length);
  if (seconds) {
    if (seconds >= 20 && seconds <= 600) score += 8;
    if (seconds > 900) score -= 25;
  }
  return score;
}

/** Convierte «1:23» o «1:02:03» a segundos. */
function parseLength(value: string): number {
  const parts = String(value || "").split(":").map((part) => Number(part));
  if (!parts.length || parts.some((part) => !Number.isFinite(part))) return 0;
  return parts.reduce((total, part) => total * 60 + part, 0);
}

/** Saca los `videoRenderer` del HTML de resultados de YouTube. */
function extractCandidates(html: string): YoutubeTrailer[] {
  const found: Array<{ score: number; trailer: YoutubeTrailer }> = [];
  const marker = '"videoRenderer":';
  let index = 0;
  while (index < html.length) {
    const at = html.indexOf(marker, index);
    if (at < 0) break;
    const brace = html.indexOf("{", at + marker.length);
    if (brace < 0) break;
    const raw = readObject(html, brace);
    index = brace + 1;
    if (!raw) continue;
    try {
      const video = JSON.parse(raw);
      const id = String(video.videoId || "");
      if (!/^[A-Za-z0-9_-]{6,}$/.test(id)) continue;
      const title = String(video?.title?.runs?.[0]?.text || video?.title?.simpleText || "Tráiler");
      const channel = String(video?.ownerText?.runs?.[0]?.text || "");
      const score = scoreCandidate(video);
      if (score < 0) continue;
      found.push({
        score,
        trailer: {
          youtube_id: id,
          name: title,
          channel,
          watch_url: `https://www.youtube.com/watch?v=${id}`,
          embed_url: `https://www.youtube-nocookie.com/embed/${id}?rel=0`,
        },
      });
    } catch {
      // Un bloque con formato inesperado no invalida el resto.
    }
  }
  found.sort((a, b) => b.score - a.score);
  return found.map((entry) => entry.trailer);
}

async function searchYoutube(query: string): Promise<YoutubeTrailer | null> {
  const url =
    "https://www.youtube.com/results?search_query=" + encodeURIComponent(query) +
    "&sp=EgIQAQ%253D%253D&hl=es&gl=MX";
  const response = await fetch(url, {
    headers: {
      "user-agent": USER_AGENT,
      "accept-language": "es-MX,es;q=0.9,en;q=0.8",
      accept: "text/html,application/xhtml+xml",
    },
    signal: AbortSignal.timeout(9_000),
  });
  if (!response.ok) return null;
  const html = await response.text();
  const candidates = extractCandidates(html);
  if (candidates.length) return candidates[0];
  // Respaldo: primer id que aparezca en el HTML.
  const match = /"videoId":"([A-Za-z0-9_-]{6,})"/.exec(html);
  if (!match) return null;
  return {
    youtube_id: match[1],
    name: "Tráiler",
    channel: "",
    watch_url: `https://www.youtube.com/watch?v=${match[1]}`,
    embed_url: `https://www.youtube-nocookie.com/embed/${match[1]}?rel=0`,
  };
}

/** Busca un tráiler en YouTube con caché y deduplicación de peticiones. */
export async function findYoutubeTrailer(query: string): Promise<YoutubeTrailer | null> {
  const clean = cleanQuery(query);
  if (!clean) return null;
  const key = clean.toLowerCase();
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
  const pending = inflight.get(key);
  if (pending) return pending;

  const request = searchYoutube(clean)
    .catch(() => null)
    .then((value) => {
      cache.set(key, { at: Date.now(), value });
      inflight.delete(key);
      return value;
    });
  inflight.set(key, request);
  return request;
}
