/**
 * Autor: Antonio Mirabal · Creado: 2026-12-03
 * Dflix · Bloqueador ligero para el navegador interno
 * ---------------------------------------------------
 * Los embeds de terceros suelen intentar abrir popups, redirigir la
 * pestaña principal a otra web o cargar anuncios. Como el navegador de
 * Dflix corre en segundo plano (Xvfb), no queremos que nada de eso
 * interfiera con la captura del vídeo ni que consuma datos.
 *
 * Este módulo no es un AdBlock completo con EasyList: es una lista
 * corta de redes publicitarias conocidas + patrones de rutas típicas.
 * Se aplica a TODAS las peticiones del contexto de Playwright.
 *
 * Variables:
 *   DFLIX_ADBLOCK=0   desactiva el bloqueador (por defecto está activo)
 */
const DISABLED = String(process.env.DFLIX_ADBLOCK || "1").toLowerCase() === "0";

/** Dominios y subdominios de redes publicitarias/analítica invasiva. */
const BLOCKED_HOSTS = [
  "doubleclick.net",
  "googlesyndication.com",
  "googleadservices.com",
  "googletagservices.com",
  "googletagmanager.com",
  "adservice.google.com",
  "adnxs.com",
  "adsrvr.org",
  "rubiconproject.com",
  "pubmatic.com",
  "openx.net",
  "criteo.com",
  "criteo.net",
  "taboola.com",
  "outbrain.com",
  "propellerads.com",
  "popads.net",
  "popcash.net",
  "onclickads.net",
  "onclckds.com",
  "exoclick.com",
  "exosrv.com",
  "juicyads.com",
  "adsterra.com",
  "clickadu.com",
  "hilltopads.net",
  "trafficjunky.net",
  "trafficfactory.biz",
  "mgid.com",
  "revcontent.com",
  "zergnet.com",
  "scorecardresearch.com",
  "quantserve.com",
  "zedo.com",
  "moatads.com",
  "adroll.com",
  "smartadserver.com",
  "yieldmo.com",
  "amazon-adsystem.com",
  "media.net",
  "bidswitch.net",
  "casalemedia.com",
  "contextweb.com",
  "lijit.com",
  "sovrn.com",
  "sharethrough.com",
  "teads.tv",
  "vidoomy.com",
  "aniview.com",
  "spotxchange.com",
  "springserve.com",
  "tremorhub.com",
  "undertone.com",
  "yieldlab.net",
  "adform.net",
  "adsafeprotected.com",
  "serving-sys.com",
  "sizmek.com",
  "flashtalking.com",
  "innovid.com",
  "mathtag.com",
  "ads.yahoo.com",
  "analytics.yahoo.com",
  "advertising.com",
  "adtech.de",
  "adtechus.com",
  "atwola.com",
  "tribalfusion.com",
  "turn.com",
  "tapad.com",
  "bluekai.com",
  "krxd.net",
  "demdex.net",
  "everesttech.net",
  "omtrdc.net",
  "2mdn.net",
  "360yield.com",
  "3lift.com",
  "indexww.com",
  "improvedigital.com",
  "gumgum.com",
  "districtm.io",
  "emxdgt.com",
  "rhythmone.com",
  "yieldone.com",
  "conversantmedia.com",
  "nativo.com",
  "plista.com",
  "adition.com",
  "stickyadstv.com",
  "innity.com",
  "adcolony.com",
  "unityads.unity3d.com",
  "applovin.com",
  "vungle.com",
  "chartboost.com",
];

/** Patrones de ruta que suelen ser anuncios, popups o pre-roll. */
const BLOCKED_PATH = /(?:\/(?:ads?|advert|advertising|adserver|popunder|popup|preroll|pre-roll|vast|vpaid|banners?|sponsors?|promos?)(?:[\/._-]|$))/i;

/** Tipos donde una ruta de anuncio es claramente prescindible. */
const PATH_TYPES = new Set([
  "script",
  "image",
  "xhr",
  "fetch",
  "sub_frame",
  "other",
]);

/** Devuelve true si la petición debe bloquearse. */
export function isBlockedRequest(rawUrl: string, resourceType: string): boolean {
  if (DISABLED) return false;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;

  const host = url.hostname.toLowerCase().replace(/^\./, "");
  if (!host) return false;
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith("." + blocked)) return true;
  }

  // No se bloquean documentos ni media por una coincidencia de ruta:
  // algunos CDN legítimos usan nombres como /media/ o /player/.
  if (PATH_TYPES.has(resourceType) && BLOCKED_PATH.test(url.pathname)) return true;

  return false;
}

/** Estado para diagnóstico. */
export function adblockStatus(): { enabled: boolean; hosts: number } {
  return { enabled: !DISABLED, hosts: BLOCKED_HOSTS.length };
}
