#!/usr/bin/env bash
# Autor: Antonio Mirabal · 2026-12-09
# Instala Dflix como backend remoto de remux/transcode (VPS) para que Vercel
# ya no tenga que convertir vídeo: Vercel sirve la web y este servidor, con
# ffmpeg y disco, abre las sesiones y sirve los segmentos HLS.
#
# Uso (como root, en un Ubuntu 24.04 limpio):
#   bash vps-transcode-setup.sh <dominio> [clave]
#   - <dominio>: el dominio que apunta a este VPS (p. ej. dflix-video.duckdns.org).
#     Caddy consigue el certificado HTTPS solo; sin HTTPS el navegador bloquea
#     el vídeo por contenido mixto porque la web de Vercel es HTTPS.
#   - [clave]: secreto compartido con Vercel (DFLIX_TRANSCODE_KEY). Si no se
#     pasa, se genera una y se muestra al final: hay que copiarla a Vercel.
set -euo pipefail

DOMAIN="${1:-}"
KEY="${2:-}"
if [ -z "$DOMAIN" ]; then
  echo "Uso: bash $0 <dominio> [clave]"
  exit 1
fi
if [ "$(id -u)" -ne 0 ]; then
  echo "Hay que correrlo como root (sudo)."
  exit 1
fi
if [ -z "$KEY" ]; then
  KEY="$(openssl rand -hex 32)"
  GENERATED=1
else
  GENERATED=0
fi

echo "== 1/6 Paquetes base =="
apt-get update -qq
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq curl ffmpeg git ufw openssl nodejs npm caddy > /dev/null

echo "== 2/6 Bun =="
if ! command -v bun > /dev/null 2>&1; then
  npm install -g bun > /dev/null
fi
BUN_BIN="$(command -v bun)"
bun --version

echo "== 3/6 Código de Dflix =="
if [ -d /opt/dflix/.git ]; then
  git -C /opt/dflix pull --ff-only
else
  git clone https://github.com/Zavyt/dflix.git /opt/dflix
fi
cd /opt/dflix
bun install

echo "== 4/6 Usuario y carpetas =="
id -u dfl ix > /dev/null 2>&1 || useradd --system --home /opt/dflix --shell /usr/sbin/nologin dfl ix
mkdir -p /var/lib/dflix-transcode
chown -R dfl ix:dflix /opt/dflix /var/lib/dflix-transcode
chmod 700 /var/lib/dflix-transcode

echo "== 5/6 Servicio systemd =="
cat > /etc/dflix-transcode.env <<EOF
PORT=3000
HOST=127.0.0.1
DFLIX_PREWARM=0
DFLIX_TRANSCODE_DIR=/var/lib/dflix-transcode
DFLIX_TRANSCODE_KEY=$KEY
EOF
chmod 600 /etc/dflix-transcode.env
cat > /etc/systemd/system/dflix-transcode.service <<EOF
[Unit]
Description=Dflix: backend de remux/transcode (VPS)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=dflix
Group=dflix
WorkingDirectory=/opt/dflix
EnvironmentFile=/etc/dflix-transcode.env
ExecStart=$BUN_BIN src/index.ts
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now dflix-transcode

echo "== 6/6 Caddy (HTTPS automático) + cortafuegos =="
cat > /etc/caddy/Caddyfile <<EOF
$DOMAIN {
  reverse_proxy 127.0.0.1:3000
}
EOF
systemctl enable --now caddy
ufw allow 22/tcp > /dev/null
ufw allow 80/tcp > /dev/null
ufw allow 443/tcp > /dev/null
ufw --force enable > /dev/null

sleep 3
echo
echo "== Listo =="
systemctl is-active --quiet dfl ix-transcode && echo "Servicio dflix-transcode: activo" || echo "Servicio dflix-transcode: REVISAR (journalctl -u dfl ix-transcode -f)"
systemctl is-active --quiet caddy && echo "Servicio caddy: activo" || echo "Servicio caddy: REVISAR (journalctl -u caddy -f)"
echo
echo "En Vercel (Settings -> Environment Variables) pon:"
echo "  DFLIX_TRANSCODE_BACKEND=https://$DOMAIN"
echo "  DFLIX_TRANSCODE_KEY=$KEY"
echo "Y haz redeploy. La clave solo vive en el VPS y en Vercel; no la pases por chat."
if [ "$GENERATED" -eq 1 ]; then
  echo "(La clave se generó en este servidor y quedó en /etc/dflix-transcode.env)"
fi
