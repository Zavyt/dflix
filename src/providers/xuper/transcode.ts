/**
 * Autor: Antonio Mirabal · Creado: 2026-12-03
 * Dflix · Transcodificación H.264 bajo demanda para XuperTV
 * ----------------------------------------------------------
 * El VOD de XuperTV se entrega como H.265/HEVC dentro de un TS
 * crudo. Chrome, Edge y Firefox no lo reproducen por MSE (hls.js
 * solo entiende H.264 dentro de MPEG-TS), así que el reproductor se
 * queda con audio y sin imagen.
 *
 * Este módulo crea una sesión ffmpeg por reproducción, convierte el
 * tramo pedido a H.264/AAC y publica un HLS «event» que el
 * reproductor consume igual que cualquier otra fuente de Dflix.
 *
 * Para no castigar al servidor:
 *   - las sesiones se guardan en disco (no en /tmp/ram) y se limita
 *     cuántas pueden estar convirtiendo a la vez;
 *   - ffmpeg corre con prioridad baja y como máximo usa los núcleos
 *     que el administrador permita;
 *   - una conversión terminada se conserva unas horas para que otra
 *     reproducción del mismo título no vuelva a gastar CPU;
 *   - antes de abrir una sesión se comprueba el espacio libre y, si
 *     no hay margen, se borran primero las cachés terminadas.
 *
 * Solo se usa para VOD. Los canales en vivo de Xuper ya son H.264.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rm, stat, statfs } from "node:fs/promises";
import { cpus, homedir } from "node:os";
import { join } from "node:path";
import { assertPublicUrl } from "../../proxy";
import { logPlayback } from "../../playback-log";

const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
/* 4 núcleos -> 2 conversiones; 2 núcleos -> 1. Nunca más de 3. */
const MAX_SESSIONS = Math.max(
  1,
  Math.min(3, Number(process.env.DFLIX_TRANSCODE_SESSIONS || Math.floor(cpus().length / 2) || 1)),
);
const IDLE_MS = Math.max(60_000, Number(process.env.DFLIX_TRANSCODE_IDLE_MS || 10 * 60_000));
const CACHE_MS = Math.max(60_000, Number(process.env.DFLIX_TRANSCODE_CACHE_MS || 6 * 60 * 60_000));
const MAX_CACHED = Math.max(1, Math.min(12, Number(process.env.DFLIX_TRANSCODE_CACHED || 6)));
const MAX_COPY_SESSIONS = Math.max(1, Math.min(8, Number(process.env.DFLIX_TRANSCODE_COPY_SESSIONS || 4)));
const MIN_FREE_BYTES = Math.max(
  256 * 1024 * 1024,
  Number(process.env.DFLIX_TRANSCODE_MIN_FREE || 2 * 1024 * 1024 * 1024),
);
const READY_TIMEOUT = Math.max(5_000, Number(process.env.DFLIX_TRANSCODE_TIMEOUT || 25_000));
const MAX_OUTPUT_WIDTH = Math.max(320, Number(process.env.DFLIX_TRANSCODE_MAX_WIDTH || 1280));
const MAX_OUTPUT_HEIGHT = Math.max(240, Number(process.env.DFLIX_TRANSCODE_MAX_HEIGHT || 720));
/* Ventana HLS: ffmpeg lee a ritmo real y conserva solo los últimos
   segmentos. Así un remux de una película de 2 h no deja 4 GB en disco;
   como máximo deja unos minutos por sesión. */
const READRATE = Math.max(0, Number(process.env.DFLIX_TRANSCODE_READRATE ?? 1));
const INITIAL_BURST = Math.max(0, Number(process.env.DFLIX_TRANSCODE_INITIAL_BURST || 8));
const WINDOW_SEGMENTS = Math.max(3, Math.min(120, Number(process.env.DFLIX_TRANSCODE_WINDOW_SEGMENTS || 24)));
const DELETE_THRESHOLD = Math.max(1, Math.min(60, Number(process.env.DFLIX_TRANSCODE_DELETE_THRESHOLD || 8)));
const MAX_CACHE_BYTES = Math.max(
  64 * 1024 * 1024,
  Number(process.env.DFLIX_TRANSCODE_CACHE_BYTES || 1536 * 1024 * 1024),
);
const PAUSED_IDLE_MS = Math.max(
  IDLE_MS,
  Number(process.env.DFLIX_TRANSCODE_PAUSED_IDLE_MS || 60 * 60_000),
);

/* Disco del usuario, no tmpfs: un VOD completo puede ocupar cientos de
   MB. El administrador puede moverlo con DFLIX_TRANSCODE_DIR. */
const BASE_DIR = (process.env.DFLIX_TRANSCODE_DIR
  || join(homedir(), ".cache", "dflix-transcode")).replace(/^~(?=$|\/|\\)/, homedir());

interface Session {
  token: string;
  dir: string;
  playlist: string;
  source: string;
  headers: Record<string, string>;
  start: number;
  mode: "transcode" | "copy";
  audioIndex: number;
  process: ChildProcess;
  createdAt: number;
  lastAccess: number;
  finished: boolean;
  paused: boolean;
  error: string;
  stderr: string;
}

const sessions = new Map<string, Session>();

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Convierte las cabeceras del CDN al formato que espera ffmpeg (-headers). */
function headerBlock(headers: Record<string, string>): string {
  return Object.entries(headers)
    .filter(([key, value]) => key && value != null)
    // ffmpeg espera las secuencias literales \r\n dentro del argumento.
    .map(([key, value]) => `${key}: ${String(value)}\\r\\n`)
    .join("");
}

/** Detiene una sesión y borra sus segmentos. */
async function stopSession(session: Session): Promise<void> {
  storageCache = null;
  sessions.delete(session.token);
  try {
    if (session.process.exitCode == null) session.process.kill("SIGKILL");
  } catch {
    // El proceso ya había terminado.
  }
  await rm(session.dir, { recursive: true, force: true }).catch(() => {});
}

/**
 * Índice de la primera pista de audio en español dentro de la lista que
 * entrega Magis («por,spa,spa,eng»). Devuelve -1 si no hay ninguna.
 *
 * El índice es la posición dentro de los streams de audio, que es justo
 * lo que espera `-map 0:a:<índice>`. No se usa `0:a:0` a ciegas porque
 * muchos títulos traen primero el portugués o el inglés.
 */
export function spanishAudioIndex(audio: unknown): number {
  const list = Array.isArray(audio) ? audio : String(audio || "").split(",");
  return list
    .map((lang) => String(lang || "").trim().toLowerCase())
    .findIndex((lang) => /^(spa|esp|es|es[-_].*|spanish|latino)$/.test(lang));
}

/** Idioma del flujo de audio que se va a conservar, para el log. */
function audioLanguage(audioIndex: number): string | null {
  return audioIndex >= 0 ? "spa" : null;
}

/** Espacio libre en el disco de las conversiones. */
async function freeBytes(): Promise<number> {
  try {
    const info = await statfs(BASE_DIR);
    return Number(info.bavail) * Number(info.bsize);
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/** Hace sitio sin cortar reproducciones activas: limpia cachés y, si
 *  todas las sesiones están en uso, rechaza la nueva con un aviso. */
async function makeRoom(mode: Session["mode"]): Promise<void> {
  const all = Array.from(sessions.values());
  const activeTranscodes = all.filter((session) => !session.finished && session.mode === "transcode");
  const activeCopies = all.filter((session) => !session.finished && session.mode === "copy");
  const finished = all
    .filter((session) => session.finished)
    .sort((a, b) => a.lastAccess - b.lastAccess);

  // Además del número de sesiones terminadas, se respeta un presupuesto
  // de bytes para que varias ventanas HLS no llenen el disco.
  let cachedBytes = 0;
  for (const session of finished) {
    cachedBytes += (await directorySize(session.dir)).bytes;
  }
  while (finished.length > 0 && (finished.length > MAX_CACHED || cachedBytes > MAX_CACHE_BYTES)) {
    const victim = finished.shift();
    if (!victim) break;
    cachedBytes -= (await directorySize(victim.dir)).bytes;
    await stopSession(victim);
  }
  if (mode === "transcode" && activeTranscodes.length >= MAX_SESSIONS) {
    throw new Error("El servidor está ocupado con otras conversiones. Inténtalo en unos minutos.");
  }
  if (mode === "copy" && activeCopies.length >= MAX_COPY_SESSIONS) {
    throw new Error("El servidor está ocupado preparando otros títulos. Inténtalo en unos minutos.");
  }
}

/** Si el disco está por debajo del margen, libera cachés terminadas. */
async function ensureDiskSpace(): Promise<void> {
  if ((await freeBytes()) >= MIN_FREE_BYTES) return;
  const finished = Array.from(sessions.values())
    .filter((session) => session.finished)
    .sort((a, b) => a.lastAccess - b.lastAccess);
  for (const session of finished) {
    await stopSession(session);
    if ((await freeBytes()) >= MIN_FREE_BYTES) return;
  }
  if ((await freeBytes()) < MIN_FREE_BYTES) {
    throw new Error("No hay espacio temporal para el modo compatible. Inténtalo más tarde.");
  }
}

/** Espera a que ffmpeg escriba el primer segmento y el manifiesto HLS. */
async function waitForPlaylist(session: Session, timeout = READY_TIMEOUT): Promise<void> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    session.lastAccess = Date.now();
    try {
      const text = await readFile(session.playlist, "utf8");
      if (/#EXTINF/.test(text)) return;
    } catch {
      // Todavía no existe el manifiesto.
    }
    if (session.error) throw new Error(session.error);
    if (session.process.exitCode != null) {
      throw new Error(session.error || `ffmpeg terminó con código ${session.process.exitCode}`);
    }
    await delay(300);
  }
  throw new Error("La conversión compatible tardó demasiado en empezar.");
}

/**
 * Arranca (o reutiliza) una conversión H.264 y devuelve la URL HLS
 * same-origin que puede usar el reproductor.
 */
export async function startTranscode(
  source: string,
  headers: Record<string, string> | null | undefined,
  startSeconds = 0,
  mode: "transcode" | "copy" = "transcode",
  audioIndex = -1,
): Promise<{
  token: string;
  url: string;
  start: number;
  mode: "transcode" | "copy";
  audioIndex: number;
  audio: string | null;
}> {
  await assertPublicUrl(source);
  const start = Math.max(0, Math.floor(Number(startSeconds) || 0));
  // -1 significa «no hay pista española detectada»: se usa la primera.
  const requestedAudio = Number(audioIndex);
  const audio = Number.isInteger(requestedAudio) && requestedAudio >= 0 ? requestedAudio : -1;
  const mappedAudio = audio >= 0 ? audio : 0;
  const audioLang = audioLanguage(audio);

  /* Con ventana deslizante no se reutilizan sesiones: una sesión que ya
     lleva minutos en marcha solo conserva el final de su ventana y un
     nuevo espectador empezaría en el punto equivocado. Cada reproducción
     crea su propia sesión y el cliente detiene la anterior al cambiar. */
  await ensureDiskSpace();
  await makeRoom(mode);

  const token = randomBytes(12).toString("hex");
  const dir = join(BASE_DIR, token);
  await mkdir(dir, { recursive: true });
  const playlist = join(dir, "index.m3u8");

  const args = [
    "-hide_banner",
    "-loglevel", "warning",
    "-nostdin",
    "-headers", headerBlock(headers || {}),
  ];
  // Leer a ritmo real evita que ffmpeg procese la película entera antes
  // de que el espectador la vea y que la ventana HLS borre el punto de
  // reproducción. El burst inicial acelera el arranque.
  if (READRATE > 0) {
    args.push("-readrate", String(READRATE));
    if (INITIAL_BURST > 0) args.push("-readrate_initial_burst", String(INITIAL_BURST));
  }
  if (start > 0) args.push("-ss", String(start));
  args.push("-i", source, "-map", "0:v:0", "-map", `0:a:${mappedAudio}?`);
  // La pista elegida se marca como española en el HLS generado: así
  // queda verificable y los reproductores que muestran el idioma no
  // vuelven a caer en la primera pista del contenedor original.
  if (audioLang) args.push("-metadata:s:a:0", "language=spa");
  if (mode === "copy") {
    // Remux sin recodificar: solo cambia el contenedor TS->fMP4.
    args.push(
      "-c:v", "copy",
      "-c:a", "copy",
      "-bsf:a", "aac_adtstoasc",
    );
  } else {
    // Nunca por encima de 720p. Si ya hay otra conversión activa, se
    // baja también el bitrate para no saturar el servidor.
    const activeTranscodes = Array.from(sessions.values())
      .filter((session) => !session.finished && session.mode === "transcode").length;
    const pressure = activeTranscodes >= 1;
    const maxWidth = MAX_OUTPUT_WIDTH;
    const maxHeight = MAX_OUTPUT_HEIGHT;
    args.push(
      "-vf",
      `scale=w='min(${maxWidth},iw)':h='min(${maxHeight},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`,
      "-c:v", "libx264",
      "-preset", "ultrafast",
      "-threads", String(Math.max(1, Number(process.env.DFLIX_TRANSCODE_THREADS || 2))),
      "-crf", pressure ? "29" : "27",
      "-maxrate", pressure ? "1500k" : "2000k",
      "-bufsize", pressure ? "3000k" : "4000k",
      "-g", "48",
      "-sc_threshold", "0",
      "-c:a", "aac",
      "-b:a", "128k",
      "-ac", "2",
    );
  }
  args.push(
    "-f", "hls",
    "-hls_time", "4",
    "-hls_list_size", String(WINDOW_SEGMENTS),
    "-hls_delete_threshold", String(DELETE_THRESHOLD),
    "-hls_flags", "delete_segments+temp_file+independent_segments",
  );
  if (mode === "copy") {
    args.push(
      "-hls_segment_type", "fmp4",
      "-hls_fmp4_init_filename", "init.mp4",
      "-hls_segment_filename", join(dir, "seg%05d.m4s"),
    );
  } else {
    args.push("-hls_segment_filename", join(dir, "seg%05d.ts"));
  }
  args.push(playlist);

  const useNice = process.platform === "linux" && process.env.DFLIX_TRANSCODE_NICE !== "0";
  const command = useNice ? "nice" : FFMPEG;
  const spawnArgs = useNice
    ? ["-n", process.env.DFLIX_TRANSCODE_NICE || "10", FFMPEG, ...args]
    : args;
  const child = spawn(command, spawnArgs, { stdio: ["ignore", "ignore", "pipe"] });
  const session: Session = {
    token,
    dir,
    playlist,
    source,
    headers: headers || {},
    start,
    mode,
    audioIndex: mappedAudio,
    process: child,
    createdAt: Date.now(),
    lastAccess: Date.now(),
    finished: false,
    paused: false,
    error: "",
    stderr: "",
  };
  sessions.set(token, session);
  storageCache = null;

  child.stderr?.on("data", (chunk: Buffer) => {
    const text = chunk.toString("utf8");
    session.stderr = (session.stderr + text).slice(-4_000);
    if (process.env.DFLIX_DEBUG) process.stderr.write(`[xuper-transcode] ${text}`);
  });
  child.on("error", (error) => {
    session.error = `No se pudo iniciar ffmpeg: ${error.message}`;
    session.finished = true;
  });
  child.on("close", (code) => {
    session.finished = true;
    if (code && code !== 0 && !session.error) {
      session.error = `ffmpeg terminó con código ${code}: ${session.stderr.slice(-300)}`;
      console.warn(`[xuper-transcode] ${session.error}`);
    }
  });

  try {
    await waitForPlaylist(session);
  } catch (error) {
    await stopSession(session);
    throw error;
  }
  logPlayback({
    event: "transcode-session",
    mode,
    start,
    audioIndex: mappedAudio,
    audio: audioLang,
    source,
    dir,
    playlist,
    url: `/api/xuper/transcode/${token}/index.m3u8`,
  });
  return {
    token,
    url: `/api/xuper/transcode/${token}/index.m3u8`,
    start,
    mode,
    audioIndex: mappedAudio,
    audio: audioLang,
  };
}

/** Comprueba si un token corresponde a una sesión viva. */
export function hasTranscode(token: string): boolean {
  return sessions.has(token);
}

/** Detiene una sesión concreta (al cerrar o cambiar de título). */
export async function stopTranscode(token: string): Promise<boolean> {
  if (!/^[a-f0-9]{24}$/.test(token)) return false;
  const session = sessions.get(token);
  if (!session) return false;
  await stopSession(session);
  return true;
}

/** Congela ffmpeg mientras el espectador tiene el vídeo en pausa. */
export function pauseTranscode(token: string): boolean {
  if (process.platform === "win32" || !/^[a-f0-9]{24}$/.test(token)) return false;
  const session = sessions.get(token);
  if (!session || session.finished || session.paused || session.process.exitCode != null) return false;
  try {
    session.process.kill("SIGSTOP");
    session.paused = true;
    session.lastAccess = Date.now();
    return true;
  } catch {
    return false;
  }
}

/** Reanuda ffmpeg al volver a reproducir. */
export function resumeTranscode(token: string): boolean {
  if (process.platform === "win32" || !/^[a-f0-9]{24}$/.test(token)) return false;
  const session = sessions.get(token);
  if (!session || session.finished || !session.paused || session.process.exitCode != null) return false;
  try {
    session.process.kill("SIGCONT");
    session.paused = false;
    session.lastAccess = Date.now();
    return true;
  } catch {
    return false;
  }
}

/** Lista saneada de sesiones para el panel de control. */
export function transcodeSessions(): Array<{
  token: string;
  short: string;
  url: string;
  mode: "transcode" | "copy";
  start: number;
  createdAt: string;
  lastAccess: string;
  elapsedMs: number;
  idleMs: number;
  finished: boolean;
  active: boolean;
  paused: boolean;
  audioIndex: number;
  error: string | null;
}> {
  const now = Date.now();
  return Array.from(sessions.values())
    .map((session) => ({
      token: session.token,
      short: `${session.token.slice(0, 8)}…`,
      url: `/api/xuper/transcode/${session.token}/index.m3u8`,
      mode: session.mode,
      start: session.start,
      createdAt: new Date(session.createdAt).toISOString(),
      lastAccess: new Date(session.lastAccess).toISOString(),
      elapsedMs: now - session.createdAt,
      idleMs: now - session.lastAccess,
      finished: session.finished,
      active: !session.finished && !session.error,
      paused: session.paused,
      audioIndex: session.audioIndex,
      // El stderr de ffmpeg puede incluir la URL firmada del CDN: no se
      // publica en el panel.
      error: session.error
        ? session.error.replace(/https?:\/\/\S+/gi, "[url]").slice(-220)
        : null,
    }))
    .sort((a, b) => b.elapsedMs - a.elapsedMs);
}

/** Suma el tamaño y número de archivos de una carpeta (recursivo). */
async function directorySize(dir: string): Promise<{ bytes: number; files: number }> {
  let bytes = 0;
  let files = 0;
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        const sub = await directorySize(path);
        bytes += sub.bytes;
        files += sub.files;
      } else if (entry.isFile()) {
        const info = await stat(path).catch(() => null);
        if (info) {
          bytes += info.size;
          files++;
        }
      }
    }
  } catch {
    // La sesión puede haberse borrado mientras se calculaba.
  }
  return { bytes, files };
}

/* Calcular el tamaño de todas las sesiones recorre cientos de segmentos;
   se cachea unos segundos para no repetirlo en cada sondeo del panel. */
let storageCache: {
  at: number;
  value: Awaited<ReturnType<typeof computeTranscodeStorage>>;
} | null = null;

/** Espacio ocupado por la caché de conversiones y estado del disco. */
async function computeTranscodeStorage(): Promise<{
  dir: string;
  totalBytes: number;
  files: number;
  orphanBytes: number;
  orphanFiles: number;
  sessions: Array<{ token: string; bytes: number; files: number }>;
  disk: { total: number; free: number; available: number } | null;
}> {
  const sessionDirs = new Set(Array.from(sessions.values()).map((session) => session.dir));
  const rows: Array<{ token: string; bytes: number; files: number }> = [];
  let totalBytes = 0;
  let files = 0;

  for (const session of sessions.values()) {
    const size = await directorySize(session.dir);
    rows.push({ token: session.token, bytes: size.bytes, files: size.files });
    totalBytes += size.bytes;
    files += size.files;
  }

  // Restos de sesiones que no están en memoria (por ejemplo, tras un
  // reinicio que no llegó a limpiar): también cuentan como espacio.
  let orphanBytes = 0;
  let orphanFiles = 0;
  try {
    const entries = await readdir(BASE_DIR, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const dir = join(BASE_DIR, entry.name);
      if (sessionDirs.has(dir)) continue;
      const size = await directorySize(dir);
      orphanBytes += size.bytes;
      orphanFiles += size.files;
    }
  } catch {
    // La carpeta todavía no existe.
  }

  totalBytes += orphanBytes;
  files += orphanFiles;

  const info = await statfs(BASE_DIR).catch(() => null);
  return {
    dir: BASE_DIR,
    totalBytes,
    files,
    orphanBytes,
    orphanFiles,
    sessions: rows,
    disk: info
      ? {
          total: Number(info.blocks) * Number(info.bsize),
          // bavail es el espacio disponible para el usuario; bfree incluye
          // bloques reservados que el panel no debería contar como libres.
          free: Number(info.bavail) * Number(info.bsize),
          available: Number(info.bavail) * Number(info.bsize),
        }
      : null,
  };
}

/** Devuelve el espacio ocupado, con una caché corta para no recorrer el disco en cada sondeo. */
export async function transcodeStorage(): Promise<Awaited<ReturnType<typeof computeTranscodeStorage>>> {
  if (storageCache && Date.now() - storageCache.at < 8_000) return storageCache.value;
  const value = await computeTranscodeStorage();
  storageCache = { at: Date.now(), value };
  return value;
}

/** Borra la caché terminada (o todo, si includeActive) y devuelve lo liberado. */
export async function clearTranscodeCache(includeActive = false): Promise<{
  removed: number;
  bytes: number;
}> {
  storageCache = null;
  let removed = 0;
  let bytes = 0;
  const activeDirs = new Set(Array.from(sessions.values()).map((session) => session.dir));

  for (const session of Array.from(sessions.values())) {
    if (!includeActive && !session.finished) continue;
    const size = await directorySize(session.dir);
    bytes += size.bytes;
    await stopSession(session);
    removed++;
  }

  // Restos huérfanos: se pueden borrar siempre, no pertenecen a una
  // conversión viva.
  try {
    const entries = await readdir(BASE_DIR, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const dir = join(BASE_DIR, entry.name);
      if (activeDirs.has(dir)) continue;
      const size = await directorySize(dir);
      bytes += size.bytes;
      await rm(dir, { recursive: true, force: true }).catch(() => {});
      removed++;
    }
  } catch {
    // Sin carpeta no hay nada que borrar.
  }

  return { removed, bytes };
}

/** Estado y ruta de la caché de conversiones (para /api/status). */
export function transcodeInfo(): {
  dir: string;
  maxWidth: number;
  maxHeight: number;
  maxSessions: number;
  maxCached: number;
  maxCopySessions: number;
  windowSegments: number;
  maxCacheBytes: number;
  active: number;
  cached: number;
} {
  const active = Array.from(sessions.values()).filter((session) => !session.finished).length;
  return {
    dir: BASE_DIR,
    maxWidth: MAX_OUTPUT_WIDTH,
    maxHeight: MAX_OUTPUT_HEIGHT,
    maxSessions: MAX_SESSIONS,
    maxCached: MAX_CACHED,
    maxCopySessions: MAX_COPY_SESSIONS,
    windowSegments: WINDOW_SEGMENTS,
    maxCacheBytes: MAX_CACHE_BYTES,
    active,
    cached: sessions.size - active,
  };
}

/** Reenvía una petición del reproductor al HLS generado por ffmpeg. */
export async function handleTranscodeProxy(request: Request, suffix: string): Promise<Response> {
  const cors = { "access-control-allow-origin": "*", "cache-control": "no-cache, no-store, must-revalidate" };
  if (suffix === "/transcode/stop" || suffix === "/transcode/pause" || suffix === "/transcode/resume") {
    const token = new URL(request.url).searchParams.get("token") || "";
    let ok = true;
    if (suffix === "/transcode/stop") await stopTranscode(token);
    else if (suffix === "/transcode/pause") ok = pauseTranscode(token);
    else ok = resumeTranscode(token);
    return new Response(request.method === "HEAD" ? null : JSON.stringify({ ok }), {
      status: 200,
      headers: { ...cors, "content-type": "application/json; charset=utf-8" },
    });
  }
  const parts = suffix.split("/").filter(Boolean);
  // suffix: transcode/<token>/<archivo>
  const token = parts[1] || "";
  const file = parts[2] || "";
  if (!/^[a-f0-9]{24}$/.test(token) || !/^(?:index\.m3u8|init\.mp4|seg\d{5}\.(?:ts|m4s))$/.test(file)) {
    return new Response("Transcode no encontrado", { status: 404, headers: cors });
  }
  const session = sessions.get(token);
  if (!session) {
    return new Response("La conversión ya no está disponible", { status: 404, headers: cors });
  }
  session.lastAccess = Date.now();

  if (file === "index.m3u8") {
    try {
      await waitForPlaylist(session, 10_000);
      let text = await readFile(session.playlist, "utf8");
      // Safari y hls.js pueden arrancar en el borde “live” de un HLS
      // EVENT; este tag fuerza el primer segmento (o el punto pedido).
      if (!/^#EXT-X-START:/m.test(text)) {
        text = text.replace(/^#EXTM3U\s*/m, "#EXTM3U\n#EXT-X-START:TIME-OFFSET=0.0\n");
      }
      return new Response(request.method === "HEAD" ? null : text, {
        status: 200,
        headers: { ...cors, "content-type": "application/vnd.apple.mpegurl; charset=utf-8" },
      });
    } catch (error) {
      return new Response(`Conversión no disponible: ${(error as Error).message}`, {
        status: 502,
        headers: { ...cors, "content-type": "text/plain; charset=utf-8" },
      });
    }
  }

  const path = join(session.dir, file);
  const blob = Bun.file(path);
  if (!(await blob.exists())) {
    return new Response("Segmento no disponible", { status: 404, headers: cors });
  }
  return new Response(request.method === "HEAD" ? null : blob, {
    status: 200,
    headers: {
      ...cors,
      "content-type": file.endsWith(".ts")
        ? "video/mp2t"
        : file.endsWith(".m4s")
          ? "video/mp4"
          : "video/mp4",
    },
  });
}

/** Limpieza periódica de sesiones inactivas y de cachés antiguas. */
const cleaner = setInterval(() => {
  void (async () => {
    const now = Date.now();
    for (const session of Array.from(sessions.values())) {
      if (session.finished) {
        if (now - session.lastAccess > CACHE_MS) await stopSession(session);
      } else if (session.paused) {
        // Una pausa larga no debe consumir CPU, pero se conserva la ventana
        // para que al volver no haya que abrir otra sesión de inmediato.
        if (now - session.lastAccess > PAUSED_IDLE_MS) await stopSession(session);
      } else if (now - session.lastAccess > IDLE_MS) {
        await stopSession(session);
      }
    }
    if ((await freeBytes()) < MIN_FREE_BYTES) await ensureDiskSpace().catch(() => {});
  })();
}, 60_000);
cleaner.unref?.();

console.log(
  `[xuper-transcode] caché en ${BASE_DIR} · ${MAX_SESSIONS} activas · ${MAX_CACHED} en caché · ventana ${WINDOW_SEGMENTS} seg · ${Math.round(MAX_CACHE_BYTES / 1024 / 1024)} MB · salida máx ${MAX_OUTPUT_WIDTH}x${MAX_OUTPUT_HEIGHT}`,
);

/* Al arrancar no hay sesiones en memoria: cualquier carpeta que haya
   quedado de un proceso anterior es basura y se puede borrar. Si se
   despliegan varias instancias, cada una debe usar su propio
   DFLIX_TRANSCODE_DIR. */
void (async () => {
  // Si el proceso anterior dejó ffmpeg huérfanos, se detienen antes de
  // borrar sus carpetas.
  if (process.platform !== "win32") {
    try {
      const killer = spawn("pkill", ["-f", BASE_DIR], { stdio: "ignore" });
      killer.on("error", () => {});
    } catch {
      // pkill no está disponible.
    }
  }
  try {
    const entries = await readdir(BASE_DIR, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        await rm(join(BASE_DIR, entry.name), { recursive: true, force: true }).catch(() => {});
      }
    }
  } catch {
    // La carpeta todavía no existe o no se puede leer.
  }
})();

/** Mata los ffmpeg hijos al apagar el proceso. */
function killAllSessions(): void {
  for (const session of sessions.values()) {
    try {
      if (session.process.exitCode == null) session.process.kill("SIGKILL");
    } catch {
      // ya terminó
    }
  }
}
process.on("exit", killAllSessions);
process.on("SIGTERM", () => { killAllSessions(); process.exit(0); });
process.on("SIGINT", () => { killAllSessions(); process.exit(0); });
