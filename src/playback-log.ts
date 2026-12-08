/**
 * Autor: Antonio Mirabal · Creado: 2026-12-04
 * Dflix · Registro de reproducciones
 * ----------------------------------
 * Cada vez que se resuelve un vídeo se deja una línea con la URL real,
 * la URL pública de Dflix, el título/serie/episodio, el códec, el
 * contenedor y si se usó HEVC nativo o conversión.
 *
 * El log sale por consola con el prefijo [dflix:play] y, si no se
 * desactiva, también se añade a ~/.cache/dflix/playback.log
 * (configurable con DFLIX_PLAY_LOG).
 */
import { appendFile, mkdir, rename, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const DEFAULT_LOG_FILE = join(homedir(), ".cache", "dflix", "playback.log");
const configuredLog = process.env.DFLIX_PLAY_LOG === undefined ? DEFAULT_LOG_FILE : String(process.env.DFLIX_PLAY_LOG);
const LOG_FILE = configuredLog.replace(/^~(?=$|\/|\\)/, homedir());

let writing: Promise<void> = Promise.resolve();

/** Registra un evento de reproducción (consola + archivo JSONL). */
export function logPlayback(data: Record<string, unknown>): void {
  const record = { at: new Date().toISOString(), ...data };
  const line = JSON.stringify(record);
  console.log(`[dflix:play] ${line}`);

  if (!LOG_FILE || LOG_FILE === "0" || LOG_FILE.toLowerCase() === "off") return;

  writing = writing
    .then(async () => {
      await mkdir(dirname(LOG_FILE), { recursive: true });
      const info = await stat(LOG_FILE).catch(() => null);
      if (info && info.size > 10 * 1024 * 1024) {
        await rename(LOG_FILE, `${LOG_FILE}.1`).catch(() => {});
      }
      await appendFile(LOG_FILE, `${line}\n`, "utf8");
    })
    .catch(() => {
      // Un fallo de disco no debe interrumpir la reproducción.
    });
}

/** Ruta y tamaño actual del log de reproducciones (sin crearlo). */
export async function playbackLogInfo(): Promise<{
  path: string;
  bytes: number;
  exists: boolean;
}> {
  const disabled = !LOG_FILE || LOG_FILE === "0" || LOG_FILE.toLowerCase() === "off";
  if (disabled) return { path: "", bytes: 0, exists: false };
  const info = await stat(LOG_FILE).catch(() => null);
  return { path: LOG_FILE, bytes: info?.size || 0, exists: !!info };
}

/** Borra el log de reproducciones; se recreará con el siguiente evento. */
export async function clearPlaybackLog(): Promise<boolean> {
  const disabled = !LOG_FILE || LOG_FILE === "0" || LOG_FILE.toLowerCase() === "off";
  if (disabled) return false;
  await writing.catch(() => {});
  await rm(LOG_FILE, { force: true }).catch(() => {});
  return true;
}
