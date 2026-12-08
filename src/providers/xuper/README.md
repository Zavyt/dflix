# XuperTV service layer (vendored)

Este directorio contiene una copia adaptada de la capa funcional de
[XUPER-HYDRA-PORT-WEBOS](https://github.com/cristianco7/XUPER-HYDRA-PORT-WEBOS),
publicada bajo licencia MIT por cristianco7.

Archivos originales:

- `magis.js` — sesión, portal, catálogo, búsqueda, detalle y resolución VOD/live.
- `dnsx.js` — resolución DNS-over-HTTPS multi-proveedor.
- `upstream.js` — conexión directa a IP fijada/SNI.
- `moviezone.js` — catálogo de respaldo MovieZone.
- `tvplus.js` — canales TvPlus.
- `proxy.js` — proxy local con normalización HLS/TS y reescritura de segmentos.
- `ts-indexer.js` — índice de segmentos MPEG-TS.
- `seeds-fallback.json` — pool inicial de semillas.

Cambios de integración:

- `proxy.js` usa `DFLIX_XUPER_PROXY_BASE` para generar URLs same-origin
  (`/api/xuper/...`) en lugar de `http://127.0.0.1:<puerto>`.
- La app Dflix expone `/api/xuper/*` y reenvía al proxy local.
- Antes de reenviar un segmento `/api/xuper/hls/<sesión>/<url-base64>`,
  `runtime.ts` valida la URL con la misma protección SSRF del proxy de Dflix
  (solo HTTP/HTTPS, sin IPs privadas, loopback, link-local ni metadatos).
- `proxy.js` ya no cierra los flujos activos al empezar otra reproducción:
  en webOS solo había un reproductor, pero Dflix puede servir a varios
  usuarios a la vez. `/media/abort` sigue disponible como parada global.
- Los canales en vivo llevan su nombre en el id (`xuper:l:<código>~<nombre>`)
  para que una ficha abierta directamente no dependa de la home. El catálogo
  no cruza canales con TMDB (`isLiveContent`).
- Las credenciales/semillas se mantienen por compatibilidad con el proyecto
  original; no deben publicarse ni compartirse.
- La licencia MIT original está en `LICENSE`; cubre el código, no los assets
  gráficos ni la marca XuperTV.

El código original es ES5/CommonJS porque debe funcionar en webOS antiguos.
Dflix lo carga con `createRequire` y lo envuelve con promesas desde
`src/providers/xuper/runtime.ts`.
