/* =====================================================================
   Autor: Antonio Mirabal · Creado: 2026-11-24 · Migrado a Bun + Elysia: 2026-11-25
   TV EN VIVO — canales reales de XuperTV
   ---------------------------------------------------------------------
   La lista de canales sale del provider activo (XuperTV). Al tocar un
   canal se abre el mismo reproductor personalizado de Video.js que usa
   el resto de Dflix, con controles propios, pantalla completa y PiP.
   No hay canales de prueba ni señales inventadas.
   ===================================================================== */
const TV = (() => {
  let categories = [];
  let channels = [];
  let selectedCategory = '';
  let currentId = null;
  let seq = 0;
  let loadedCategories = false;

  /** Iniciales del canal para el icono cuando no hay logo. */
  function initials(name) {
    return String(name || 'TV').trim().split(/\s+/).slice(0, 3).map(w => w[0] || '').join('').toUpperCase() || 'TV';
  }
  /** Color estable por nombre, para que cada canal tenga su icono. */
  function colorFor(name) {
    const palette = ['#ff4d3d', '#ff9a4d', '#f5c518', '#e84393', '#54a0ff', '#2fbf71', '#f39c12', '#9b59b6'];
    let hash = 0;
    for (const ch of String(name || '')) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
    return palette[hash % palette.length];
  }
  /** Muestra el estado de carga o el error de la sección. */
  function setStatus(msg, isError) {
    const node = $('#tvStatus'); if (!node) return;
    node.textContent = msg || '';
    node.classList.toggle('err', !!isError);
    node.style.display = msg ? '' : 'none';
  }
  /** Carga las categorías reales del provider (una sola vez). */
  async function loadCategories() {
    if (loadedCategories) return;
    loadedCategories = true;
    try {
      const res = await fetch('/api/live/categories');
      const data = await res.json();
      categories = Array.isArray(data.results) ? data.results : [];
    } catch (e) {
      categories = [];
    }
  }
  /** Carga los canales de la categoría elegida. */
  async function loadChannels(categoryId) {
    const ticket = ++seq;
    setStatus('Cargando canales en vivo…');
    try {
      const qs = new URLSearchParams({ page: '1', pageSize: '90' });
      if (categoryId) qs.set('category', categoryId);
      const res = await fetch('/api/live/channels?' + qs.toString());
      const data = await res.json();
      if (ticket !== seq) return;
      if (!res.ok) throw new Error(data.error || 'No se pudieron cargar los canales.');
      channels = Array.isArray(data.results) ? data.results : [];
      if (!channels.length) {
        setStatus('No hay canales disponibles en esta categoría ahora mismo.', true);
      } else {
        setStatus('');
      }
    } catch (e) {
      if (ticket !== seq) return;
      channels = [];
      setStatus((e && e.message) || 'No se pudieron cargar los canales en vivo.', true);
    }
    renderGrid();
  }
  /** Pinta las categorías y la cuadrícula de canales actual. */
  function renderGrid() {
    const grid = $('#tvGrid');
    const cats = $('#tvCats');
    if (cats) {
      const chips = [{ id: '', name: 'Populares' }]
        .concat(categories)
        .map(c => '<button class="tv-cat-pill' + (c.id === selectedCategory ? ' active' : '') +
          '" data-tvcat="' + esc(c.id) + '">' + esc(c.name) + '</button>')
        .join('');
      cats.innerHTML = chips;
    }
    if (!grid) return;
    grid.innerHTML = channels.map(ch => {
      const logo = ch.logo
        ? '<img class="tv-logo" loading="lazy" src="' + esc(ch.logo) + '" alt="" />'
        : '<span class="tv-ico" style="background:' + esc(colorFor(ch.name)) + '">' + esc(initials(ch.name)) + '</span>';
      const sub = [ch.now, ch.uhd ? 'UHD' : ''].filter(Boolean).join(' · ') || 'Señal en vivo';
      return '<button class="tv-tile' + (ch.id === currentId ? ' active' : '') +
        '" data-live-id="' + esc(ch.id) + '" aria-label="Ver ' + esc(ch.name) + ' en vivo">' +
        logo +
        '<span class="tv-meta"><span class="tv-name">' + esc(ch.name) + '</span>' +
        '<span class="tv-cat">' + esc(sub) + '</span></span>' +
        '<span class="tv-live"><i></i>EN VIVO</span>' +
        '</button>';
    }).join('');
  }
  /** Abre un canal en el reproductor personalizado de Video.js. */
  function playChannel(channel) {
    if (!channel) return;
    currentId = channel.id;
    renderGrid();
    const item = {
      id: channel.id,
      provider: 'XuperTV',
      provider_id: channel.id,
      media_type: 'tv',
      title: channel.name,
      overview: channel.now || 'Canal en vivo de XuperTV',
      poster_path: channel.logo || null,
      backdrop_path: channel.logo || null,
      featured: false,
    };
    if (typeof openPlayer === 'function') openPlayer(item);
  }
  /** Entra en la sección: carga categorías y canales si hace falta. */
  async function renderSection() {
    await loadCategories();
    if (!channels.length) await loadChannels(selectedCategory);
    else renderGrid();
  }
  /** Detiene el estado visual al salir de la sección (el reproductor se cierra aparte). */
  function stop() {
    currentId = null;
    renderGrid();
  }
  document.addEventListener('click', e => {
    const chip = e.target.closest('[data-tvcat]');
    if (chip) {
      selectedCategory = chip.dataset.tvcat || '';
      channels = [];
      loadChannels(selectedCategory);
      return;
    }
    const tile = e.target.closest('[data-live-id]');
    if (tile) {
      const channel = channels.find(c => c.id === tile.dataset.liveId);
      if (channel) playChannel(channel);
    }
  });
  return { renderGrid: renderSection, stop };
})();
