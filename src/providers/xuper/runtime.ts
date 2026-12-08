/**
 * Autor: Antonio Mirabal · Creado: 2026-12-03
 * Dflix · Puente con la capa funcional de XuperTV
 * ------------------------------------------------
 * XuperTV aporta el portal (cifrado, sesiones, semillas), la resolución
 * DNS-over-HTTPS, la selección de CDN, el VOD y la TV en vivo. Su código
 * original es ES5/CommonJS porque también corre en webOS antiguos; aquí
 * se carga con `createRequire` y se envuelve con promesas para que el
 * provider TypeScript de Dflix pueda usarlo.
 *
 * El proxy de Xuper se arranca en 127.0.0.1 y Dflix lo publica en
 * `/api/xuper/*`, de modo que el navegador recibe URLs same-origin.
 */
import { createRequire } from "node:module";
import { assertPublicUrl } from "../../proxy";
import { handleTranscodeProxy } from "./transcode";

process.env.DFLIX_XUPER_PROXY_BASE = process.env.DFLIX_XUPER_PROXY_BASE || "/api/xuper";

const require = createRequire(import.meta.url);
export const magis: any = require("./lib/magis.js");
export const proxy: any = require("./lib/proxy.js");
export const tvplus: any = require("./lib/tvplus.js");
export const moviezone: any = require("./lib/moviezone.js");

export type XuperRecord = Record<string, any>;

/** Convierte una función de callback del servicio en una promesa. */
export function call<T = any>(fn: (...args: any[]) => void, ...args: any[]): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    try {
      fn(...args, (error: unknown, result: T) => {
        if (error) reject(error instanceof Error ? error : new Error(String(error)));
        else resolve(result);
      });
    } catch (error) {
      reject(error);
    }
  });
}

let proxyStarting: Promise<number> | null = null;

/** Arranca (una sola vez) el proxy local de Xuper y devuelve su puerto. */
export function ensureProxy(): Promise<number> {
  const current = Number(proxy.port?.() || 0);
  if (current > 0) return Promise.resolve(current);
  if (proxyStarting) return proxyStarting;

  proxyStarting = new Promise<number>((resolve, reject) => {
    try {
      proxy.start((error: unknown, port: number) => {
        if (error) reject(error instanceof Error ? error : new Error(String(error)));
        else resolve(Number(port));
      });
    } catch (error) {
      reject(error);
    }
  }).finally(() => {
    proxyStarting = null;
  });

  return proxyStarting;
}

export interface XuperProxyVideo {
  /** URL same-origin para el reproductor. */
  url: string;
  /** "hls" o "mp4". */
  type: "hls" | "mp4";
}

/**
 * Registra un vídeo en el proxy de Xuper y devuelve su URL pública de
 * Dflix. Los TS crudos se sirven como HLS virtual.
 */
export function addVideo(
  source: string,
  headers: XuperRecord | null | undefined,
  duration: number,
  backupUrls: unknown[],
  options: { live?: boolean; is247?: boolean; hls?: boolean } = {},
): XuperProxyVideo {
  const token = proxy.add(
    source,
    headers || {},
    Number(duration) || 0,
    "",
    backupUrls || [],
    !!options.live,
    !!options.is247,
  );
  const hls =
    !!options.live ||
    !!options.hls ||
    /\.m3u8(?:[?#]|$)/i.test(source) ||
    !/\.(?:mp4|m4v)(?:[?#]|$)/i.test(source);
  return {
    url: `${proxy.baseUrl()}/media/${token}/${hls ? "stream.m3u8" : "stream.mp4"}`,
    type: hls ? "hls" : "mp4",
  };
}

/** Publica un subtítulo en el proxy y devuelve su URL same-origin. */
export function addSubtitle(source: string): string {
  try {
    return proxy.addSubtitle(source);
  } catch {
    return source;
  }
}

const HOP_HEADERS = new Set([
  "host",
  "connection",
  "keep-alive",
  "transfer-encoding",
  "upgrade",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
]);

/** Reenvía `/api/xuper/*` al proxy local de Xuper. */
export async function handleXuperProxy(request: Request): Promise<Response> {
  const port = Number(proxy.port?.() || 0);
  if (!port) {
    return new Response(JSON.stringify({ ok: false, error: "Proxy XuperTV no iniciado" }), {
      status: 503,
      headers: { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*" },
    });
  }

  const incoming = new URL(request.url);
  const suffix = incoming.pathname.replace(/^\/api\/xuper/, "") || "/";

  // El HLS generado por ffmpeg para el modo compatible vive en
  // /api/xuper/transcode/<token>/… y lo sirve este mismo módulo.
  if (suffix.startsWith("/transcode/")) {
    return handleTranscodeProxy(request, suffix);
  }

  // Los segmentos HLS de Xuper viajan como /hls/<sesión>/<url-en-base64>.
  // El cliente podría cambiar el base64 por una URL interna; se valida
  // antes de reenviar para que este proxy no se convierta en un SSRF.
  if (suffix.startsWith("/hls/")) {
    const parts = suffix.split("/");
    const encoded = parts[3] || "";
    let child = "";
    try {
      child = Buffer.from(encoded, "base64url").toString("utf8");
    } catch {
      child = "";
    }
    if (!child) {
      return new Response(JSON.stringify({ ok: false, error: "Segmento HLS inválido" }), {
        status: 400,
        headers: { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*" },
      });
    }
    try {
      await assertPublicUrl(child);
    } catch (error) {
      return new Response(
        JSON.stringify({ ok: false, error: `Segmento HLS bloqueado: ${(error as Error).message}` }),
        {
          status: 403,
          headers: { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*" },
        },
      );
    }
  }

  const target = `http://127.0.0.1:${port}${suffix}${incoming.search}`;

  const headers = new Headers();
  for (const [key, value] of request.headers) {
    if (!HOP_HEADERS.has(key.toLowerCase())) headers.set(key, value);
  }

  try {
    const upstream = await fetch(target, {
      method: request.method,
      headers,
      redirect: "manual",
    });
    const responseHeaders = new Headers();
    for (const [key, value] of upstream.headers) {
      const name = key.toLowerCase();
      if (name === "connection" || name === "transfer-encoding" || name === "content-encoding") continue;
      responseHeaders.set(key, value);
    }
    responseHeaders.set("access-control-allow-origin", "*");
    const body =
      request.method === "HEAD" || upstream.status === 204 || upstream.status === 304
        ? null
        : upstream.body;
    return new Response(body, { status: upstream.status, headers: responseHeaders });
  } catch (error) {
    return new Response(
      JSON.stringify({ ok: false, error: `Proxy XuperTV: ${(error as Error).message}` }),
      {
        status: 502,
        headers: { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*" },
      },
    );
  }
}
