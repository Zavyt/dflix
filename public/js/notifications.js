/* =====================================================================
   Autor: Antonio Mirabal · Creado: 2026-11-24 · Migrado a Bun + Elysia: 2026-11-25
   NOTIFICACIONES — bandeja de avisos del perfil activo
   ---------------------------------------------------------------------
   Los avisos viven en el Store (localStorage), dentro de la biblioteca
   del perfil activo: por eso SIGUEN AHÍ aunque el usuario cierre la
   página y vuelva días después, hasta que los lea o los borre. Es la
   mitad «dentro de la app» de las notificaciones; el push que llega
   con la app cerrada necesita un servidor que lo envíe (el service
   worker ya sabe recibirlo, ver sw.js y pwa.js).

   Qué genera avisos:
   - Al entrar por primera vez con un perfil: bienvenida y novedades.
   - Al terminar de ver un título en el reproductor (player.js).
   - Avisos del sistema del navegador (opcional): si el usuario da
     permiso, además de guardarse en la bandeja se muestra la
     notificación del sistema cuando la página está en segundo plano.
   ===================================================================== */
const Notify = (() => {
  const MAX = 30;

  /** Devuelve la bandeja de avisos del perfil activo (la crea vacía si aún no existe). */
  function list() { return Store.data.notifications || (Store.data.notifications = []); }
  /** Devuelve cuántos avisos hay sin leer en la bandeja. */
  function unread() { return list().filter(n => !n.read).length; }

  /** Devuelve una fecha como texto relativo en español («Hace 5 min», «Hace 2 días»). */
  function relTime(at) {
    const s = Math.max(0, (Date.now() - at) / 1000);
    if (s < 90) return 'Ahora mismo';
    const m = Math.floor(s / 60); if (m < 60) return 'Hace ' + m + ' min';
    const h = Math.floor(m / 60); if (h < 24) return 'Hace ' + h + (h === 1 ? ' hora' : ' horas');
    const d = Math.floor(h / 24); if (d < 7) return 'Hace ' + d + (d === 1 ? ' día' : ' días');
    try { return new Date(at).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }); }
    catch (e) { return ''; }
  }

  /* Notificación del sistema (solo si el usuario ya dio permiso y la
     página no está visible: si la está viendo, basta la bandeja). */
  /** Muestra la notificación del sistema del navegador (solo con permiso y si Dflix está en segundo plano). */
  function systemNotify(title, body) {
    try {
      if (!('Notification' in window) || Notification.permission !== 'granted') return;
      if (!document.hidden) return;
      new Notification(title, { body, icon: 'assets/icons/icon-192.png', tag: 'dflix-' + Date.now() });
    } catch (e) { /* el aviso queda en la bandeja de todos modos */ }
  }

  /** Guarda un aviso nuevo en la bandeja (máximo 30) y, si no es silencioso, también lo muestra como notificación del sistema. */
  function push(icon, title, body, silent) {
    const arr = list();
    arr.unshift({ id: 'n' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36), icon: icon || '🔔', title, body, at: Date.now(), read: false });
    while (arr.length > MAX) arr.pop();
    Store.save();
    render();
    if (!silent) systemNotify(title, body);
  }

  /* Avisos de bienvenida/novedades: se siembran una sola vez por
     perfil (Store.data.notifSeed) con horas distintas para que la
     bandeja se vea viva desde la primera entrada. */
  /** Siembra una sola vez por perfil los avisos de bienvenida y novedades, para que la bandeja no nazca vacía. */
  function seed() {
    const p = Store.activeProfile(); if (!p) return;
    if (!Store.data.notifSeed) Store.data.notifSeed = {};
    if (Store.data.notifSeed[p.id]) { render(); return; }
    Store.data.notifSeed[p.id] = true;
    const now = Date.now();
    const arr = list();
    arr.push(
      { id: 'seed1-' + p.id, icon: '🎬', title: 'Nuevo reproductor estilo Netflix', body: 'El reproductor ahora es Video.js con controles modernos en el estilo de Dflix: avance y retroceso de 10 s, velocidad, calidad adaptativa y modo PiP.', at: now - 2 * 3600e3, read: false },
      { id: 'seed2-' + p.id, icon: '📺', title: 'TV en vivo ya disponible', body: 'En la sección «TV en vivo» tienes canales gratuitos de señal pública que se ven directo en tu navegador, sin servidores de por medio.', at: now - 26 * 3600e3, read: false },
      { id: 'seed3-' + p.id, icon: '👋', title: '¡Bienvenido a Dflix, ' + p.name + '!', body: 'Esta es tu bandeja de avisos: aquí quedan guardadas las novedades y lo que termines de ver, aunque vuelvas días después. Todo se guarda solo en este navegador.', at: now - 50 * 3600e3, read: false }
    );
    arr.sort((a, b) => b.at - a.at);
    Store.save();
    render();
  }

  /** Pinta la bandeja de avisos y el contador de la campana (con el número de no leídos). */
  function render() {
    const badge = $('#notifBadge');
    const n = unread();
    if (badge) { badge.hidden = n === 0; badge.textContent = n > 9 ? '9+' : String(n); }
    const count = $('#notifCount');
    if (count) count.textContent = n ? n + (n === 1 ? ' sin leer' : ' sin leer') : '';
    const box = $('#notifList'); if (!box) return;
    const arr = list();
    if (!arr.length) {
      box.innerHTML = '<div class="notif-empty"><strong>Sin avisos por ahora</strong>Cuando haya novedades o termines de ver algo, aparecerá aquí y se quedará guardado hasta que lo leas.</div>';
      return;
    }
    box.innerHTML = arr.map(x =>
      '<div class="notif-item' + (x.read ? '' : ' unread') + '">' +
        '<span class="notif-ico" aria-hidden="true">' + esc(x.icon || '🔔') + '</span>' +
        '<span class="notif-txt"><strong>' + esc(x.title) + '</strong>' +
        (x.body ? '<p>' + esc(x.body) + '</p>' : '') +
        '<time>' + esc(relTime(x.at)) + '</time></span>' +
      '</div>').join('');
  }

  /** Marca todos los avisos como leídos. */
  function markAllRead() {
    let changed = false;
    list().forEach(x => { if (!x.read) { x.read = true; changed = true; } });
    if (changed) Store.save();
    render();
  }
  /** Vacía la bandeja de avisos del perfil activo. */
  function clearAll() {
    Store.data.notifications = [];
    Store.save();
    render();
    toast('Bandeja de avisos vaciada');
  }
  /** Abre el panel de la bandeja de avisos. */
  function openPanel() {
    const panel = $('#notifPanel'); if (!panel) return;
    render();
    panel.classList.add('open');
  }
  /** Cierra el panel de la bandeja y, al cerrarlo, marca los avisos como leídos. */
  function closePanel() {
    const panel = $('#notifPanel'); if (!panel) return;
    if (panel.classList.contains('open')) { panel.classList.remove('open'); markAllRead(); }
  }
  /** Abre o cierra el panel de la bandeja de avisos. */
  function togglePanel() {
    const panel = $('#notifPanel'); if (!panel) return;
    panel.classList.contains('open') ? closePanel() : openPanel();
  }

  /* Permiso de notificaciones del sistema (para la tarjeta de
     Configuración y el pie de la bandeja). */
  /** Devuelve el estado del permiso de notificaciones del sistema: 'granted', 'denied', 'default' o 'unsupported'. */
  function permState() {
    if (!('Notification' in window)) return 'unsupported';
    return Notification.permission; // 'granted' | 'denied' | 'default'
  }
  /** Pinta el estado del permiso de notificaciones del sistema en la configuración y en la bandeja. */
  function renderPerm() {
    const st = permState();
    const lbl = $('#notifPermState');
    if (lbl) lbl.textContent =
      st === 'granted' ? 'Notificaciones del sistema activadas: si un aviso llega con Dflix en segundo plano, también verás la notificación de tu dispositivo.' :
      st === 'denied' ? 'El navegador bloqueó las notificaciones del sistema. Los avisos seguirán guardándose en tu bandeja dentro de Dflix.' :
      st === 'unsupported' ? 'Este navegador no admite notificaciones del sistema. Los avisos se quedan en tu bandeja dentro de Dflix.' :
      'Actívalas para ver también la notificación del sistema cuando Dflix esté en segundo plano. La bandeja guarda los avisos de todos modos.';
    ['#notifPermBtn', '#notifPermBtn2'].forEach(sel => {
      const btn = $(sel);
      if (btn) btn.disabled = st === 'granted' || st === 'unsupported';
    });
  }
  /** Pide al navegador el permiso para mostrar notificaciones del sistema. */
  async function requestPerm() {
    if (!('Notification' in window)) { renderPerm(); return; }
    try { await Notification.requestPermission(); } catch (e) {}
    renderPerm();
    if (permState() === 'granted') toast('Notificaciones del sistema activadas');
  }

  document.addEventListener('click', e => {
    if (e.target.closest('#bellBtn')) { togglePanel(); return; }
    if (e.target.closest('#notifReadAll')) { markAllRead(); return; }
    if (e.target.closest('#notifClear')) { clearAll(); return; }
    if (e.target.closest('#notifPermBtn') || e.target.closest('#notifPermBtn2')) { requestPerm(); return; }
    const panel = $('#notifPanel');
    if (panel && panel.classList.contains('open') && !e.target.closest('#notifPanel')) closePanel();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closePanel(); });

  render();
  renderPerm();
  return { push, seed, render, renderPerm, markAllRead, clearAll, openPanel, closePanel };
})();
