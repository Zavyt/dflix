/**
 * Autor: Antonio Mirabal · Creado: 2026-12-01
 * Dflix · Pantalla virtual X11 (Xvfb)
 * ------------------------------------
 * Cuando el navegador de respaldo se ejecuta sin `--headless` necesita
 * un servidor X. En un VPS no hay monitor, así que Dflix arranca su
 * propio Xvfb en un display privado y apunta `DISPLAY` ahí.
 *
 * Ventajas frente a lanzar Chromium con ventana en el escritorio real:
 *   - No abre ventanas delante del usuario.
 *   - Funciona igual en un servidor sin entorno gráfico.
 *   - Cada proceso de Dflix usa su propio display, sin mezclar sesiones.
 *
 * Variables:
 *   DFLIX_XVFB=auto|1|0          auto (por defecto) arranca Xvfb si hace
 *                                falta; 1 lo fuerza; 0 usa el DISPLAY actual.
 *   DFLIX_XVFB_DISPLAY=:99       display concreto (si está libre).
 *   DFLIX_XVFB_SCREEN=1440x900x24  tamaño y profundidad de la pantalla.
 *   DFLIX_XVFB_TIMEOUT=8000      espera máxima a que Xvfb arranque.
 *
 * Solo se usa en Linux y solo cuando `DFLIX_BROWSER_HEADLESS=0`; en modo
 * headless no hace falta pantalla.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { platform } from "node:os";

const MODE = String(process.env.DFLIX_XVFB || "auto").trim().toLowerCase();
const SCREEN = String(process.env.DFLIX_XVFB_SCREEN || "1440x900x24").trim();
const START_TIMEOUT = Math.max(1_000, Number(process.env.DFLIX_XVFB_TIMEOUT || 8_000));
const SOCKET_DIR = "/tmp/.X11-unix";

const DISABLED_MODES = new Set(["0", "off", "false", "no", "disabled"]);
const FORCED_MODES = new Set(["1", "on", "true", "yes", "force"]);
const isLinux = platform() === "linux";
const disabled = DISABLED_MODES.has(MODE);
const forced = FORCED_MODES.has(MODE);

let child: ChildProcess | null = null;
let managedDisplay: string | null = null;
let previousDisplay: string | undefined;
let starting: Promise<string | null> | null = null;
let lastError: string | null = null;
let cleanupBound = false;

/** Espera asíncrona sin depender de timers globales. */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Normaliza y valida `:99`; devuelve null si el formato no es válido. */
function displayNumber(value: string): number | null {
  const match = /^:(\d{1,3})$/.exec(value.trim());
  if (!match) return null;
  const number = Number(match[1]);
  return Number.isInteger(number) && number >= 0 && number <= 255 ? number : null;
}

/** Comprueba si un display X ya está ocupado por otro proceso. */
function displayIsFree(number: number): boolean {
  return (
    !existsSync(`${SOCKET_DIR}/X${number}`) &&
    !existsSync(`/tmp/.X${number}-lock`)
  );
}

/** Elige un display libre, respetando DFLIX_XVFB_DISPLAY si está definido. */
function chooseDisplay(): string {
  const wanted = String(process.env.DFLIX_XVFB_DISPLAY || "").trim();
  if (wanted) {
    const number = displayNumber(wanted);
    if (number == null) {
      throw new Error(`DFLIX_XVFB_DISPLAY inválido: «${wanted}». Usa el formato :99`);
    }
    if (!displayIsFree(number)) {
      throw new Error(`El display ${wanted} ya está en uso; elige otro con DFLIX_XVFB_DISPLAY`);
    }
    return wanted;
  }
  for (let number = 99; number <= 130; number++) {
    if (displayIsFree(number)) return `:${number}`;
  }
  throw new Error("No hay ningún display X libre entre :99 y :130");
}

/** Restaura DISPLAY y mata Xvfb cuando termina el proceso de Dflix. */
export function stopVirtualDisplay(): void {
  const current = child;
  const display = managedDisplay;
  child = null;
  managedDisplay = null;
  if (display && process.env.DISPLAY === display) {
    if (previousDisplay) process.env.DISPLAY = previousDisplay;
    else delete process.env.DISPLAY;
  }
  if (current && !current.killed) {
    try {
      current.kill("SIGTERM");
    } catch {
      // El proceso ya había terminado.
    }
  }
}

/** Engancha la limpieza una sola vez, también ante SIGINT/SIGTERM. */
function bindCleanup(): void {
  if (cleanupBound) return;
  cleanupBound = true;

  process.once("exit", stopVirtualDisplay);

  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    const handler = () => {
      stopVirtualDisplay();
      // Se quita el listener y se relanza la señal para conservar el
      // comportamiento normal de cierre (incluido `bun --watch`).
      process.removeListener(signal, handler);
      try {
        process.kill(process.pid, signal);
      } catch {
        process.exit(signal === "SIGINT" ? 130 : 143);
      }
    };
    process.once(signal, handler);
  }
}

/**
 * Garantiza una pantalla virtual y devuelve el `DISPLAY` que debe usar
 * Chromium. Si ya hay un Xvfb propio, lo reutiliza. Si Xvfb no está
 * instalado pero existe un DISPLAY real, devuelve ese como respaldo.
 */
export function ensureVirtualDisplay(): Promise<string | null> {
  if (!isLinux || disabled) return Promise.resolve(process.env.DISPLAY || null);
  if (child && managedDisplay) return Promise.resolve(managedDisplay);
  if (starting) return starting;

  starting = (async () => {
    const display = chooseDisplay();
    const number = displayNumber(display);
    if (number == null) throw new Error(`Display inválido: ${display}`);

    previousDisplay = process.env.DISPLAY;
    lastError = null;

    const proc = spawn(
      "Xvfb",
      [display, "-screen", "0", SCREEN, "-nolisten", "tcp", "-ac", "-noreset"],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    child = proc;

    let stderr = "";
    proc.stderr?.on("data", (chunk: Buffer | string) => {
      if (stderr.length < 4_000) stderr += String(chunk);
    });

    const started = Date.now();
    let exited = false;
    proc.once("exit", () => {
      exited = true;
      if (child === proc) {
        child = null;
        managedDisplay = null;
        if (process.env.DISPLAY === display) {
          if (previousDisplay) process.env.DISPLAY = previousDisplay;
          else delete process.env.DISPLAY;
        }
      }
    });
    proc.once("error", (error) => {
      exited = true;
      lastError = `No se pudo ejecutar Xvfb: ${error.message}`;
    });

    while (Date.now() - started < START_TIMEOUT) {
      if (existsSync(`${SOCKET_DIR}/X${number}`)) {
        managedDisplay = display;
        process.env.DISPLAY = display;
        bindCleanup();
        return display;
      }
      if (exited || proc.exitCode != null) break;
      await sleep(120);
    }

    child = null;
    managedDisplay = null;
    if (!proc.killed) {
      try {
        proc.kill("SIGTERM");
      } catch {
        // Ya terminó.
      }
    }

    const reason = lastError || stderr.trim() || `Xvfb no respondió en ${START_TIMEOUT} ms`;
    const fallback = process.env.DISPLAY || previousDisplay || null;
    if (!forced && fallback) {
      lastError = `${reason}; se usa DISPLAY=${fallback}`;
      return fallback;
    }
    throw new Error(
      `${reason}. Instala Xvfb (en Void Linux: sudo xbps-install -S xorg-server-xvfb) ` +
        "o ejecuta Dflix con DFLIX_XVFB=0 y un DISPLAY disponible.",
    );
  })().finally(() => {
    starting = null;
  });

  return starting;
}

/** Diagnóstico para /healthz y /api/status. */
export function xvfbStatus(): {
  mode: string;
  requested: boolean;
  managed: boolean;
  display: string | null;
  screen: string;
  lastError: string | null;
} {
  return {
    mode: MODE,
    requested: !disabled,
    managed: !!(child && managedDisplay),
    display: managedDisplay || process.env.DISPLAY || null,
    screen: SCREEN,
    lastError,
  };
}
