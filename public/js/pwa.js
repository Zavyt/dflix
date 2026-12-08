/*
Autor: Antonio Mirabal · Creado: 2026-11-24 · Migrado a Bun + Elysia: 2026-11-25
   PWA — Dflix instalable como app
   ---------------------------------------------------------------------
   - manifest.webmanifest: nombre, iconos y modo «standalone» para que
     Dflix se abra a pantalla completa, sin barra del navegador.
   - Service worker (sw.js, en la raíz del proyecto): guarda el
     cascarón de la app para que funcione sin conexión y ya sabe
     recibir notificaciones push (para enviarlas hace falta un
     servidor; la bandeja local de notifications.js cubre el resto).
   - Botón flotante «Instalar Dflix»: aparece solo cuando el evento
     beforeinstallprompt está disponible y usa ese mismo aviso del
     navegador. Ajustes ya no incluye una sección de instalación PWA.
   El registro del service worker solo se intenta cuando la página es
   la ventana principal (no dentro de un marco incrustado) y en
   silencio: si sw.js no está junto a index.html, no pasa nada.
   ===================================================================== */
const PWA = (() => {
  let deferredPrompt = null;

  /** Dice si Dflix ya corre instalada como app (sin barra del navegador). */
  function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  }
  /** Registra el service worker (sw.js) si la página es la ventana principal y el navegador lo admite. */
  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    if (window.self !== window.top) return; // dentro de un marco: no registrar
    if (!/^https?:$/.test(location.protocol)) return;
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch(() => {
        // Respaldo: copia incluida en assets/ (su alcance es limitado,
        // pero en el proyecto descargado sw.js va en la raíz y sí
        // controla toda la app).
        navigator.serviceWorker.register('assets/sw.js').catch(() => {});
      });
    });
  }

  /** Muestra el botón flotante solo cuando el navegador ofrece instalar Dflix. */
  function renderInstall() {
    const fab = $('#installFab');
    if (fab) fab.classList.toggle('show', !!deferredPrompt && !isStandalone());
  }
  /** Lanza la instalación de Dflix como app desde el botón flotante. */
  async function install() {
    if (!deferredPrompt) { renderInstall(); return; }
    try {
      deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice && choice.outcome === 'accepted') toast('Instalando Dflix…');
    } catch (e) {}
    deferredPrompt = null;
    renderInstall();
  }

  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    deferredPrompt = e;
    renderInstall();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    renderInstall();
    toast('Dflix instalada como app 🎉');
    if (typeof Notify !== 'undefined') Notify.push('📲', 'Dflix instalada como app', 'Ahora puedes abrirla desde tu pantalla de inicio, a pantalla completa.');
  });
  document.addEventListener('click', e => {
    if (e.target.closest('#installFab')) install();
  });

  registerSW();
  renderInstall();
  return { renderInstall, isStandalone };
})();
