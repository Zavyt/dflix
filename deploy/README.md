# Dflix en producción

Esta carpeta reúne los archivos que hacen falta para ejecutar Dflix en un VPS
con un proceso persistente, HTTPS y streaming sin buffering.

## 1. Requisitos

- Linux con systemd (Debian/Ubuntu, Void, Fedora…).
- [Bun](https://bun.sh) 1.x en `/usr/local/bin/bun` (ajusta la ruta si es otra).
- `ffmpeg` con `libx264` (para el fallback H.264) y `libx265` opcional.
- Chromium/Playwright solo si usas el navegador de respaldo de XuperTV/MovieZone.
- Un dominio con DNS apuntando al VPS.

```bash
# Debian/Ubuntu
sudo apt update
sudo apt install -y ffmpeg nginx caddy
curl -fsSL https://bun.sh/install | bash
# El instalador deja Bun en ~/.bun/bin; muévelo o enlázalo:
sudo ln -s "$HOME/.bun/bin/bun" /usr/local/bin/bun

# Dependencias del navegador de respaldo (opcional)
sudo apt install -y chromium xvfb
```

## 2. Usuario, directorios y código

```bash
sudo useradd --system --create-home --shell /usr/sbin/nologin dflix
sudo install -d -o dflix -g dflix -m 750 /opt/dflix

# Copia el proyecto (git clone, rsync o tar) a /opt/dflix y luego:
cd /opt/dflix
sudo -u dflix bun install --production

sudo install -d -m 750 /etc/dflix
sudo install -m 600 deploy/dflix.env.example /etc/dflix/dflix.env
sudo editor /etc/dflix/dflix.env
```

En `dflix.env` cambia como mínimo:

- `TMDB_API_KEY`
- `DFLIX_PROXY_SECRET` (`openssl rand -hex 32`)
- `DFLIX_DASHBOARD_TOKEN` (`openssl rand -hex 32`)
- `DFLIX_TRANSCODE_DIR` si quieres la caché en otro disco.

`StateDirectory=dflix` y `LogsDirectory=dflix` crean `/var/lib/dflix` y
`/var/log/dflix` con el propietario correcto en el primer arranque.

## 3. Servicio systemd

```bash
sudo install -m 644 deploy/dflix.service /etc/systemd/system/dflix.service
sudo systemctl daemon-reload
sudo systemctl enable --now dflix
sudo systemctl status dflix --no-pager
```

Comprueba que responde solo en localhost:

```bash
curl -fsS http://127.0.0.1:3000/healthz | head -c 500
```

Logs:

```bash
sudo journalctl -u dflix -f
sudo tail -f /var/log/dflix/playback.log
```

## 4. HTTPS con Caddy (recomendado)

Caddy obtiene y renueva el certificado solo. Sustituye el dominio en el
ejemplo y ejecútalo como servicio:

```bash
sudo install -d -m 755 /etc/caddy
sudo cp deploy/Caddyfile /etc/caddy/Caddyfile
sudo editor /etc/caddy/Caddyfile
sudo systemctl reload caddy

# Variables para el Caddyfile:
# /etc/systemd/system/caddy.service.d/override.conf
# [Service]
# Environment=DFLIX_DOMAIN=dflix.example.com
# Environment=ACME_EMAIL=tu@correo.com
```

El bloque `reverse_proxy` usa `flush_interval -1` para que los segmentos HLS
salgan en cuanto están disponibles.

## 5. HTTPS con Nginx

```bash
sudo cp deploy/nginx.conf /etc/nginx/sites-available/dflix
sudo ln -s /etc/nginx/sites-available/dflix /etc/nginx/sites-enabled/dflix
sudo nginx -t && sudo systemctl reload nginx

sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d dflix.example.com
```

El `location /` y `/api/` desactivan `proxy_buffering`, el disco temporal y
los timeouts cortos: sin esto, Nginx acumula el HLS y el vídeo arranca a
trompicones.

## 6. Firewall y límites

- Abre solo `80/tcp` y `443/tcp`. Deja `3000` cerrado al exterior: el
  servicio escucha en `HOST=127.0.0.1`.
- `DFLIX_TRANSCODE_SESSIONS` limita las conversiones H.264 simultáneas.
- `DFLIX_TRANSCODE_COPY_SESSIONS` limita los remux HEVC (Safari/iOS y audio
  español no primero).
- `DFLIX_TRANSCODE_CACHE_BYTES` es el presupuesto de disco de las sesiones
  terminadas; al superarlo se borran las más antiguas.
- `DFLIX_TRANSCODE_WINDOW_SEGMENTS` controla la ventana HLS que se conserva
  por sesión. Con segmentos de 10 s, 24 segmentos son ~4 minutos.
- `DFLIX_TRANSCODE_MIN_FREE` reserva espacio libre antes de abrir una sesión.
- `DFLIX_BROWSER_MAX_PAGES` y `DFLIX_BROWSER_QUEUE` limitan Chromium; el
  navegador se cierra por inactividad (`DFLIX_BROWSER_IDLE_MS`).
- `LimitNOFILE=65536` en la unidad evita quedarse sin sockets con varios
  espectadores y segmentos HLS en paralelo.

## 7. Caché, logs y limpieza

- La caché de remux/transcode vive en `DFLIX_TRANSCODE_DIR`. El panel
  `/dashboard` muestra su ruta, tamaño y botones para borrar sesiones
  terminadas o toda la caché.
- Las sesiones activas se pausan cuando el espectador pausa el vídeo
  (`SIGSTOP`) y se reanudan al reproducir (`SIGCONT`).
- Las sesiones terminadas se conservan `DFLIX_TRANSCODE_CACHE_MS` (6 h por
  defecto) y se limitan por número y por bytes.
- Al arrancar se borran las carpetas huérfanas de ejecuciones anteriores.
- Instala la rotación de logs:

```bash
sudo install -m 644 deploy/logrotate.d-dflix /etc/logrotate.d/dflix
sudo logrotate -d /etc/logrotate.d/dflix
```

## 8. Actualizaciones

```bash
cd /opt/dflix
sudo -u dflix bun install --production
sudo systemctl restart dflix
```

Sube la versión de `?v=` en `public/index.html`/`public/partials/scripts.html`
y `CACHE` en `public/sw.js` cuando cambies JS, CSS o el service worker.

## 9. Comprobaciones rápidas

```bash
curl -fsS https://dflix.example.com/healthz
curl -fsS -o /dev/null -w '%{http_code}\n' https://dflix.example.com/
curl -fsS -H 'X-Dashboard-Token: TU_TOKEN' https://dflix.example.com/api/dashboard | head -c 300
```

En el móvil:

- iPhone/Safari con HEVC: el log debe mostrar `mode: copy-native` (remux
  TS→fMP4, sin H.264) y no debe crecer una película completa en disco.
- Android/Chrome con HEVC y audio español primero: el log debe mostrar
  `hevc-client` y no debe abrir sesión de ffmpeg.
- Android/Chrome con HEVC y audio español en otra pista: `hevc-remux`.
- Navegador sin decodificador HEVC: `h264-transcode`, con salida máxima 720p.
