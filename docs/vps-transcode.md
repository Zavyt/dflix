# Autor: Antonio Mirabal · 2026-12-09

# Dflix: remux/transcode en un VPS aparte

## Por qué

Vercel sirve la web, pero no puede convertir vídeo: no trae ffmpeg y su
disco no persiste entre peticiones. El reproductor ya evita el H.264 en
dispositivos con HEVC (`public/js/player.js`, `compatMode()`), pero hasta
el remux barato (`copy`, TS→fMP4 sin recodificar) corría ffmpeg en el
servidor. Este split deja la conversión en un VPS con ffmpeg y disco, y
Vercel solo sirve la web.

## Cómo funciona el split

- La web sigue en Vercel. Cuando el reproductor pide una sesión de vídeo,
  Vercel reenvía la creación al VPS (`DFLIX_TRANSCODE_BACKEND`) y devuelve
  la URL absoluta del VPS. El navegador descarga el manifiesto y los
  segmentos directamente del VPS; por Vercel no pasa ni un byte de vídeo.
- El VPS exige una clave (`DFLIX_TRANSCODE_KEY`) para abrir sesiones, así
  nadie más puede usarlo para convertir. Los segmentos se protegen con el
  token aleatorio de la sesión, como antes.
- Los avisos de pausa/reanudación y de cierre de la sesión van al origen
  donde vive la sesión (`transcodeOrigin` en `public/js/player.js`).
- Sin `DFLIX_TRANSCODE_BACKEND` todo funciona como antes (conversión
  local), así que el mismo código corre en el VPS, en local y en Vercel.

## Variables de entorno

En Vercel (Settings → Environment Variables), después del redeploy:

- `DFLIX_TRANSCODE_BACKEND=https://<dominio-del-vps>`
- `DFLIX_TRANSCODE_KEY=<la misma clave del VPS>`

En el VPS (`/etc/dflix-transcode.env`, lo escribe el script):

- `PORT=3000`, `HOST=127.0.0.1`, `DFLIX_PREWARM=0`
- `DFLIX_TRANSCODE_DIR=/var/lib/dflix-transcode`
- `DFLIX_TRANSCODE_KEY=<clave>`

El VPS no necesita `TMDB_API_KEY`: solo convierte vídeo.

## Qué VPS comprar

El remux (`copy`) casi no usa CPU; el transcode a H.264 usa `ultrafast`
a 720p. Con 1-2 vCPU y 1-4 GB de RAM basta. Precios aproximados
revisados en diciembre de 2026 (verifica el precio exacto al comprar):

- **Hetzner CX22** — 2 vCPU, 4 GB RAM, 40 GB NVMe, 20 TB de tráfico,
  ~€4.49/mes. Región recomendada: Ashburn (Virginia, EE. UU.).
- **Contabo Cloud VPS 10** — 4 vCPU, 8 GB RAM, 75 GB NVMe, ~€4.40/mes.
- **Oracle Always Free** — $0 si hay capacidad (2 vCPU AMD, 1 GB RAM,
  o ARM con más RAM). Cuesta conseguir hueco.
- DigitalOcean y Vultr cobran ~$20-24/mes por 2 vCPU / 4 GB: caros para
  esto; sus planes chicos ($4-6/mes, 1 vCPU / 512 MB-1 GB) también
  servirían para remux, pero van justos para el transcode H.264.

## Puesta en marcha

1. Crea el VPS con Ubuntu 24.04.
2. Apunta un dominio al VPS. Sin HTTPS el navegador bloquea el vídeo
   (contenido mixto, la web de Vercel es HTTPS). Opciones gratis:
   DuckDNS (subdominio `tu-nombre.duckdns.org`) o un subdominio de tu
   propio dominio.
3. Entra por SSH como root y corre el instalador:
   `bash scripts/vps-transcode-setup.sh <dominio>`
   El script instala ffmpeg, Bun, Caddy (HTTPS automático), clona el
   repo, crea el servicio `dflix-transcode` y genera la clave si no le
   pasas una: `bash scripts/vps-transcode-setup.sh <dominio> <clave>`.
4. Copia la clave que imprime el script a Vercel junto con
   `DFLIX_TRANSCODE_BACKEND=https://<dominio>` y haz redeploy.
5. Prueba en el iPhone: abre una película y debe reproducir sin caer al
   modo H.264. Si el VPS no responde, el reproductor avisa que no se
   pudo activar el modo compatible.

## Comprobar el VPS

- Sin clave debe dar 403:
  `curl https://<dominio>/api/providers/xuper/transcode?id=x&mode=copy`
- Con clave intenta resolver la fuente (502 si el id no existe, que es
  lo esperado con un id inventado):
  `curl -H "x-dflix-transcode-key: <clave>" "https://<dominio>/api/providers/xuper/transcode?id=x&mode=copy"`
- Logs en vivo: `journalctl -u dflix-transcode -f`
- Actualizar el código en el VPS: `git -C /opt/dflix pull && systemctl restart dflix-transcode`

## Límites que siguen

- Si el VPS se cae, no hay conversión en Vercel a la que caer: el
  reproductor muestra el error del modo compatible. Es a propósito;
  en Vercel no puede funcionar.
- El panel `/dashboard` de Vercel no ve las sesiones del VPS; cada uno
  muestra las suyas.
