# Dependencias locales del reproductor

Estos archivos se sirven desde Dflix para que el reproductor no dependa de
un CDN externo (bloqueos, caídas o redes restrictivas).

| Archivo | Versión | Licencia |
|---|---|---|
| `videojs/video.min.js` | Video.js 8.24.2 | Apache-2.0 |
| `hls/hls.min.js` | hls.js 1.6.19 | Apache-2.0 |

La build completa de hls.js 1.6+ es necesaria para demuxar HEVC/H.265 dentro
de MPEG-TS en Android, Chrome y Firefox con MSE-HEVC. Las builds 1.5.x no
incluyen esa ruta y solo sirven para H.264. Los avisos de licencia originales
están incluidos en la cabecera de cada archivo minificado. Para actualizarlos,
descarga las versiones nuevas desde
sus repositorios oficiales y sube `?v=` en `public/index.html` y `CACHE` en
`public/sw.js`.
