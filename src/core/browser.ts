/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Puente de navegador para Cloudflare y reproductores JS
 * --------------------------------------------------------------
 * Equivale al WebViewResolver del APK, pero usando Chromium mediante
 * Playwright. Está pensado para usarse solo como fallback:
 *
 *   - Un único contexto persistente (cookies cf_clearance incluidas).
 *   - Máximo de páginas simultáneas configurable.
 *   - Cola con límite y timeout para no degradar el servidor.
 *   - Cierre automático del navegador tras un periodo inactivo.
 *
 * Variables:
 *   DFLIX_BROWSER=0                desactiva el navegador
 *   DFLIX_BROWSER_HEADLESS=0       lanza Chromium con ventana (Xvfb)
 *   DFLIX_XVFB=auto|1|0            arranca/usa una pantalla Xvfb propia
 *   DFLIX_XVFB_DISPLAY=:99         display virtual concreto
 *   DFLIX_XVFB_SCREEN=1440x900x24  tamaño de la pantalla virtual
 *   DFLIX_BROWSER_MAX_PAGES=2      páginas concurrentes
 *   DFLIX_BROWSER_QUEUE=24         peticiones máximas en espera
 *   DFLIX_BROWSER_TIMEOUT=45000    timeout de navegación/espera
 *   DFLIX_BROWSER_IDLE_MS=300000   cierre por inactividad
 *   DFLIX_BROWSER_PROFILE=...      ruta del perfil persistente
 *   DFLIX_BROWSER_UA=...           User-Agent exacto del navegador
 *   DFLIX_ADBLOCK=0                desactiva el bloqueador de anuncios
 */
import type { BrowserContext, Frame, Page, Response } from "playwright";
import { setCookie } from "./http";
import { adblockStatus, isBlockedRequest } from "./adblock";
import { ensureVirtualDisplay, stopVirtualDisplay, xvfbStatus } from "./xvfb";

export const BROWSER_USER_AGENT =
  process.env.DFLIX_BROWSER_UA ||
  "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/116.0.0.0 Mobile Safari/537.36";

const ENABLED = process.env.DFLIX_BROWSER !== "0";
const HEADLESS = process.env.DFLIX_BROWSER_HEADLESS !== "0";
const MAX_PAGES = Math.max(1, Number(process.env.DFLIX_BROWSER_MAX_PAGES || 2));
const MAX_QUEUE = Math.max(1, Number(process.env.DFLIX_BROWSER_QUEUE || 24));
const TIMEOUT = Math.max(5_000, Number(process.env.DFLIX_BROWSER_TIMEOUT || 45_000));
const IDLE_MS = Math.max(30_000, Number(process.env.DFLIX_BROWSER_IDLE_MS || 300_000));
const PROFILE = process.env.DFLIX_BROWSER_PROFILE || ".browser-profile";

export class BrowserUnavailableError extends Error {
  constructor(message = "El navegador de respaldo no está disponible") {
    super(message);
    this.name = "BrowserUnavailableError";
  }
}

export class BrowserBusyError extends Error {
  constructor() {
    super("El navegador de respaldo está ocupado; inténtalo de nuevo en unos segundos");
    this.name = "BrowserBusyError";
  }
}

interface Waiter {
  resolve: (release: () => void) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** Semáforo con cola limitada y timeout (sin dependencias externas). */
class Semaphore {
  private active = 0;
  private readonly waiters: Waiter[] = [];

  constructor(
    private readonly limit: number,
    private readonly maxQueue: number,
  ) {}

  async acquire(timeoutMs: number): Promise<() => void> {
    if (this.active < this.limit) {
      this.active++;
      return this.releaseFn();
    }
    if (this.waiters.length >= this.maxQueue) throw new BrowserBusyError();

    return new Promise<() => void>((resolve, reject) => {
      const waiter: Waiter = {
        resolve,
        reject,
        timer: setTimeout(() => {
          const index = this.waiters.indexOf(waiter);
          if (index >= 0) this.waiters.splice(index, 1);
          reject(new BrowserBusyError());
        }, timeoutMs),
      };
      this.waiters.push(waiter);
    });
  }

  private releaseFn(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;

      const next = this.waiters.shift();
      if (next) {
        clearTimeout(next.timer);
        next.resolve(this.releaseFn());
        return;
      }
      this.active = Math.max(0, this.active - 1);
      onBrowserIdle();
    };
  }

  stats() {
    return { active: this.active, queued: this.waiters.length, limit: this.limit };
  }
}

const semaphore = new Semaphore(MAX_PAGES, MAX_QUEUE);

let contextPromise: Promise<BrowserContext> | null = null;
let context: BrowserContext | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let lastActivity = 0;

function clearIdle(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
}

function scheduleIdleClose(): void {
  clearIdle();
  idleTimer = setTimeout(() => {
    if (semaphore.stats().active === 0) void closeBrowser();
  }, IDLE_MS);
  idleTimer.unref?.();
}

function onBrowserIdle(): void {
  lastActivity = Date.now();
  if (semaphore.stats().active === 0) scheduleIdleClose();
}

async function getContext(): Promise<BrowserContext> {
  if (!ENABLED) {
    throw new BrowserUnavailableError(
      "DFLIX_BROWSER=0: el fallback de navegador está desactivado",
    );
  }
  if (contextPromise) return contextPromise;

  contextPromise = (async () => {
    let chromium;
    try {
      ({ chromium } = await import("playwright"));
    } catch (error) {
      throw new BrowserUnavailableError(
        `Playwright no está instalado: ${(error as Error).message}`,
      );
    }

    try {
      // En modo visible hace falta un servidor X. Si no hay uno, Dflix
      // arranca Xvfb en un display privado y apunta DISPLAY ahí.
      if (!HEADLESS) {
        const display = await ensureVirtualDisplay();
        if (!display) {
          throw new Error(
            "No hay pantalla X disponible. Instala Xvfb o usa DFLIX_BROWSER_HEADLESS=1.",
          );
        }
      }
      const executablePath = chromium.executablePath();
      const args = [
        "--disable-dev-shm-usage",
        "--no-sandbox",
        "--disable-gpu",
        "--disable-background-networking",
        "--disable-component-update",
        "--disable-default-apps",
        "--no-first-run",
        "--disable-blink-features=AutomationControlled",
      ];
      // El headless shell de Playwright activa el anti-debug del player.
      // El Chrome completo con --headless=new se comporta como el WebView.
      if (HEADLESS) args.push("--headless=new");

      context = await chromium.launchPersistentContext(PROFILE, {
        headless: false,
        executablePath,
        userAgent: BROWSER_USER_AGENT,
        locale: "es-ES",
        timezoneId: "America/Mexico_City",
        viewport: { width: 1280, height: 800 },
        ignoreHTTPSErrors: true,
        args,
      });
      // Bloquea anuncios, trackers y documentos de redes publicitarias
      // antes de que lleguen al embed. Los popups se cierran en withPage.
      await context.route("**/*", async (route) => {
        const request = route.request();
        if (isBlockedRequest(request.url(), request.resourceType())) {
          await route.abort().catch(() => {});
          return;
        }
        await route.continue().catch(() => {});
      });
      // Los reproductores comprueban navigator.webdriver para expulsar
      // navegadores automatizados; se oculta el flag, igual que un WebView.
      await context.addInitScript(() => {
        try {
          Object.defineProperty(navigator, "webdriver", { get: () => false });
        } catch {
          // Navegadores que no permiten redefinirlo.
        }
        // Corta las ventanas emergentes de los embeds sin afectar al
        // reproductor principal.
        try {
          window.open = (() => null) as typeof window.open;
        } catch {
          // Algunos contextos no permiten redefinir window.open.
        }
      });
      context.setDefaultTimeout(TIMEOUT);
      context.setDefaultNavigationTimeout(TIMEOUT);
      // Si Chromium se cierra o cae, la siguiente petición vuelve a
      // lanzarlo en vez de quedarse con un contexto muerto.
      context.on("close", () => {
        context = null;
        contextPromise = null;
        clearIdle();
      });
      scheduleIdleClose();
      return context;
    } catch (error) {
      contextPromise = null;
      context = null;
      throw new BrowserUnavailableError(
        `No se pudo iniciar Chromium: ${(error as Error).message}`,
      );
    }
  })();

  return contextPromise;
}

/** Sincroniza TODAS las cookies del navegador con el cookie jar de http.ts. */
export async function syncBrowserCookies(): Promise<void> {
  if (!context) return;
  const cookies = await context.cookies().catch(() => []);
  for (const cookie of cookies) {
    const domain = cookie.domain.replace(/^\./, "");
    const protocol = cookie.secure ? "https" : "http";
    setCookie(`${protocol}://${domain}${cookie.path || "/"}`, cookie.name, cookie.value);
  }
}

async function waitForChallenge(page: Page): Promise<void> {
  await page
    .waitForFunction(
      () => {
        const title = (document.title || "").toLowerCase();
        if (title.includes("just a moment") || title.includes("attention required")) return false;
        if (document.querySelector("#challenge-form, #cf-challenge-running")) return false;
        return true;
      },
      { timeout: Math.min(TIMEOUT, 30_000) },
    )
    .catch(() => {
      // Si no desaparece, se devuelve el HTML actual; el caller decide.
    });
}

async function withPage<T>(
  task: (page: Page) => Promise<T>,
  timeoutMs = TIMEOUT,
): Promise<T> {
  const release = await semaphore.acquire(timeoutMs);
  let page: Page | null = null;
  try {
    // Reintento único si el contexto anterior se cerró (caída de
    // Chromium, conflicto de perfil o cierre por inactividad).
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const ctx = await getContext();
        page = await ctx.newPage();
        break;
      } catch (error) {
        if (attempt === 0 && /closed/i.test((error as Error).message)) {
          context = null;
          contextPromise = null;
          continue;
        }
        throw error;
      }
    }
    if (!page) throw new BrowserUnavailableError("No se pudo abrir una página del navegador");
    page.setDefaultTimeout(timeoutMs);
    page.setDefaultNavigationTimeout(timeoutMs);
    // Publicidad agresiva: los embeds abren pestañas nuevas o lanzan
    // alertas para que el usuario pulse el anuncio. Se cierran solas.
    page.on("popup", (popup) => {
      void popup.close().catch(() => {});
    });
    page.on("dialog", (dialog) => {
      void dialog.dismiss().catch(() => {});
    });
    const result = await task(page);
    await syncBrowserCookies();
    return result;
  } finally {
    if (page) await page.close().catch(() => {});
    release();
  }
}

/**
 * Carga una URL en Chromium y devuelve el HTML final. Usa el perfil
 * persistente, por lo que reutiliza cf_clearance entre peticiones.
 */
export async function browserHtml(url: string, referer?: string): Promise<string> {
  return withPage(async (page) => {
    await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: TIMEOUT,
      referer,
    });
    await waitForChallenge(page);
    return page.content();
  });
}

export interface BrowserMedia {
  url: string;
  host: string;
  /** URL del iframe/página que originó el vídeo (para Referer). */
  referer?: string;
}

/**
 * Abre una ficha (no el player suelto), pulsa el primer servidor con un
 * click real y captura el vídeo. Es el flujo que usa un usuario normal:
 * el player se carga dentro de un iframe y evita su comprobación `isTop`.
 */
export async function resolveMediaFromDetail(
  detailUrl: string,
  options: { referer?: string; timeout?: number; clickSelector?: string } = {},
): Promise<BrowserMedia> {
  const timeout = options.timeout ?? TIMEOUT;

  return withPage(async (page) => {
    const media: string[] = [];
    let resolveMedia: ((url: string) => void) | null = null;
    let mediaTimer: ReturnType<typeof setTimeout> | null = null;
    // La espera termina resolviendo con cadena vacía. Antes se rechazaba
    // y, si el timeout saltaba antes de que alguien escuchara la promesa,
    // Bun mostraba un "unhandled rejection" con esta pila aunque la API
    // devolviera un error controlado.
    const mediaPromise = new Promise<string>((resolve) => {
      resolveMedia = resolve;
      mediaTimer = setTimeout(() => resolve(""), timeout);
      mediaTimer.unref?.();
    });

    const onResponse = (response: Response) => {
      const request = response.request();
      const type = request.resourceType();
      const url = response.url();
      const isHls = /\.m3u8(?:[?#]|$)/i.test(url);
      const isMp4 = /\.mp4(?:[?#]|$)/i.test(url);
      const isProxy = /\/p\.php\?(?:[^#]*&)?url=/i.test(url);
      if (!isHls && !isProxy && !(type === "media" && isMp4)) return;

      media.push(url);
      if (isHls || isProxy) resolveMedia?.(url);
    };
    page.on("response", onResponse);

    try {
      await page.goto(detailUrl, {
        waitUntil: "domcontentloaded",
        timeout,
        referer: options.referer,
      });
      await waitForChallenge(page);

      const selector = options.clickSelector || "button.server-btn, [data-server-btn]";
      const buttons = page.locator(selector);
      await buttons
        .first()
        .waitFor({ state: "visible", timeout: Math.min(20_000, timeout) })
        .catch(() => {});

      const count = await buttons.count().catch(() => 0);
      const attempts = count > 0 ? Math.min(count, Math.max(1, Math.ceil(timeout / 10_000))) : 1;
      let url = "";

      for (let i = 0; i < attempts; i++) {
        if (count > 0) {
          const button = buttons.nth(i);
          const label = (await button.innerText().catch(() => "")).toLowerCase();
          if (!label.includes("premium")) {
            await button.click({ timeout: 8_000 }).catch(() => {});
          }
        }

        // Algunos players cargan en iframe y exigen un click dentro.
        await page.waitForTimeout(2_500);
        for (const frame of page.frames()) {
          if (frame === page.mainFrame() || frame.url().startsWith("about:")) continue;
          for (const selector of ["#playBtn", "#iwSwitchBtn", ".plyr__control--overlaid"]) {
            const inner = frame.locator(selector).first();
            if ((await inner.count().catch(() => 0)) > 0) {
              await inner.click({ force: true, timeout: 3_000 }).catch(() => {});
              break;
            }
          }
        }

        url = await Promise.race([
          mediaPromise.catch(() => ""),
          page.waitForTimeout(7_000).then(() => ""),
        ]);
        if (url) break;
      }

      if (!url) {
        const direct = await page.evaluate(() => {
          const entries = performance
            .getEntriesByType("resource")
            .map((entry : { name : string }) => entry.name)
            .filter((name : string) => /\.(m3u8|mp4)(?:[?#]|$)|\/p\.php\?/i.test(name));
          return entries.length ? entries[entries.length - 1] : "";
        }).catch(() => "");
        url = direct || "";
      }
      if (!url) url = media.find((value) => /\.(m3u8|mp4)(?:[?#]|$)/i.test(value)) || media[0] || "";
      if (!url) throw new Error("No se encontró la URL de vídeo en la ficha");

      let host = "";
      try {
        host = new URL(url).host;
      } catch {
        host = "";
      }
      return { url, host };
    } finally {
      if (mediaTimer) clearTimeout(mediaTimer);
      page.off("response", onResponse);
    }
  }, timeout + 5_000);
}

/**
 * Abre un reproductor, pulsa el primer servidor disponible con un click
 * real y captura la petición de media (.m3u8/.mp4). Es el equivalente
 * al WebView del APK para reproductores que exigen interacción.
 */
export async function resolveMediaFromPlayer(
  playerUrl: string,
  options: { referer?: string; timeout?: number; clickSelector?: string } = {},
): Promise<BrowserMedia> {
  const timeout = options.timeout ?? TIMEOUT;

  return withPage(async (page) => {
    const media: string[] = [];
    let resolveMedia: ((url: string) => void) | null = null;
    let mediaTimer: ReturnType<typeof setTimeout> | null = null;
    // La espera termina resolviendo con cadena vacía. Antes se rechazaba
    // y, si el timeout saltaba antes de que alguien escuchara la promesa,
    // Bun mostraba un "unhandled rejection" con esta pila aunque la API
    // devolviera un error controlado.
    const mediaPromise = new Promise<string>((resolve) => {
      resolveMedia = resolve;
      mediaTimer = setTimeout(() => resolve(""), timeout);
      mediaTimer.unref?.();
    });

    const onResponse = (response: Response) => {
      const request = response.request();
      const type = request.resourceType();
      const url = response.url();
      const isHls = /\.m3u8(?:[?#]|$)/i.test(url);
      const isMp4 = /\.mp4(?:[?#]|$)/i.test(url);
      const isProxy = /\/p\.php\?(?:[^#]*&)?url=/i.test(url);
      if (!isHls && !isProxy && !(type === "media" && isMp4)) return;

      media.push(url);
      if (isHls || isProxy) resolveMedia?.(url);
    };
    page.on("response", onResponse);

    try {
      await page.goto(playerUrl, {
        waitUntil: "domcontentloaded",
        timeout,
        referer: options.referer,
      });
      await waitForChallenge(page);

      const selectors = [
        options.clickSelector,
        "[data-server-btn]",
        "button.server-btn",
        "button.tab",
        ".tab",
      ].filter(Boolean) as string[];

      // El reproductor pinta las pestañas después de sus propias llamadas.
      await page
        .locator(selectors.join(","))
        .first()
        .waitFor({ state: "visible", timeout: Math.min(20_000, timeout) })
        .catch(() => {});

      for (const selector of selectors) {
        const button = page.locator(selector).first();
        if ((await button.count().catch(() => 0)) > 0) {
          await button.click({ timeout: 8_000 }).catch(() => {});
          break;
        }
      }

      let url = await Promise.race([
        mediaPromise,
        page.waitForTimeout(timeout).then(() => ""),
      ]);

      if (!url) {
        const direct = await page.evaluate(() => {
          const video = document.querySelector("video");
          if (video?.currentSrc && !video.currentSrc.startsWith("blob:")) return video.currentSrc;
          const entries = performance
            .getEntriesByType("resource")
            .map((entry : { name : string }) => entry.name)
            .filter((name : string) => /\.(m3u8|mp4)(?:[?#]|$)|\/p\.php\?/i.test(name));
          return entries.length ? entries[entries.length - 1] : "";
        }).catch(() => "");
        url = direct || "";
      }

      if (!url) {
        const mp4 = media.find((value) => /\.mp4(?:[?#]|$)/i.test(value));
        url = mp4 || media[0] || "";
      }
      if (!url) throw new Error("No se encontró la URL de vídeo en el reproductor");

      let host = "";
      try {
        host = new URL(url).host;
      } catch {
        host = "";
      }
      return { url, host };
    } finally {
      if (mediaTimer) clearTimeout(mediaTimer);
      page.off("response", onResponse);
    }
  }, timeout + 5_000);
}

/**
 * Abre un embed que pinta su propio reproductor (Filemoon y similares),
 * pulsa el botón central/iframes y captura la petición HLS/MP4. Es el
 * flujo pensado para reproductores SPA que resuelven un challenge de
 * JavaScript después de un click humano.
 */
export async function resolveMediaFromEmbed(
  embedUrl: string,
  options: {
    referer?: string;
    timeout?: number;
    clickSelector?: string;
    /** Valida cada candidato; si devuelve false se sigue esperando otro. */
    acceptMedia?: (media: { url: string; referer?: string }) => boolean | Promise<boolean>;
  } = {},
): Promise<BrowserMedia> {
  const timeout = options.timeout ?? TIMEOUT;

  return withPage(async (page) => {
    const media: { url: string; referer: string }[] = [];
    const seen = new Set<string>();
    const tried = new Set<string>();

    const acceptNext = async (): Promise<{ url: string; referer: string } | null> => {
      for (const candidate of media) {
        if (tried.has(candidate.url)) continue;
        tried.add(candidate.url);
        try {
          if (!options.acceptMedia || (await options.acceptMedia(candidate))) return candidate;
        } catch {
          // Un candidato que no se puede validar se descarta.
        }
      }
      return null;
    };

    const onResponse = (response: Response) => {
      const request = response.request();
      const type = request.resourceType();
      const url = response.url();
      const isHls = /\.m3u8(?:[?#]|$)/i.test(url);
      const isMp4 = /\.mp4(?:[?#]|$)/i.test(url);
      const isProxy = /\/p\.php\?(?:[^#]*&)?url=/i.test(url);
      if (!isHls && !isProxy && !(type === "media" && isMp4)) return;
      if (seen.has(url)) return;
      seen.add(url);

      let referer = "";
      try {
        referer = request.frame()?.url() || "";
      } catch {
        referer = "";
      }
      media.push({ url, referer });
    };
    page.on("response", onResponse);

    try {
      await page.goto(embedUrl, {
        waitUntil: "domcontentloaded",
        timeout,
        referer: options.referer,
      });
      await waitForChallenge(page);

      const selectors = [
        options.clickSelector,
        "#playBtn",
        "#iwSwitchBtn",
        ".plyr__control--overlaid",
        ".vjs-big-play-button",
        "button[aria-label*='play' i]",
        "[class*='play-button']",
        "[class*='player-play']",
      ].filter(Boolean) as string[];

      const lastClick = new Map<Frame, number>();
      const deadline = Date.now() + timeout;
      let first = true;
      let picked = await acceptNext();

      while (!picked && Date.now() < deadline) {
        // El embed necesita cargar su JS y, en Filemoon, resolver una
        // prueba de trabajo (proof-of-work) antes de pedir el HLS.
        await page.waitForTimeout(first ? 2_500 : 1_500);
        first = false;
        picked = await acceptNext();
        if (picked) break;

        for (const frame of page.frames()) {
          if (frame.isDetached()) continue;

          let clickedSelector = false;
          for (const selector of selectors) {
            const locator = frame.locator(selector).first();
            if ((await locator.count().catch(() => 0)) === 0) continue;
            if (await locator.isVisible().catch(() => false)) {
              await locator.click({ force: true, timeout: 2_000 }).catch(() => {});
              clickedSelector = true;
            }
          }
          if (clickedSelector) continue;

          // Muchos embeds solo tienen un botón central dentro del iframe.
          // Se pulsa una vez cada 10 s para no pausar la reproducción si
          // el challenge tarda en resolver.
          const now = Date.now();
          if (now - (lastClick.get(frame) || 0) < 10_000) continue;
          lastClick.set(frame, now);
          const box = await frame.locator("body").boundingBox().catch(() => null);
          if (box && box.width > 40 && box.height > 40) {
            await page.mouse
              .click(box.x + box.width / 2, box.y + box.height / 2)
              .catch(() => {});
          }
        }
        picked = await acceptNext();
      }

      if (!picked) {
        const direct = await page.evaluate(() => {
          const video = document.querySelector("video");
          if (video?.currentSrc && !video.currentSrc.startsWith("blob:")) return video.currentSrc;
          const entries = performance.getEntriesByType("resource").map((entry : { name : string }) => entry.name);
          return entries.find((name : string) => /\.(m3u8|mp4)(?:[?#]|$)|\/p\.php\?/i.test(name)) || "";
        }).catch(() => "");
        if (direct && !tried.has(direct)) {
          tried.add(direct);
          const candidate = { url: direct, referer: page.url() };
          try {
            if (!options.acceptMedia || (await options.acceptMedia(candidate))) picked = candidate;
          } catch {
            // Se descarta igual que los candidatos anteriores.
          }
        }
      }

      if (!picked) {
        throw new Error("No se encontró una URL de vídeo válida en el reproductor");
      }

      let host = "";
      try {
        host = new URL(picked.url).host;
      } catch {
        host = "";
      }
      return { url: picked.url, host, referer: picked.referer || page.url() };
    } finally {
      page.off("response", onResponse);
    }
  }, timeout + 5_000);
}

/** Datos de diagnóstico para /healthz o /api/status. */
export function browserStatus() {
  return {
    enabled: ENABLED,
    started: !!context,
    headless: HEADLESS,
    ...semaphore.stats(),
    queueLimit: MAX_QUEUE,
    idleMs: IDLE_MS,
    adblock: adblockStatus(),
    xvfb: xvfbStatus(),
  };
}

/** Cierra Chromium y limpia el contexto persistente en memoria. */
export async function closeBrowser(): Promise<void> {
  clearIdle();
  const current = context;
  context = null;
  contextPromise = null;
  if (current) await current.close().catch(() => {});
  // Sin navegador no hace falta mantener la pantalla virtual encendida;
  // se vuelve a crear cuando la siguiente petición abra Chromium.
  if (!HEADLESS) stopVirtualDisplay();
}

process.once("beforeExit", () => {
  void closeBrowser();
});
