/* =====================================================================
   Autor: Antonio Mirabal · Creado: 2026-11-24 · Migrado a Bun + Elysia: 2026-11-25
   DFLIX — SERVICE WORKER (PWA)
   ---------------------------------------------------------------------
   Hace que Dflix se pueda instalar como app y funcione sin conexión:
   guarda en caché el «cascarón» de la página (HTML, CSS, JS, iconos y
   pósters ya visitados) y lo sirve aunque no haya red.

   Dónde va este archivo: junto a index.html, en la raíz del sitio. Un
   service worker solo puede controlar las páginas de su misma carpeta
   o inferiores, por eso no puede vivir dentro de assets/. El registro
   está en js/pwa.js y se hace en silencio si el archivo no está
   disponible.

   Notificaciones push: este archivo ya sabe RECIBIR push (evento
   'push') y abrir Dflix al tocar el aviso (evento
   'notificationclick'). Para ENVIAR push hace falta un servidor (o un
   servicio tipo OneSignal/Firebase) que guarde las suscripciones y
   mande los mensajes con las claves VAPID; una web 100% estática no
   puede enviarlos por sí sola. Mientras tanto, la bandeja de avisos
   de la app (js/notifications.js) guarda los avisos en local y ahí
   siguen cuando el usuario vuelve a abrir Dflix.
   ===================================================================== */
const CACHE = 'dflix-shell-v40';
/* Rutas del proyecto descargable (ZIP): index.html, ui/, js/ y
   assets/ cuelgan de la raíz, y este sw.js va junto a index.html. */
const CORE = [
  './',
  'index.html',
  'manifest.webmanifest',
  'ui/base.css',
  'ui/topbar.css',
  'ui/hero.css',
  'ui/logo.css',
  'ui/carousel.css',
  'ui/timeline.css',
  'ui/player.css',
  'ui/videojs.css',
  'ui/rating.css',
  'ui/cards.css',
  'ui/keep-watching.css',
  'ui/catalog.css',
  'ui/footer.css',
  'ui/menus.css',
  'ui/detail.css',
  'ui/navbar.css',
  'ui/responsive.css',
  'ui/profiles.css',
  'ui/tv.css',
  'ui/settings.css',
  'ui/notifications.css',
  'ui/pwa.css',
  'js/tmdb.js',
  'js/rating.js',
  'js/logo.js',
  'js/store.js',
  'js/app.js',
  'js/player.js',
  'js/profiles.js',
  'js/tv.js',
  'js/settings.js',
  'js/notifications.js',
  'js/pwa.js',
  'vendor/hls/hls.min.js',
  'vendor/videojs/video.min.js',
  'assets/avatars/avatar-zorro-512.png',
  'assets/avatars/avatar-panda-512.png',
  'assets/avatars/avatar-panda-rojo-512.png',
  'assets/avatars/avatar-oso-512.png',
  'assets/avatars/avatar-conejo-512.png',
  'assets/avatars/avatar-gato-512.png',
  'assets/avatars/avatar-rana-512.png',
  'assets/avatars/avatar-buho-512.png',
  'assets/icons/icon-192.png',
  'assets/icons/icon-512.png',
  'assets/icons/icon-maskable-512.png',
  'assets/icons/apple-touch-icon.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(CORE))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Las APIs y los videos van siempre a la red, sin pasar por la caché.
  // (En la versión con servidor, /api/* es la API de Dflix: si se
  // guardara en caché, el catálogo se quedaría viejo.)
  if (url.pathname.startsWith('/api/')) return;
  if (url.origin !== self.location.origin) return;
  const networkFirst = req.mode === 'navigate' ||
    req.destination === 'script' || req.destination === 'style' ||
    url.pathname.endsWith('.js') || url.pathname.endsWith('.css');
  if (networkFirst) {
    // HTML, JS y CSS: red primero para que los cambios de la app se vean
    // de inmediato; si no hay red, se usa la copia guardada.
    event.respondWith(
      fetch(req).then(res => {
        if (res && res.status === 200) {
          // Solo el cascarón de la home se guarda como index.html. Otras
          // navegaciones (ficha, /dashboard) no deben sobrescribir la
          // portada ni quedar cacheadas: el panel pide datos en vivo.
          const isShell = req.mode === 'navigate'
            && (url.pathname === '/' || url.pathname === '/index.html');
          const shouldCache = isShell || req.mode !== 'navigate';
          if (shouldCache && !url.pathname.startsWith('/dashboard')) {
            const copy = res.clone();
            const cacheKey = isShell ? 'index.html' : req;
            caches.open(CACHE).then(cache => cache.put(cacheKey, copy)).catch(() => {});
          }
        }
        return res;
      }).catch(() => caches.match(req).then(r => r ||
        (req.mode === 'navigate' ? caches.match('index.html') : null) ||
        caches.match('./')))
    );
    return;
  }
  // Imágenes y demás estáticos: caché primero, red detrás.
  event.respondWith(
    caches.match(req).then(hit => {
      const net = fetch(req).then(res => {
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE).then(cache => cache.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => hit);
      return hit || net;
    })
  );
});

/* Push: el servidor (cuando exista) manda un JSON {title, body, url}.
   El aviso se muestra aunque Dflix esté cerrado. */
self.addEventListener('push', event => {
  let data = { title: 'Dflix', body: 'Tienes un aviso nuevo.' };
  try { if (event.data) data = Object.assign(data, event.data.json()); } catch (e) {}
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: 'assets/icons/icon-192.png',
      badge: 'assets/icons/icon-192.png',
      data: { url: data.url || 'index.html' }
    })
  );
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || 'index.html';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      for (const client of list) {
        if ('focus' in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(target);
    })
  );
});
