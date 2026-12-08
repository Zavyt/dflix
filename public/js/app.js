/* =====================================================================
   DFLIX — app.js
   Autor: Antonio Mirabal · Creado: 2026-11-24 · Migrado a Bun + Elysia: 2026-11-25
   ===================================================================== */
/* Dflix — aplicación principal (interfaz, carrusel, vistas y eventos) */
/* ============================ APP ============================ */
/* Atajos de uso en toda la app: $ / $$ buscan en el DOM y esc escapa
   texto para pintarlo en HTML sin romperlo ni dejar inyectar código. */
const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const TYPE_LBL = { movie: 'Película', tv: 'Serie', anime: 'Anime' };

/* Estado en vivo de la app: el catálogo cargado, la vista actual, el
   héroe y su carrusel, el título del popup de detalle y el del
   reproductor, y la temporada elegida en el héroe y en el detalle. */
let CATALOG = [];
let CATALOG_CATEGORIES = [];
let catalogByKey = new Map();
let currentView = 'home';
let catState = { view: 'explore', genre: 'all', query: '', categoryUrl: '', categoryName: '' };
let listTab = 'watchlist';
let heroItems = [], heroIdx = 0, heroTimer = null;
let detailItem = null, playerItem = null, playerTimer = null, playing = false;
let trailerItem = null, trailerSeq = 0;
let heroTrailerSeq = 0, heroTrailerKey = '', detailTrailerSeq = 0, detailTrailerKey = '';
let heroSeasonSel = 0, detailSeasonSel = 0;

/* Caché de fichas ya hidratadas y peticiones en curso. Evita que abrir
   el mismo popup dos veces (o hacer doble clic) repita la descarga del
   detalle. Las fichas se guardan por provider + id, no por objeto. */
const detailClientCache = new Map();
const detailInflight = new Map();
const DETAIL_CLIENT_TTL = 10 * 60 * 1000;
let detailAbort = null, detailAbortKey = '';
let homeDirty = false;

/* Géneros del provider y caché de sus listas. Se piden una sola vez
   (no vienen en las tarjetas de la home) para que los filtros por
   género funcionen sin descargar fichas de más. */
let PROVIDER_GENRES = [];
let providerGenresLoading = null;
let providerGenresLoaded = false;
const genreClientCache = new Map();
const GENRE_CLIENT_TTL = 5 * 60 * 1000;
const collectionClientCache = new Map();
const COLLECTION_CLIENT_TTL = 5 * 60 * 1000;
const listClientCache = new Map();
const LIST_CLIENT_TTL = 5 * 60 * 1000;

/** Muestra un aviso corto (toast) en la parte inferior de la pantalla. */
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2400);
}
/** Dice si un título ya está en una lista (favoritos o «Mi lista»), por su clave media_type:id. */
function inList(arr, item) { return arr.includes(keyOf(item)); }
/** Añade o quita un título de una lista del perfil activo y guarda el cambio. */
function toggleList(arrName, item) {
  const arr = Store.data[arrName], k = keyOf(item), i = arr.indexOf(k);
  if (i >= 0) arr.splice(i, 1); else arr.unshift(k);
  Store.save(); return i < 0;
}
/** Devuelve la duración de un título como texto («2 h 26 min» en películas, «3 temp.» en series). */
function fmtRuntime(item) {
  if (item.runtime) return Math.floor(item.runtime / 60) + ' h ' + (item.runtime % 60) + ' min';
  if (item.seasons) return item.seasons + (item.seasons === 1 ? ' temporada' : ' temporadas');
  return '';
}
/* ---------- Línea de tiempo de temporadas ---------- */
/** Devuelve la lista de temporadas de una serie (número y nombre), ordenadas de la 1 a la última. */
function getSeasons(item) {
  if (!item) return [];
  if (item.provider_seasons && item.provider_seasons.length) {
    const seen = new Set();
    return item.provider_seasons
      .slice()
      .sort((a, b) => a.number - b.number)
      .filter(s => {
        if (seen.has(s.number)) return false;
        seen.add(s.number);
        return true;
      })
      .map(s => ({
        n: s.number,
        year: null,
        episodes: s.episode_count || (item.provider_episodes && item.provider_episodes[s.number] ? item.provider_episodes[s.number].length : 0),
        id: s.id,
      }));
  }
  if (!item.seasons) return [];
  const total = item.episodes || item.seasons * 8;
  const base = Math.floor(total / item.seasons), rem = total % item.seasons;
  return Array.from({ length: item.seasons }, (_, i) => ({ n: i + 1, year: item.year ? item.year + i : null, episodes: base + (i < rem ? 1 : 0) }));
}
/* Unidad de la serie: «Parte» en La casa de papel, «Temporada» en el resto */
/** Devuelve la palabra de la unidad de temporada del título: «Temporada», «Parte» (La casa de papel) o «Libro». */
function seasonUnit(item) {
  if (!item) return 'Temporada';
  if (item.season_unit) return item.season_unit;
  if (item.id === 71446 || /casa de papel/i.test(item.title || '')) return 'Parte';
  return 'Temporada';
}
/* Capítulos de una temporada: usa la lista real del título si esa
   temporada la trae (episodes_list) y, si no, numera los capítulos a
   partir del conteo de episodios que ya trae la ficha (getSeasons),
   sin inventar títulos de capítulos que no están en el catálogo. */
/** Devuelve los episodios de una temporada: primero los guardados en el propio catálogo y, si no hay, los que trae la ficha de TMDB (@param item título, @param season número de temporada). */
function getSeasonEpisodes(item, seasonIdx) {
  const seasons = getSeasons(item);
  if (!seasons.length || !seasons[seasonIdx]) return [];
  const season = seasons[seasonIdx];
  const unit = seasonUnit(item);
  if (item.provider_seasons && item.provider_seasons.length) {
    const real = item.provider_episodes && item.provider_episodes[season.n];
    if (real && real.length) return real;
    return Array.from({ length: season.episodes || 0 }, (_, i) => ({
      n: i + 1,
      title: 'Episodio ' + (i + 1),
      named: false,
      runtime: '',
      thumb: item.backdrop_path || item.poster_path || '',
      desc: unit + ' ' + season.n + ' · Episodio ' + (i + 1) + ' de «' + item.title + '»',
    }));
  }
  const listSeason = item.episodes_list && item.episodes_list.length ? Math.min(item.episode_season || season.n, seasons.length) : null;
  if (item.episodes_list && item.episodes_list.length && listSeason === season.n) {
    const named = item.episodes_list.map((ep, i) => ({
      n: i + 1,
      title: ep.title || ('Episodio ' + (i + 1)),
      named: !!ep.title,
      runtime: ep.runtime || '',
      thumb: ep.thumb || item.backdrop_path || item.poster_path || '',
      desc: unit + ' ' + season.n + ' · Episodio ' + (i + 1) + ' de «' + item.title + '»'
    }));
    // Si la lista con títulos es más corta que el conteo de la temporada,
    // se completa con los capítulos numerados restantes.
    for (let i = named.length; i < season.episodes; i++) {
      named.push({ n: i + 1, title: 'Episodio ' + (i + 1), named: false, runtime: '', thumb: item.backdrop_path || item.poster_path || '', desc: unit + ' ' + season.n + (season.year ? ' (' + season.year + ')' : '') + ' · Episodio ' + (i + 1) + ' de «' + item.title + '»' });
    }
    return named;
  }
  /* Sin datos reales por capítulo en el catálogo: se numera el capítulo
     y no se muestra duración, para no inventar datos que no existen. */
  return Array.from({ length: season.episodes }, (_, i) => ({
    n: i + 1,
    title: 'Episodio ' + (i + 1),
    named: false,
    runtime: '',
    thumb: item.backdrop_path || item.poster_path || '',
    desc: unit + ' ' + season.n + (season.year ? ' (' + season.year + ')' : '') + ' · Episodio ' + (i + 1) + ' de «' + item.title + '»'
  }));
}
/** Pinta la línea de tiempo de temporadas (puntos clicables) para el popup de detalle o el héroe. */
function timelineTrackHTML(item, selected, scope) {
  const seasons = getSeasons(item);
  if (!seasons.length) return '';
  const pct = seasons.length > 1 ? (selected / (seasons.length - 1)) * 100 : 100;
  return '<div class="st-track" style="--st-progress:' + pct + '%">' + seasons.map((s, i) =>
    '<button class="st-node' + (i < selected ? ' done' : '') + (i === selected ? ' active' : '') + '" data-season="' + i + '" data-scope="' + scope + '" aria-label="Ver temporada ' + (i + 1) + '"><span class="st-dot">' + (i + 1) + '</span><span class="st-label">Temp. ' + (i + 1) + '</span><span class="st-year">' + (s.year || '') + '</span></button>').join('') + '</div>';
}
/** Pinta la línea de tiempo de temporadas dentro del héroe del inicio. */
function renderHeroTimeline(item) {
  const box = $('#heroTimeline'); if (!box) return;
  const seasons = getSeasons(item);
  if (!seasons.length) { box.innerHTML = ''; box.style.display = 'none'; return; }
  box.style.display = '';
  if (heroSeasonSel >= seasons.length) heroSeasonSel = seasons.length - 1;
  const s = seasons[heroSeasonSel];
  box.innerHTML = '<div class="ht-title">Temporadas <span>' + seasons.length + ' en total</span></div>' + timelineTrackHTML(item, heroSeasonSel, 'hero') +
    '<p style="margin:9px 2px 2px;font-size:.76rem;color:#cfcfcf"><b style="color:#fff">Temporada ' + s.n + '</b>' + (s.year ? ' · ' + s.year : '') + ' · ' + s.episodes + ' episodios</p>';
}
/** Pinta la línea de tiempo y la lista de episodios de la temporada elegida en el popup de detalle. */
function renderDetailSeasons() {
  const box = $('#dSeasons'); if (!box || !detailItem) return;
  const seasons = getSeasons(detailItem);
  if (!seasons.length) { box.innerHTML = ''; return; }
  if (detailSeasonSel >= seasons.length) detailSeasonSel = seasons.length - 1;
  const s = seasons[detailSeasonSel];
  const unit = seasonUnit(detailItem);
  const eps = getSeasonEpisodes(detailItem, detailSeasonSel);
  const k = keyOf(detailItem);
  const playSvg = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z"/></svg>';
  const epsHTML = eps.length
    ? '<div class="st-episodes"><div class="st-episodes-head"><h4>Capítulos · <span>' + esc(unit) + ' ' + s.n + '</span></h4><span>' + eps.length + (eps.length === 1 ? ' capítulo' : ' capítulos') + (s.year ? ' · ' + s.year : '') + '</span></div>' +
      '<div class="ep-list" role="list" aria-label="Capítulos de la ' + esc(unit.toLowerCase()) + ' ' + s.n + '">' +
      eps.map(ep =>
        '<button class="ep-row" role="listitem" data-play="' + esc(k) + '"' +
          (ep.id ? ' data-ep-id="' + esc(ep.id) + '" data-ep-season="' + s.n + '" data-ep-n="' + ep.n + '"' : '') +
          ' aria-label="Reproducir ' + esc(unit) + ' ' + s.n + ', episodio ' + ep.n + ': ' + esc(ep.title) + '">' +
          '<span class="ep-num">' + ep.n + '</span>' +
          '<span class="ep-thumb">' + (ep.thumb ? '<img loading="lazy" decoding="async" src="' + esc(ep.thumb) + '" alt="" />' : '') + '<span class="ep-thumb-play">' + playSvg + '</span></span>' +
          '<span class="ep-info"><span class="ep-row-t">' + esc(ep.title) + '</span>' +
          (ep.runtime ? '<span class="ep-row-m">' + esc(ep.runtime) + '</span>' : '') +
          '<span class="ep-row-d">' + esc(ep.desc) + '</span></span>' +
          '<span class="ep-go" aria-hidden="true">' + playSvg + '</span>' +
        '</button>').join('') +
      '</div></div>'
    : '';
  box.innerHTML = '<div class="season-timeline"><h3>Línea de tiempo de temporadas</h3><p class="st-sub">Recorre cada temporada en orden: toca un punto de la línea para ver su año y, debajo, la lista de capítulos de esa temporada o parte.</p>' +
    timelineTrackHTML(detailItem, detailSeasonSel, 'detail') +
    '<div class="st-detail"><span>' + esc(unit) + ' ' + s.n + '</span> &nbsp;<b>' + (s.year ? 'Estreno ' + s.year : 'Sin año') + '</b> · ' + s.episodes + ' episodios' + (detailSeasonSel === seasons.length - 1 ? ' · <b>' + esc(unit) + ' más reciente</b>' : '') + '</div>' +
    epsHTML + '</div>';
}
/** Pinta la línea de datos de un título: «Nuevo», puntuación, año, duración y géneros. */
function metaHTML(item, withType) {
  let h = '<span class="score">★ ' + (item.vote_average ? item.vote_average.toFixed(1) : '—') + '</span>';
  if (item.year) h += '<span>' + item.year + '</span>';
  const r = fmtRuntime(item); if (r) h += '<span>' + r + '</span>';
  if (withType) h += '<span class="badge">' + TYPE_LBL[item.media_type] + '</span>';
  if (typeof Rating !== 'undefined') h += Rating.badgeHTML(item);
  if (item.genres && item.genres.length) h += '<span>' + esc(item.genres.join(' · ')) + '</span>';
  return h;
}

/* ---------- Cards & rows ---------- */
/** Cambia el tamaño de una URL de TMDB sin tocar las imágenes del provider. */
function tmdbSized(url, size) {
  if (!url || !String(url).includes('image.tmdb.org/t/p/')) return url || '';
  return String(url).replace(/\/t\/p\/[^/]+\//, '/t/p/' + size + '/');
}

/** Cadena de imágenes de respaldo: TMDB primero y, si falta, las de XuperTV. */
function imageCandidates(item, wide) {
  const poster = item.poster_path || '';
  const backdrop = item.backdrop_path || '';
  const providerPoster = item.provider_poster_path || '';
  const providerBackdrop = item.provider_backdrop_path || '';
  const list = wide
    ? [backdrop, poster, providerBackdrop, providerPoster]
    : [poster, backdrop, providerPoster, providerBackdrop];
  return Array.from(new Set(list.filter(Boolean)));
}

/** Coloca una imagen con cadena de respaldos y carga prioritaria opcional. */
function setImageWithFallback(el, urls, alt, opts) {
  if (!el) return;
  const o = opts || {};
  el.removeAttribute('srcset');
  el.removeAttribute('sizes');
  el.classList.remove('show');
  const list = Array.from(new Set((urls || []).filter(Boolean)));
  if (!list.length) {
    el.removeAttribute('src');
    el.alt = '';
    el.onerror = null;
    return;
  }
  el.alt = alt || '';
  el.loading = o.eager ? 'eager' : 'lazy';
  el.decoding = 'async';
  if (o.high) el.fetchPriority = 'high';
  let index = 0;
  const apply = () => {
    if (index >= list.length) {
      el.removeAttribute('src');
      el.classList.remove('show');
      return;
    }
    const next = list[index++];
    el.onload = () => el.classList.add('show');
    el.src = next;
  };
  el.onerror = () => apply();
  apply();
}

/** Pinta la tarjeta de un título (póster, título, puntuación y año) para las filas del inicio. */
function cardHTML(item, opts) {
  const o = opts || {};
  const prog = Store.data.progress[keyOf(item)];
  // En filas anchas se prefiere el fondo (backdrop) y, si no hay póster,
  // se usa igualmente para que ninguna tarjeta quede vacía. Las tarjetas
  // sin imagen muestran un degradado con el título.
  const size = o.wide ? 'w500' : 'w342';
  const images = imageCandidates(item, !!o.wide).map(url => tmdbSized(url, size));
  const img = images[0] || '';
  const fallback = images.slice(1).join('|');
  return '<button class="card' + (o.wide ? ' wide' : '') + '" data-open="' + esc(keyOf(item)) + '" aria-label="Ver detalle de ' + esc(item.title) + '" title="' + esc(item.title) + '">' +
    '<span class="poster' + (img ? '' : ' poster--empty') + '">' +
      (img ? '<img loading="lazy" decoding="async" fetchpriority="low" width="' + (o.wide ? 500 : 342) + '" height="' + (o.wide ? 281 : 513) + '" src="' + esc(img) + '"' + (fallback ? ' data-fallback="' + esc(fallback) + '"' : '') + ' alt="Póster de ' + esc(item.title) + '" />' : '') +
      (o.rank ? '<span class="rank">#' + o.rank + '</span>' : '') +
      '<span class="type">' + TYPE_LBL[item.media_type] + '</span>' +
      (prog != null && prog > 0 && prog < 98 ? '<span class="prog"><i style="width:' + prog + '%"></i></span>' : '') +
    '</span>' +
    '<h3 title="' + esc(item.title) + '">' + esc(item.title) + '</h3>' +
    (o.metaLine
      ? '<p class="sub"><span>' + (item.year || '') + '</span>' + (fmtRuntime(item) ? '<span>· ' + fmtRuntime(item) + '</span>' : '') + '<span class="score">· ★ ' + (item.vote_average ? item.vote_average.toFixed(1) : '—') + '</span></p>'
      : '<p class="sub"><span class="score">★ ' + (item.vote_average ? item.vote_average.toFixed(1) : '—') + '</span><span>' + (item.year || '') + '</span>' +
        (Store.data.ratings[keyOf(item)] ? '<span title="Tu calificación">· Tú: ' + Store.data.ratings[keyOf(item)] + '★</span>' : '') + '</p>') +
  '</button>';
}
/** Pinta una fila completa del inicio: su título y sus tarjetas en horizontal. */
function rowHTML(id, title, sub, items, opts) {
  if (!items.length) return '';
  const o = opts || {};
  let moreBtn = '';
  if (o.more) {
    moreBtn = '<button class="see-all" data-nav="' + esc(o.more) + '">Ver todo ›</button>';
  } else if (o.moreUrl || o.categoryName) {
    moreBtn = '<button class="see-all" data-category-url="' + esc(o.moreUrl || '') +
      '" data-category-name="' + esc(o.categoryName || title) + '">Ver más ›</button>';
  }
  return '<section class="row-block"><div class="row-head"><h2>' + esc(title) + '</h2>' + (sub ? '<span class="sub">' + esc(sub) + '</span>' : '') +
    moreBtn +
    '<span class="row-nav"><button data-scroll="-1" data-row="' + id + '" aria-label="Desplazar a la izquierda">‹</button><button data-scroll="1" data-row="' + id + '" aria-label="Desplazar a la derecha">›</button></span></div>' +
    '<div class="scroller" id="row-' + id + '">' + items.map((it, i) => cardHTML(it, Object.assign({}, o, { rank: o.ranked ? i + 1 : null }))).join('') + '</div></section>';
}
/** Comparador: ordena dos títulos de más a menos popular. */
function byPop(a, b) { return (b.popularity || 0) - (a.popularity || 0); }
/** Comparador: ordena dos títulos de mejor a peor puntuación. */
function byRate(a, b) { return (b.vote_average || 0) - (a.vote_average || 0); }

/** Pinta el inicio solo con las secciones reales del provider. */
function renderHome() {
  const hero = $('#hero');
  if (hero) hero.style.display = heroItems.length ? '' : 'none';
  const cont = Store.data.history
    .map(h => catalogByKey.get(h.key))
    .filter(Boolean)
    .filter(it => { const p = Store.data.progress[keyOf(it)]; return p == null || p < 98; });
  $('#continueWrap').innerHTML = cont.length ? rowHTML('continue', 'Seguir viendo', 'Retoma donde ibas', cont, { wide: true, metaLine: true }) : '';

  const mine = Store.data.watchlist.map(k => catalogByKey.get(k)).filter(Boolean);
  let providerRows = CATALOG_CATEGORIES
    .filter(c => c && c.name && Array.isArray(c.items) && c.items.length)
    .map((c, i) => rowHTML('provider-' + i, c.name, '', c.items, {
      wide: false,
      metaLine: true,
      moreUrl: c.more_url,
      categoryName: c.name,
    }));

  // Si el provider no separó el home en secciones, se muestra su catálogo
  // completo en una sola fila. Nunca se inventan filas ni se usa la demo.
  if (!providerRows.length && CATALOG.length) {
    providerRows = [rowHTML('provider-all', 'Catálogo', '', CATALOG, { wide: false, metaLine: true })];
  }

  const mineRow = mine.length ? rowHTML('mine', 'Mi lista', '', mine, { wide: false, metaLine: true, more: 'list' }) : '';
  $('#rows').innerHTML = providerRows.join('') + mineRow;
  if (!providerRows.length && !mineRow) {
    $('#rows').innerHTML = '<div class="empty"><strong>Sin catálogo</strong>' +
      '<span>No se pudo cargar el catálogo del servidor.</span>' +
      '<button class="btn btn-outline" data-retry-catalog style="margin-top:12px">Reintentar</button></div>';
  }
  renderEpisodes();
  renderSpot();
  const hasCatalog = CATALOG.length > 0;
  const vpBand = document.querySelector('.vp-band');
  if (vpBand) vpBand.style.display = hasCatalog ? '' : 'none';
}

/* ---------- Tráiler de fondo ---------- */
/** Convierte la pista de YouTube en una URL de fondo sin controles, muda y en bucle. */
function youtubeBackgroundUrl(trailer) {
  if (!trailer || trailer.kind !== 'youtube') return '';
  const id = String(trailer.youtube_id || '').trim();
  if (!/^[A-Za-z0-9_-]{6,}$/.test(id)) return '';
  return 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(id) +
    '?autoplay=1&mute=1&controls=0&loop=1&playlist=' + encodeURIComponent(id) +
    '&playsinline=1&modestbranding=1&rel=0&iv_load_policy=3&disablekb=1&fs=0' +
    '&autohide=1&showinfo=0&cc_load_policy=0&start=1';
}
/** Crea el iframe de fondo y lo marca como listo cuando carga. */
function mountTrailerFrame(box, trailer, label) {
  if (!box) return;
  const url = youtubeBackgroundUrl(trailer);
  box.classList.remove('ready');
  box.innerHTML = '';
  if (!url) return;
  const frame = document.createElement('iframe');
  frame.src = url;
  frame.title = 'Tráiler de ' + (label || 'fondo');
  frame.loading = 'eager';
  frame.allow = 'autoplay; encrypted-media; picture-in-picture';
  frame.referrerPolicy = 'strict-origin-when-cross-origin';
  frame.setAttribute('tabindex', '-1');
  frame.setAttribute('aria-hidden', 'true');
  frame.addEventListener('load', () => box.classList.add('ready'));
  box.appendChild(frame);
}
/** Cancela cualquier tráiler de fondo del héroe. */
function clearHeroTrailer() {
  heroTrailerSeq++;
  heroTrailerKey = '';
  const box = $('#heroTrailer');
  if (box) { box.classList.remove('ready'); box.innerHTML = ''; }
}
/** Busca y monta el tráiler del destacado actual; si no hay, queda la imagen. */
async function loadHeroTrailer(item) {
  const box = $('#heroTrailer');
  if (!box || !item) { clearHeroTrailer(); return; }
  const key = keyOf(item);
  if (heroTrailerKey === key) return;
  heroTrailerKey = key;
  const seq = ++heroTrailerSeq;
  box.classList.remove('ready');
  box.innerHTML = '';
  let trailer = null;
  try { trailer = await DflixTMDB.getTrailer(item); } catch (e) { trailer = null; }
  if (seq !== heroTrailerSeq) return;
  if (!heroItems[heroIdx] || keyOf(heroItems[heroIdx]) !== keyOf(item)) return;
  mountTrailerFrame(box, trailer, item.title);
}
/** Cancela el tráiler de fondo del detalle. */
function clearDetailTrailer() {
  detailTrailerSeq++;
  detailTrailerKey = '';
  const box = $('#dTrailerBg');
  if (box) { box.classList.remove('ready'); box.innerHTML = ''; }
}
/** Busca y monta el tráiler del detalle; si no hay, queda el banner. */
async function loadDetailTrailer(item) {
  const box = $('#dTrailerBg');
  if (!box || !item) return;
  const key = keyOf(item);
  if (detailTrailerKey === key) return;
  detailTrailerKey = key;
  const seq = ++detailTrailerSeq;
  box.classList.remove('ready');
  box.innerHTML = '';
  let trailer = null;
  try { trailer = await DflixTMDB.getTrailer(item); } catch (e) { trailer = null; }
  if (seq !== detailTrailerSeq || !detailItem || keyOf(detailItem) !== key) return;
  mountTrailerFrame(box, trailer, item.title);
}

/* ---------- Hero ---------- */
/** Pone un título como destacado del héroe: fondo, logo sin fondo, datos, tráiler y sus episodios. */
function setHero(i) {
  if (!heroItems.length) return;
  heroIdx = (i + heroItems.length) % heroItems.length;
  const item = heroItems[heroIdx];
  const bg = $('#heroBg');
  // El héroe usa w1280 (no el original) y recurre al póster o a la
  // imagen del provider si TMDB no tiene banner.
  const heroImages = imageCandidates(item, true).map(url => tmdbSized(url, 'w1280'));
  setImageWithFallback(bg, heroImages, 'Imagen destacada de ' + item.title, { eager: true, high: true });
  $('#heroKicker').textContent = item.media_type === 'movie' ? 'Películas' : (item.media_type === 'anime' ? 'Anime' : 'Series');
  TitleLogo.apply($('#heroTitle'), item);
  $('#heroMeta').innerHTML = metaHTML(item, true);
  $('#heroOverview').textContent = item.overview || '';
  const k = keyOf(item);
  $('#heroActions').innerHTML =
    '<button class="btn btn-play" data-play="' + esc(k) + '"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z"/></svg>Reproducir</button>' +
    '<button class="btn btn-ghost" data-open="' + esc(k) + '"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>Más información</button>' +
    '<button class="btn-icon' + (inList(Store.data.watchlist, item) ? ' on' : '') + '" data-watch="' + esc(k) + '" aria-label="Agregar a ver después" title="Ver después">' + (inList(Store.data.watchlist, item) ? '✓' : '＋') + '</button>' +
    '<button class="btn-icon' + (inList(Store.data.favorites, item) ? ' on' : '') + '" data-fav="' + esc(k) + '" aria-label="Marcar como favorito" title="Favorito">' + (inList(Store.data.favorites, item) ? '♥' : '♡') + '</button>';
  loadHeroTrailer(item);
  $('#heroDots').innerHTML = heroItems.map((_, j) => '<button data-hero="' + j + '" class="' + (j === heroIdx ? 'active' : '') + '" aria-label="Destacado ' + (j + 1) + '"></button>').join('');
  const hpEl = $('#heroPlay'); if (hpEl) hpEl.setAttribute('data-play', k);
  const hdEl = $('#heroTabDetail'); if (hdEl) hdEl.setAttribute('data-open', k);
  const esEl = $('#epSeason'); if (esEl) esEl.textContent = item.episodes_list ? 'Temporada ' + String(item.episode_season || 4).padStart(2, '0') : (item.seasons ? 'Temporada ' + String(item.seasons).padStart(2, '0') : 'Selección Dflix');
  const _seasons = getSeasons(item); heroSeasonSel = _seasons.length ? _seasons.length - 1 : 0;
  renderEpisodesFor(item);
  renderHeroTimeline(item);
}
/** Arranca el avance automático del carrusel del héroe: cambia de destacado cada 7 segundos. */
function startHeroTimer() {
  stopHeroTimer();
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  heroTimer = setInterval(() => { if (!document.querySelector('.overlay.open')) setHero(heroIdx + 1); }, 7000);
}
/** Para el avance automático del carrusel del héroe. */
function stopHeroTimer() { if (heroTimer) clearInterval(heroTimer); heroTimer = null; }

/* ---------- DFlix Original / reproductor / episodios ---------- */
let origState = { type: 'all', genre: 'all', query: '' };
/** Pinta la tarjeta grande de la franja «DFlix Original». */
function origCardHTML(item, big) {
  return '<button class="orig-card' + (big ? ' big' : '') + '" data-open="' + esc(keyOf(item)) + '" aria-label="Ver detalle de ' + esc(item.title) + '">' +
    '<span class="op">' + (item.poster_path ? '<img loading="lazy" decoding="async" src="' + esc(item.poster_path) + '" alt="Póster de ' + esc(item.title) + '" />' : '') +
    (big ? '<span class="top10">TOP<br />10</span>' : '') +
    '<span class="op-t">' + esc(item.title) + '</span></span></button>';
}
/** Pinta la franja «DFlix Original» con los títulos del catálogo. */
function renderOriginal() {
  const pills = $('#origPills'); if (!pills) return;
  pills.innerHTML = ['all'].concat(allGenres()).map(g =>
    '<button data-origgenre="' + esc(g) + '" class="' + (origState.genre === g ? 'active' : '') + '">' + (g === 'all' ? 'Todos' : esc(g)) + '</button>').join('');
  let items = CATALOG.slice();
  if (origState.type === 'trending') items.sort(byPop);
  else if (origState.type !== 'all') items = items.filter(x => x.media_type === origState.type);
  if (origState.genre !== 'all') items = items.filter(x => (x.genres || []).includes(origState.genre));
  if (origState.query) {
    const q = origState.query.toLowerCase();
    items = items.filter(x => x.title.toLowerCase().includes(q) || (x.original_title || '').toLowerCase().includes(q));
  }
  items = items.slice(0, 8);
  $('#origCards').innerHTML = items.length ? items.map((it, i) => origCardHTML(it, i >= items.length - 2)).join('') : '<p class="orig-empty">Sin títulos para este filtro.</p>';
  $$('#origTabs [data-origtype]').forEach(b => b.classList.toggle('active', b.dataset.origtype === origState.type));
}
/** Pinta los episodios del héroe. */
function renderEpisodes() { renderEpisodesFor(heroItems[heroIdx]); }
/** Formatea una duración como texto de reloj («2:26:00»). */
function fmtClock(item) {
  if (item && item.runtime) { const h = Math.floor(item.runtime / 60), m = item.runtime % 60; return h + ':' + String(m).padStart(2, '0') + ':00'; }
  return '1:45:00';
}
/** Pinta el bloque de reproductor del inicio. */
function renderSpot() {
  const card = $('#vpCard'); if (!card) return;
  const item = CATALOG.find(x => x.backdrop_path) || CATALOG[0];
  if (!item) { card.innerHTML = ''; return; }
  const p = Store.data.progress[keyOf(item)] || 0;
  card.innerHTML = '<img class="bg" loading="lazy" decoding="async" src="' + esc(item.backdrop_path || item.poster_path || '') + '" alt="Reproductor: ' + esc(item.title) + '" /><div class="vp-shade"></div>' +
    '<button class="vp-play" data-play="' + esc(keyOf(item)) + '" aria-label="Reproducir ' + esc(item.title) + '"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z"/></svg></button>' +
    '<div class="vp-prog"><span class="t">' + fmtClock(item) + '</span><span class="track"><i style="width:' + Math.max(p, 4) + '%"></i></span><span class="t">' + Math.round(p) + '%</span></div>';
  const fl = CATALOG.find(x => keyOf(x) !== keyOf(item) && (x.backdrop_path || x.poster_path)) || CATALOG.find(x => keyOf(x) !== keyOf(item));
  const floatEl = $('#vpFloat');
  if (fl && floatEl) {
    floatEl.innerHTML = '<button class="vp-float" data-open="' + esc(keyOf(fl)) + '"><img loading="lazy" decoding="async" src="' + esc(fl.backdrop_path || fl.poster_path || '') + '" alt="" /><span class="vf-b"><span class="vf-t">' + esc(fl.title) + '</span><span class="vf-m">' + (fl.year || '') + (fmtRuntime(fl) ? ' · ' + fmtRuntime(fl) : '') + '</span></span></button>';
  }
}

/* ---------- Episodios del héroe ---------- */
/** Carga y pinta los episodios reales de una temporada en el héroe. */
function renderEpisodesFor(item) {
  const list = $('#epList'); if (!list) return;
  const hasEpisodes = !!(item && item.episodes_list && item.episodes_list.length);
  const tab = document.querySelector('[data-herotab="episodes"]');
  const panel = $('#epPanel');
  if (tab) tab.hidden = !hasEpisodes;
  if (!hasEpisodes) {
    list.innerHTML = '';
    if (panel) panel.style.display = 'none';
    return;
  }
  if (panel) panel.style.display = '';
  list.innerHTML = item.episodes_list.map(ep =>
    '<button class="ep-card" data-open="' + esc(keyOf(item)) + '"><img loading="lazy" decoding="async" src="' + esc(ep.thumb || item.backdrop_path || item.poster_path) + '" alt="" /><span><span class="ep-t">' + esc(ep.title) + '</span><span class="ep-m">' + esc(ep.runtime || '') + '</span></span></button>').join('');
}
document.addEventListener('click', e => {
  const sn = e.target.closest('[data-season]');
  if (sn) {
    const idx = parseInt(sn.dataset.season, 10);
    if (sn.dataset.scope === 'hero') { heroSeasonSel = idx; renderHeroTimeline(heroItems[heroIdx]); }
    else {
      detailSeasonSel = idx;
      const _seasons = getSeasons(detailItem);
      const _season = _seasons[idx];
      if (detailItem && detailItem.provider && _season) ensureProviderSeason(detailItem, _season.n);
      renderDetailSeasons();
    }
    return;
  }
  const ot = e.target.closest('[data-origtype]');
  if (ot) { origState.type = ot.dataset.origtype; renderOriginal(); return; }
  const og = e.target.closest('[data-origgenre]');
  if (og) { origState.genre = og.dataset.origgenre; renderOriginal(); return; }
  const ht = e.target.closest('[data-herotab]');
  if (ht) {
    $$('[data-herotab]').forEach(b => b.classList.toggle('active', b === ht));
    if (ht.dataset.herotab === 'episodes') {
      const panel = $('#epPanel');
      if (panel && window.innerWidth <= 1080) { panel.style.display = panel.style.display === 'block' ? '' : 'block'; }
    }
    return;
  }
});
document.addEventListener('input', e => {
  if (e.target && e.target.id === 'origSearch') { origState.query = e.target.value.trim(); renderOriginal(); }
});

/* ---------- Views ---------- */
const VIEW_META = {
  movies: { title: 'Películas', desc: 'Películas disponibles en el catálogo.', type: 'movie' },
  series: { title: 'Series', desc: 'Series disponibles en el catálogo.', type: 'tv' },
  anime: { title: 'Anime', desc: 'Series y películas de anime.', type: 'anime' },
  explore: { title: 'Explorar', desc: 'Todo el catálogo junto: filtra por género, tipo y año, u ordena como quieras.', type: 'all' }
};
/** Muestra una vista (inicio, catálogo, mi lista, tv o configuración) y oculta las demás. */
function showView(view) {
  currentView = view;
  if (view !== 'home') clearHeroTrailer();
  else if (heroItems[heroIdx]) loadHeroTrailer(heroItems[heroIdx]);
  $$('[data-nav]').forEach(b => b.classList.toggle('active', b.dataset.nav === view));
  $('#view-home').hidden = view !== 'home';
  $('#view-list').hidden = view !== 'list';
  $('#view-tv').hidden = view !== 'tv';
  $('#view-settings').hidden = view !== 'settings';
  $('#view-catalog').hidden = !VIEW_META[view] && view !== 'search';
  if (view === 'home') { renderHome(); startHeroTimer(); }
  else stopHeroTimer();
  if (view === 'tv') { if (typeof TV !== 'undefined') TV.renderGrid(); }
  else if (typeof TV !== 'undefined') TV.stop();
  if (view === 'settings' && typeof Settings !== 'undefined') Settings.render();
  if (VIEW_META[view]) {
    catState.view = view;
    catState.genre = 'all';
    catState.query = '';
    catState.categoryUrl = '';
    catState.categoryName = '';
    $('#searchInput').value = '';
    renderCatalog();
  }
  if (view === 'search') renderCatalog();
  if (view === 'list') renderList();
  window.scrollTo({ top: 0 });
}
/** Clave donde se guarda el provider elegido en Ajustes. */
const PROVIDER_STORAGE_KEY = 'dflix.provider';

/** Provider guardado por el usuario, si eligió uno. */
function savedProviderName() {
  try { return (localStorage.getItem(PROVIDER_STORAGE_KEY) || '').trim(); } catch (e) { return ''; }
}

/** Provider activo para el catálogo, la búsqueda, los géneros y las listas. */
function currentProviderName() {
  return savedProviderName() ||
    (window.__DFLIX_SSR__ && window.__DFLIX_SSR__.provider) ||
    (DflixTMDB.getConfig && DflixTMDB.getConfig().provider) ||
    'XuperTV';
}

/**
 * Si el navegador guardó un provider que ya no está activo en el
 * servidor (por ejemplo SoloLatino antes de dejar solo XuperTV), lo
 * sustituye por el primero disponible. Así no se hacen peticiones con
 * un nombre viejo ni el selector muestra una selección fantasma.
 */
async function normalizeProviderSelection() {
  const saved = savedProviderName();
  if (!saved) return;
  try {
    const res = await fetch('/api/providers', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    const names = (Array.isArray(data.results) ? data.results : [])
      .map(p => p && p.name)
      .filter(Boolean);
    if (names.length && !names.includes(saved)) {
      try { localStorage.setItem(PROVIDER_STORAGE_KEY, names[0]); } catch (e) { /* sin almacenamiento */ }
    }
  } catch (e) { /* el servidor decidirá el provider por defecto */ }
}

/** Cambia el provider activo, limpia las cachés del cliente y recarga el catálogo. */
async function switchProvider(name) {
  const clean = String(name || '').trim();
  if (!clean) return;
  const changed = clean !== currentProviderName();
  try { localStorage.setItem(PROVIDER_STORAGE_KEY, clean); } catch (e) { /* sin almacenamiento */ }

  detailClientCache.clear();
  detailInflight.clear();
  genreClientCache.clear();
  collectionClientCache.clear();
  listClientCache.clear();
  PROVIDER_GENRES = [];
  providerGenresLoaded = false;
  providerGenresLoading = null;
  DflixTMDB.configure({ source: 'provider', language: 'es-MX', provider: clean });

  await reloadCatalog(true);
  if (currentView === 'settings' && typeof Settings !== 'undefined') Settings.render();
  if (changed) toast('Proveedor de contenido cambiado a «' + clean + '»');
}

/** Pide una sola vez la lista de géneros del provider. */
async function ensureProviderGenres() {
  if (DflixTMDB.getConfig().source !== 'provider') return [];
  if (providerGenresLoaded) return PROVIDER_GENRES;
  if (providerGenresLoading) return providerGenresLoading;
  providerGenresLoading = (async () => {
    try {
      const res = await fetch('/api/provider/genres?provider=' + encodeURIComponent(currentProviderName()));
      if (!res.ok) return [];
      const data = await res.json();
      PROVIDER_GENRES = Array.isArray(data.genres) ? data.genres : [];
      return PROVIDER_GENRES;
    } catch (e) {
      return [];
    } finally {
      providerGenresLoaded = true;
      providerGenresLoading = null;
    }
  })();
  return providerGenresLoading;
}

/** Clave canónica de un género (sin acentos ni mayúsculas). */
function genreKey(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/** Traduce el nombre visible de un género al slug que usa el provider. */
function genreSlugFor(name) {
  const wanted = genreKey(name);
  const found = PROVIDER_GENRES.find(g => genreKey(g.name) === wanted);
  if (found) return found.id;
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Descarga (y cachea) los títulos de un género del provider. */
async function providerGenreItems(slug) {
  if (!slug) return null;
  const cached = genreClientCache.get(slug);
  if (cached && Date.now() - cached.at < GENRE_CLIENT_TTL) return cached.items;
  try {
    const res = await fetch('/api/provider/genre?provider=' + encodeURIComponent(currentProviderName()) +
      '&genre=' + encodeURIComponent(slug) + '&page=1');
    if (!res.ok) return null;
    const data = await res.json();
    const items = Array.isArray(data.results) ? data.results : [];
    items.forEach(it => catalogByKey.set(keyOf(it), it));
    genreClientCache.set(slug, { items, at: Date.now() });
    return items;
  } catch (e) {
    return null;
  }
}

/** Descarga (y cachea) una sección completa del provider desde su «Ver más». */
async function providerCollectionItems(url) {
  if (!url) return null;
  const cached = collectionClientCache.get(url);
  if (cached && Date.now() - cached.at < COLLECTION_CLIENT_TTL) return cached.items;
  try {
    const res = await fetch('/api/provider/collection?provider=' + encodeURIComponent(currentProviderName()) +
      '&url=' + encodeURIComponent(url) + '&page=1');
    if (!res.ok) return null;
    const data = await res.json();
    const items = Array.isArray(data.results) ? data.results : [];
    items.forEach(it => catalogByKey.set(keyOf(it), it));
    collectionClientCache.set(url, { items, at: Date.now() });
    return items;
  } catch (e) {
    return null;
  }
}

/** Deduce qué lista del provider corresponde al nombre de una sección. */
function categoryKindFor(name) {
  const text = String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (/anime|animaci/.test(text)) return 'anime';
  if (/serie/.test(text)) return 'tv';
  if (/pelicula|cine|estreno/.test(text)) return 'movie';
  return 'mixed';
}

/** Descarga (y cachea) la lista completa de películas, series o animes del provider. */
async function providerListItems(kind) {
  const cached = listClientCache.get(kind);
  if (cached && Date.now() - cached.at < LIST_CLIENT_TTL) return cached.items;
  try {
    const res = await fetch('/api/provider/list?provider=' + encodeURIComponent(currentProviderName()) +
      '&kind=' + encodeURIComponent(kind) + '&page=1');
    if (!res.ok) return null;
    const data = await res.json();
    const items = Array.isArray(data.results) ? data.results : [];
    items.forEach(it => catalogByKey.set(keyOf(it), it));
    listClientCache.set(kind, { items, at: Date.now() });
    return items;
  } catch (e) {
    return null;
  }
}

/** Devuelve todos los géneros disponibles (provider + catálogo), sin duplicados. */
function allGenres() {
  const map = new Map();
  PROVIDER_GENRES.forEach(g => { if (g.name) map.set(genreKey(g.name), g.name); });
  CATALOG.forEach(x => (x.genres || []).forEach(g => {
    const key = genreKey(g);
    if (key && !map.has(key)) map.set(key, g);
  }));
  return Array.from(map.values()).sort((a, b) => a.localeCompare(b, 'es'));
}
/** Rellena el selector de años conservando el valor actual si sigue existiendo. */
function updateYearOptions(items) {
  const ySel = $('#fYear');
  if (!ySel) return;
  const years = Array.from(new Set((items || []).map(x => x.year).filter(Boolean))).sort((a, b) => b - a);
  const curY = ySel.value || 'all';
  ySel.innerHTML = '<option value="all">Todos</option>' + years.map(y => '<option value="' + y + '">' + y + '</option>').join('');
  ySel.value = years.map(String).includes(curY) ? curY : 'all';
}

/** Pinta el catálogo con sus filtros: búsqueda, sección, tipo, género y orden. */
function renderCatalog() {
  const isSearch = catState.view === 'search';
  const isCategory = catState.view === 'category';
  const meta = VIEW_META[catState.view] || VIEW_META.explore;
  $('#catTitle').textContent = isSearch
    ? 'Resultados de búsqueda'
    : isCategory ? (catState.categoryName || 'Sección') : meta.title;
  $('#catDesc').textContent = isSearch
    ? 'Coincidencias para «' + catState.query + '» en el catálogo.'
    : isCategory ? 'Títulos de esta sección del catálogo.' : meta.desc;
  $('#fType').value = isSearch || isCategory ? 'all' : meta.type;
  $('#fType').disabled = !isSearch && !isCategory && catState.view !== 'explore';

  // En una sección del provider no se muestran chips de género: la
  // sección ya es el filtro del provider. En el resto, sí.
  if (isCategory) {
    $('#genreChips').innerHTML = '';
  } else {
    $('#genreChips').innerHTML = ['all'].concat(allGenres()).map(g =>
      '<button class="chip' + (catState.genre === g ? ' active' : '') + '" data-genre="' + esc(g) + '">' + (g === 'all' ? 'Todos los géneros' : esc(g)) + '</button>').join('');
    if (DflixTMDB.getConfig().source === 'provider' && !providerGenresLoaded) {
      ensureProviderGenres().then(list => {
        if (list.length && (VIEW_META[currentView] || currentView === 'search')) renderCatalog();
      });
    }
  }

  updateYearOptions(CATALOG);
  applyCatalogFilters();
}
/** Aplica los filtros activos (texto, sección, tipo, género y orden). */
let catalogFilterSeq = 0;
async function applyCatalogFilters() {
  const seq = ++catalogFilterSeq;
  const genre = catState.genre;
  const isSearch = catState.view === 'search' && !!catState.query;
  const isCategory = catState.view === 'category';
  const listKind = catState.view === 'movies' ? 'movie'
    : catState.view === 'series' ? 'tv'
      : catState.view === 'anime' ? 'anime' : '';
  const useProviderGenre = !isSearch && !isCategory && genre !== 'all' && DflixTMDB.getConfig().source === 'provider';
  const genreSlug = useProviderGenre ? genreSlugFor(genre) : '';
  let items = null;
  let genreItems = null;
  let categoryItems = null;

  if (isSearch) {
    $('#catCount').textContent = 'Buscando…';
    try {
      items = applyAdultFilter(await DflixTMDB.search(catState.query));
    } catch (e) {
      items = [];
    }
  } else if (isCategory) {
    $('#catCount').textContent = 'Cargando…';
    if (catState.categoryUrl) {
      categoryItems = await providerCollectionItems(catState.categoryUrl);
      items = Array.isArray(categoryItems) ? categoryItems.slice() : [];
    } else {
      const kind = categoryKindFor(catState.categoryName);
      if (kind === 'mixed') {
        const [movies, series] = await Promise.all([
          providerListItems('movie'),
          providerListItems('tv'),
        ]);
        const merged = [...(movies || []), ...(series || [])];
        const unique = new Map();
        merged.forEach(it => unique.set(keyOf(it), it));
        items = Array.from(unique.values());
      } else {
        items = (await providerListItems(kind)) || [];
      }
    }
    if (!items.length) {
      const fallback = CATALOG_CATEGORIES.find(c => c.name === catState.categoryName);
      items = fallback && Array.isArray(fallback.items) ? fallback.items.slice() : [];
    }
  } else if (genreSlug) {
    genreItems = await providerGenreItems(genreSlug);
    items = Array.isArray(genreItems) ? genreItems.slice() : CATALOG.slice();
  } else if (listKind) {
    $('#catCount').textContent = 'Cargando…';
    const list = await providerListItems(listKind);
    items = Array.isArray(list) && list.length
      ? list.slice()
      : CATALOG.filter(x => x.media_type === listKind);
  } else {
    items = CATALOG.slice();
  }
  if (seq !== catalogFilterSeq) return;
  if (isSearch || isCategory || listKind) updateYearOptions(items);

  const type = $('#fType').value, year = $('#fYear').value, sort = $('#fSort').value;
  if (type !== 'all') items = items.filter(x => x.media_type === type);
  if (genre !== 'all' && !isCategory && !Array.isArray(genreItems)) {
    if (items.some(x => (x.genres || []).length)) {
      const wanted = genreKey(genre);
      items = items.filter(x => (x.genres || []).some(g => genreKey(g) === wanted));
    }
  }
  if (year !== 'all') items = items.filter(x => x.year === parseInt(year, 10));
  if (sort === 'popularity') items.sort(byPop);
  if (sort === 'rating') items.sort(byRate);
  if (sort === 'year') items.sort((a, b) => (b.year || 0) - (a.year || 0));
  if (sort === 'title') items.sort((a, b) => a.title.localeCompare(b.title, 'es'));
  items.forEach(it => catalogByKey.set(keyOf(it), it));
  $('#catGrid').innerHTML = items.map(it => cardHTML(it)).join('');
  $('#catEmpty').hidden = items.length > 0;
  $('#catGrid').hidden = items.length === 0;
  $('#catCount').textContent = items.length + (items.length === 1 ? ' título' : ' títulos');
}

/* ---------- My list ---------- */
/** Pinta la vista «Mi lista»: favoritos y títulos guardados del perfil activo. */
function renderList() {
  const d = Store.data;
  $('#cWatch').textContent = d.watchlist.length;
  $('#cFav').textContent = d.favorites.length;
  $('#cHist').textContent = d.history.length;
  $('#cRated').textContent = Object.keys(d.ratings).length;
  $$('[data-listtab]').forEach(b => b.classList.toggle('active', b.dataset.listtab === listTab));
  let items = [], msg = '';
  if (listTab === 'watchlist') { items = d.watchlist.map(k => catalogByKey.get(k)).filter(Boolean); msg = 'Agrega títulos con el botón + de cada ficha para verlos después.'; }
  if (listTab === 'favorites') { items = d.favorites.map(k => catalogByKey.get(k)).filter(Boolean); msg = 'Marca tus favoritos con el corazón en cada ficha.'; }
  if (listTab === 'history') { items = d.history.map(h => catalogByKey.get(h.key)).filter(Boolean); msg = 'Aquí aparecerá lo que reproduzcas en el reproductor Video.js.'; }
  if (listTab === 'rated') { items = Object.keys(d.ratings).map(k => catalogByKey.get(k)).filter(Boolean); msg = 'Califica títulos con las estrellas dentro de su ficha.'; }
  $('#listGrid').innerHTML = items.map(it => cardHTML(it)).join('');
  $('#listEmpty').hidden = items.length > 0;
  $('#listEmptyMsg').textContent = msg;
  renderProfileStats();
}
/** Actualiza las estadísticas del perfil activo (títulos vistos, favoritos y horas). */
function renderProfileStats() {
  const d = Store.data;
  const setT = (id, v) => { const el = $(id); if (el) el.textContent = v; };
  setT('#stWatch', d.watchlist.length);
  setT('#stFav', d.favorites.length);
  setT('#stHist', d.history.length);
  setT('#stRated', Object.keys(d.ratings).length);
  const p = Store.activeProfile();
  const name = p ? p.name : (d.profile.name || 'Antonio');
  setT('#drawerName', name);
  const avatar = p ? Store.normalizeAvatar(p.emoji) : 'zorro';
  const avatarPath = Store.avatarSrc(avatar);
  const color = p ? (p.color || '#ff4d3d') : '#ff4d3d';
  const avEl = $('#avatarBtn');
  if (avEl) {
    avEl.innerHTML = '<img class="avatar-img" loading="eager" decoding="async" src="' + esc(avatarPath) + '" alt="' + esc(name) + '" />';
    avEl.style.background = color;
    avEl.title = 'Mi perfil · ' + name;
  }
  const daEl = $('#drawerAvatar');
  if (daEl) {
    daEl.innerHTML = '<img class="avatar-img" loading="eager" decoding="async" src="' + esc(avatarPath) + '" alt="' + esc(name) + '" />';
    daEl.style.background = color;
  }
  const planEl = $('#drawerPlan');
  if (planEl && p) {
    const limit = typeof Rating !== 'undefined' ? Rating.limitFor(p) : null;
    planEl.textContent = (p.kids ? 'Perfil infantil' : (p.adult ? 'Con contenido para adultos' : 'Sin contenido para adultos')) +
      (limit != null && !p.kids ? ' · Hasta ' + limit + ' años' : '') +
      (p.pin ? ' · Con PIN' : '') + ' · Cuenta local';
  }
}
/* Al entrar o cambiar de perfil: se refrescan avatar, listas (cada
   perfil tiene las suyas) y el filtro de contenido para adultos. */
/** Se ejecuta al cambiar de perfil: recarga el catálogo y repinta el inicio con los datos del nuevo perfil. */
function onProfileChanged() {
  renderProfileStats();
  if (typeof Notify !== 'undefined') Notify.seed();
  reloadCatalog(true);
  showView('home');
}

/* ---------- Detail ---------- */
/** Carga los episodios reales de una temporada del provider. */
async function ensureProviderSeason(item, seasonNumber) {
  if (!item || !item.provider || !item.provider_seasons) return;
  const season = item.provider_seasons.find(s => s.number === seasonNumber);
  if (!season) return;
  item.provider_episodes = item.provider_episodes || {};
  item.provider_loading = item.provider_loading || {};
  if (item.provider_episodes[seasonNumber] && item.provider_episodes[seasonNumber].length) return;
  if (item.provider_loading[seasonNumber]) return;

  item.provider_loading[seasonNumber] = true;
  try {
    const url = '/api/provider/episodes?provider=' + encodeURIComponent(item.provider) +
      '&seasonId=' + encodeURIComponent(season.id) +
      (item.tmdb_id ? '&tmdbId=' + encodeURIComponent(item.tmdb_id) : '') +
      '&season=' + encodeURIComponent(season.number);
    const res = await fetch(url);
    if (!res.ok) return;
    const data = await res.json();
    item.provider_episodes[seasonNumber] = Array.isArray(data.results) ? data.results : [];
    const resolved = item.provider_seasons.find(s => s.number === seasonNumber);
    if (resolved) resolved.episode_count = item.provider_episodes[seasonNumber].length;
  } catch (e) {
    // La temporada queda sin episodios; no se inventan datos.
  } finally {
    item.provider_loading[seasonNumber] = false;
  }
  if (detailItem && keyOf(detailItem) === keyOf(item)) renderDetailSeasons();
}

/** Clave estable de una ficha de provider (independiente del objeto JS). */
function detailCacheKey(item) {
  return (item.provider || '') + '|' + (item.provider_id || item.id || '');
}

/** Cancela la descarga de detalle en curso, si la hay. */
function abortDetailRequest() {
  const key = detailAbortKey;
  if (detailAbort) {
    try { detailAbort.abort(); } catch (e) { /* ya estaba cerrada */ }
    detailAbort = null;
    detailAbortKey = '';
  }
  if (key) detailInflight.delete(key);
}

/** Pone la imagen de fondo del popup usando una versión más ligera y srcset. */
function setDetailBackground(item) {
  const el = $('#dBg');
  if (!el) return;
  const images = imageCandidates(item, true).map(url => tmdbSized(url, 'w780'));
  setImageWithFallback(el, images, 'Imagen de ' + item.title, { eager: true, high: true });
}

/** Aplica la ficha del servidor a la tarjeta y repinta el popup si sigue abierto. */
function applyProviderDetailData(item, data) {
  if (!item || !data) return;
  // Nunca reemplazar una ficha buena por el «Sin título» que devuelve
  // el provider cuando se le pide el tipo equivocado (p. ej. un anime
  // que en realidad es una película).
  if (!data.title || data.title === 'Sin título') return;
  const hadSeasons = (item.provider_seasons || []).length > 0;
  // Guarda lo que ya traía la tarjeta (normalmente de XuperTV) para que
  // una ficha de TMDB incompleta no borre póster, banner, sinopsis,
  // reparto ni tráiler.
  const previous = {
    poster_path: item.poster_path,
    backdrop_path: item.backdrop_path,
    provider_poster_path: item.provider_poster_path,
    provider_backdrop_path: item.provider_backdrop_path,
    provider_overview: item.provider_overview,
    overview: item.overview,
    trailer: item.trailer,
    cast: item.cast,
    cast_people: item.cast_people,
    genres: item.genres,
    rating: item.rating,
    runtime: item.runtime,
    year: item.year,
    vote_average: item.vote_average,
    vote_count: item.vote_count,
  };
  const keep = {
    id: item.id,
    media_type: item.media_type,
    provider: item.provider,
    provider_id: item.provider_id,
    featured: item.featured,
  };
  Object.assign(item, data, keep);
  item.poster_path = item.poster_path || previous.poster_path || null;
  item.backdrop_path = item.backdrop_path || previous.backdrop_path || null;
  item.provider_poster_path = item.provider_poster_path || previous.provider_poster_path || previous.poster_path || null;
  item.provider_backdrop_path = item.provider_backdrop_path || previous.provider_backdrop_path || previous.backdrop_path || null;
  item.provider_overview = item.provider_overview || previous.provider_overview || previous.overview || null;
  item.overview = item.overview || previous.overview || null;
  item.trailer = item.trailer || previous.trailer || null;
  if (!Array.isArray(item.cast) || !item.cast.length) item.cast = previous.cast || [];
  if (!Array.isArray(item.cast_people) || !item.cast_people.length) item.cast_people = previous.cast_people || [];
  if (!Array.isArray(item.genres) || !item.genres.length) item.genres = previous.genres || [];
  if (item.rating == null) item.rating = previous.rating ?? null;
  if (item.runtime == null) item.runtime = previous.runtime ?? null;
  if (item.year == null) item.year = previous.year ?? null;
  if (!item.vote_average) item.vote_average = previous.vote_average || 0;
  if (!item.vote_count) item.vote_count = previous.vote_count || 0;
  item.provider_hydrated = true;
  item.provider_episodes = item.provider_episodes || {};
  catalogByKey.set(keyOf(item), item);
  if (detailItem && keyOf(detailItem) === keyOf(item)) {
    openDetail(item, true, { preserveSeason: hadSeasons });
  }
}

/** Un anime puede ser película o serie; decide qué ficha pedir al provider. */
function providerIsEpisodic(item) {
  if (!item) return false;
  if (item.media_type === 'tv') return true;
  if (/^xuper:s:/i.test(String(item.provider_id || ''))) return true;
  if (/^xuper:m:/i.test(String(item.provider_id || ''))) return false;
  if (item.media_type !== 'anime') return false;
  return (Number(item.seasons) || 0) > 0 ||
    (Array.isArray(item.provider_seasons) && item.provider_seasons.length > 0) ||
    (Number(item.episodes) || 0) > 1;
}
/** Tipo de ficha del provider: «movie» o «tv». */
function providerDetailKind(item) {
  return providerIsEpisodic(item) ? 'tv' : 'movie';
}

/** Completa una tarjeta del provider con la ficha real del servidor. */
async function hydrateProviderDetail(item) {
  if (!item || !item.provider) return;
  const cacheKey = detailCacheKey(item);
  const cached = detailClientCache.get(cacheKey);
  if (cached && Date.now() - cached.at < DETAIL_CLIENT_TTL) {
    applyProviderDetailData(item, cached.data);
    return;
  }
  if (item.provider_hydrated) return;
  if (detailInflight.has(cacheKey)) {
    const data = await detailInflight.get(cacheKey).catch(() => null);
    if (data) {
      applyProviderDetailData(item, data);
      return;
    }
    // Si la petición anterior se canceló, se continúa y se reintenta.
  }

  const controller = new AbortController();
  if (detailAbort) {
    try { detailAbort.abort(); } catch (e) { /* ya estaba cerrada */ }
  }
  detailAbort = controller;
  detailAbortKey = cacheKey;

  const kind = providerDetailKind(item);
  const url = '/api/provider/detail?provider=' + encodeURIComponent(item.provider) +
    '&kind=' + kind + '&id=' + encodeURIComponent(item.provider_id) +
    '&title=' + encodeURIComponent(item.title || '') +
    (item.year ? '&year=' + encodeURIComponent(item.year) : '');

  const request = (async () => {
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) return null;
      const data = await res.json();
      return data.item || null;
    } catch (e) {
      return null;
    }
  })();
  detailInflight.set(cacheKey, request);
  try {
    const data = await request;
    if (!data) return;
    detailClientCache.set(cacheKey, { data, at: Date.now() });
    applyProviderDetailData(item, data);
  } finally {
    if (detailInflight.get(cacheKey) === request) detailInflight.delete(cacheKey);
    if (detailAbort === controller) {
      detailAbort = null;
      detailAbortKey = '';
    }
  }
}

/** Abre el popup de detalle de un título: sinopsis, reparto, temporadas, tráiler y acciones (ver, lista, favorito). */
function openDetail(item, skipHydrate, options) {
  clearHeroTrailer();
  const k = keyOf(item);
  const key = detailCacheKey(item);
  if (detailAbort && detailAbortKey && detailAbortKey !== key) abortDetailRequest();

  detailItem = item;
  setDetailBackground(item);
  TitleLogo.apply($('#dTitle'), item);
  $('#dMeta').innerHTML = metaHTML(item, false);
  const kicker = $('#dKicker');
  if (kicker) kicker.textContent = item.media_type === 'movie' ? 'Película' : (item.media_type === 'anime' ? 'Anime' : 'Serie');
  $('#dTagline').textContent = item.tagline || '';
  const overview = $('#dOverview');
  if (overview) {
    overview.textContent = item.overview || 'Sinopsis no disponible para este título.';
    overview.classList.remove('expanded');
  }
  const readMore = $('#dReadMore');
  if (readMore) {
    readMore.hidden = !(item.overview && item.overview.length > 220);
    readMore.textContent = 'Leer más';
  }
  loadDetailTrailer(item);
  renderDetailFacts(item);
  renderDetailCast(item);
  renderDetailRelated(item);
  /* Con TMDB en vivo la clasificación puede no venir en la ficha: se
     pide (release_dates / content_ratings) y, si llega mientras el
     detalle sigue abierto, se pintan la meta y los datos de nuevo. */
  if (typeof Rating !== 'undefined' && !item.provider) {
    Rating.resolve(item).then(r => {
      if (!r || !detailItem || keyOf(detailItem) !== k) return;
      $('#dMeta').innerHTML = metaHTML(item, false);
      renderDetailFacts(item);
    });
  }
  const previousSeason = options && options.preserveSeason ? detailSeasonSel : null;
  const _ds = getSeasons(item);
  detailSeasonSel = _ds.length
    ? (previousSeason != null && previousSeason < _ds.length ? previousSeason : _ds.length - 1)
    : 0;
  renderDetailSeasons();
  if (item.provider && _ds.length) ensureProviderSeason(item, _ds[detailSeasonSel].n);
  renderDetailActions();
  renderStars();
  $('#detailOverlay').classList.add('open');
  document.body.style.overflow = 'hidden';
  if (item.provider && !skipHydrate) hydrateProviderDetail(item);
}
/** Pinta los datos de la ficha en el popup de detalle: reparto, director, géneros y duración. */
function renderDetailFacts(item) {
  const facts = [];
  facts.push(['Título original', item.original_title || item.title]);
  facts.push(['Estreno', item.release_date || item.year || '—']);
  if (item.runtime) facts.push(['Duración', item.runtime + ' min']);
  if (item.seasons) facts.push(['Temporadas', item.seasons + (item.episodes ? ' · ' + item.episodes + ' episodios' : '')]);
  if (item.rating) facts.push(['Clasificación', item.rating + (typeof Rating !== 'undefined' ? ' · ' + Rating.describe(item.rating) : '') + (item.rating_country ? ' (' + item.rating_country + ')' : '')]);
  facts.push(['Géneros', (item.genres || []).join(', ') || '—']);
  facts.push(['Reparto', (item.cast || []).join(', ') || '—']);
  facts.push(['Calificación TMDB', (item.vote_average ? item.vote_average.toFixed(1) : '—') + ' / 10 · ' + (item.vote_count || 0).toLocaleString('es-MX') + ' votos']);
  $('#dFacts').innerHTML = facts.map(f => '<div><b>' + esc(f[0]) + '</b>' + esc(f[1]) + '</div>').join('');
}
/** Iniciales para actores sin foto. */
function castInitials(name) {
  return String(name || '').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase() || '★';
}
/** Color estable para el círculo de un actor sin foto. */
function castColor(name) {
  const palette = ['#8f241b', '#a83a2b', '#6f2b35', '#7a3d22', '#5a2b3b', '#9a4a2a', '#703020', '#4c2c36'];
  let hash = 0;
  for (let i = 0; i < String(name || '').length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return palette[hash % palette.length];
}
/** Pinta el reparto en círculos, con foto de TMDB cuando está disponible. */
function renderDetailCast(item) {
  const box = $('#dCast'), block = $('#dCastBlock');
  if (!box || !block) return;
  let people = Array.isArray(item.cast_people) ? item.cast_people.slice() : [];
  if (!people.length) people = (item.cast || []).map(name => ({ name, profile: null }));
  people = people.filter(p => p && p.name).slice(0, 12);
  block.hidden = !people.length;
  box.innerHTML = people.map(p => {
    const initials = esc(castInitials(p.name));
    const photo = p.profile
      ? '<img loading="lazy" decoding="async" src="' + esc(p.profile) + '" alt="' + esc(p.name) + '" onerror="this.remove()" />'
      : '';
    return '<span class="cast-person" title="' + esc(p.name) + (p.character ? ' · ' + esc(p.character) : '') + '">' +
      '<span class="cast-avatar" style="--cast-color:' + esc(castColor(p.name)) + '"><span class="cast-initials">' + initials + '</span>' + photo + '</span>' +
      '<span class="cast-name">' + esc(p.name) + '</span></span>';
  }).join('');
}
/** Pinta «Popular» con títulos del catálogo ya cargado. */
function renderDetailRelated(item) {
  const box = $('#dRelated'), block = $('#dRelatedBlock');
  if (!box || !block || typeof CATALOG === 'undefined') return;
  const current = keyOf(item);
  const list = CATALOG.filter(it => keyOf(it) !== current).sort(byPop).slice(0, 12);
  block.hidden = !list.length;
  box.innerHTML = list.map(it => cardHTML(it, { wide: true, metaLine: false })).join('');
}
/** Pinta los botones de acción del popup de detalle (ver, «Mi lista», favorito y compartir). */
function renderDetailActions() {
  if (!detailItem) return;
  const item = detailItem, k = keyOf(item);
  const p = Store.data.progress[k];
  const bigPlay = $('#dPlayBig');
  if (bigPlay) bigPlay.dataset.play = k;
  $('#dActions').innerHTML =
    '<button class="btn btn-play" data-play="' + esc(k) + '"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z"/></svg>' + (p && p > 0 && p < 98 ? 'Continuar · ' + Math.round(p) + '%' : 'Reproducir') + '</button>' +
    '<button class="btn btn-outline" data-trailer="' + esc(k) + '"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z"/></svg>Tráiler</button>' +
    '<button class="btn-icon' + (inList(Store.data.watchlist, item) ? ' on' : '') + '" data-watch="' + esc(k) + '" aria-label="Ver después" title="Ver después">' + (inList(Store.data.watchlist, item) ? '✓' : '＋') + '</button>' +
    '<button class="btn-icon' + (inList(Store.data.favorites, item) ? ' on' : '') + '" data-fav="' + esc(k) + '" aria-label="Favorito" title="Favorito">' + (inList(Store.data.favorites, item) ? '♥' : '♡') + '</button>';
}
/** Pinta las estrellas (★) de una calificación de 0 a 5. */
function renderStars() {
  if (!detailItem) return;
  const k = keyOf(detailItem), mine = Store.data.ratings[k] || 0;
  $('#dStars').innerHTML = [1, 2, 3, 4, 5].map(n =>
    '<button data-star="' + n + '" class="' + (n <= mine ? 'on' : '') + '" aria-label="' + n + ' estrellas">★</button>').join('') +
    '<span>' + (mine ? 'Tu voto: ' + mine + ' de 5' : 'Toca para calificar') + '</span>';
}
/** Cierra el popup de detalle sin reconstruir toda la página si no cambió nada. */
function closeDetail() {
  abortDetailRequest();
  clearDetailTrailer();
  $('#detailOverlay').classList.remove('open');
  document.body.style.overflow = '';
  detailItem = null;
  if (currentView === 'home' && heroItems[heroIdx] && !$('#playerOverlay').classList.contains('open')) loadHeroTrailer(heroItems[heroIdx]);
  if (currentView === 'home') {
    if (homeDirty) { homeDirty = false; renderHome(); }
    else refreshHomeProgress();
  } else if (currentView === 'list' && homeDirty) {
    homeDirty = false;
    renderList();
  }
}

/** Actualiza solo la fila «Seguir viendo» y las barras de progreso del inicio. */
function refreshHomeProgress() {
  const cont = Store.data.history
    .map(h => catalogByKey.get(h.key))
    .filter(Boolean)
    .filter(it => { const p = Store.data.progress[keyOf(it)]; return p == null || p < 98; });
  const wrap = $('#continueWrap');
  if (wrap) {
    wrap.innerHTML = cont.length
      ? rowHTML('continue', 'Seguir viendo', 'Retoma donde ibas', cont, { wide: true, metaLine: true })
      : '';
  }
  $$('#rows .card').forEach(card => {
    const it = catalogByKey.get(card.dataset.open);
    if (!it) return;
    const p = Store.data.progress[keyOf(it)];
    const poster = card.querySelector('.poster');
    let bar = card.querySelector('.prog');
    if (p != null && p > 0 && p < 98) {
      if (!bar) {
        bar = document.createElement('span');
        bar.className = 'prog';
        bar.innerHTML = '<i></i>';
        if (poster) poster.appendChild(bar);
      }
      const fill = bar.firstElementChild;
      if (fill) fill.style.width = p + '%';
    } else if (bar) {
      bar.remove();
    }
  });
}

/* ---------- Player (Video.js estilo Netflix, ver js/player.js) ---------- */
/** Abre el reproductor Video.js con el título elegido. */
function openPlayer(item) {
  clearHeroTrailer();
  clearDetailTrailer();
  playerItem = item;
  const k = keyOf(item);
  if (!Store.data.history.some(h => h.key === k)) Store.data.history.unshift({ key: k, at: Date.now() });
  else { const h = Store.data.history.find(h => h.key === k); h.at = Date.now(); Store.data.history.sort((a, b) => b.at - a.at); }
  if (Store.data.progress[k] == null) Store.data.progress[k] = 0;
  Store.save();
  $('#playerOverlay').classList.add('open');
  document.body.style.overflow = 'hidden';
  closeDetailSilent();
  if (typeof DflixPlayer !== 'undefined') DflixPlayer.open(item);
}
/** Cierra el popup de detalle sin animación (se usa al abrir el reproductor desde el detalle). */
function closeDetailSilent() {
  // No se aborta la hidratación: si el usuario pulsa Reproducir antes de
  // que llegue la ficha, el detalle sigue cargando y el reproductor puede
  // terminar de resolver temporadas/episodios sin una carrera.
  clearDetailTrailer();
  $('#detailOverlay').classList.remove('open');
  detailItem = null;
}
/** Cierra el reproductor y vuelve a la vista anterior. */
function closePlayer() {
  if (typeof DflixPlayer !== 'undefined') DflixPlayer.close();
  $('#playerOverlay').classList.remove('open');
  document.body.style.overflow = '';
  playerItem = null;
  if (currentView === 'home' && heroItems[heroIdx] && !$('#detailOverlay').classList.contains('open')) loadHeroTrailer(heroItems[heroIdx]);
  if (currentView === 'home') {
    if (homeDirty) { homeDirty = false; renderHome(); }
    else refreshHomeProgress();
  } else if (currentView === 'list' && homeDirty) {
    homeDirty = false;
    renderList();
  }
}

/* ---------- Tráiler (YouTube, con respaldo si TMDB no lo trae) ---------- */
/** Pinta el botón de tráiler del popup de detalle (o el panel de búsqueda en YouTube si no hay tráiler). */
function renderDetailTrailer(item) {
  const box = $('#dTrailer'); if (!box) return;
  const k = keyOf(item);
  const thumb = item.backdrop_path || item.poster_path || '';
  box.innerHTML = '<h3 style="margin:22px 0 10px;font-size:1rem">Tráiler</h3>' +
    '<button class="trailer-thumb" data-trailer="' + esc(k) + '" aria-label="Ver tráiler de ' + esc(item.title) + '">' +
      (thumb ? '<img loading="lazy" decoding="async" src="' + esc(thumb) + '" alt="" />' : '') +
      '<span class="tt-shade"></span>' +
      '<span class="tt-play"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z"/></svg></span>' +
      '<span class="tt-lbl">Ver tráiler</span>' +
    '</button>' +
    '<p class="trailer-status" id="dTrailerStatus">Buscando el tráiler oficial…</p>';
  DflixTMDB.getTrailer(item).then(t => {
    if (!detailItem || keyOf(detailItem) !== k) return;
    const st = $('#dTrailerStatus'); if (!st) return;
    if (t && t.kind === 'youtube') {
      st.textContent = t.source === 'tmdb'
        ? 'Tráiler desde TMDB' + (t.name ? ' · ' + t.name : '') + '. Se reproduce aquí mismo, desde YouTube.'
        : 'Tráiler oficial de YouTube' + (t.channel ? ' · Canal: ' + t.channel : '') + '. Se reproduce aquí mismo.';
    } else {
      st.textContent = 'TMDB no enlaza un tráiler para este título: al tocar «Ver tráiler» lo buscamos por ti en YouTube.';
    }
  }).catch(() => {
    const st = $('#dTrailerStatus');
    if (st) st.textContent = 'Toca «Ver tráiler»: si TMDB no lo tiene, lo buscamos en YouTube.';
  });
}
/** Pinta el panel de búsqueda en YouTube cuando TMDB no trae tráiler para el título. */
function trailerFallbackHTML(item, t) {
  const thumb = item.backdrop_path || item.poster_path || '';
  const qEs = encodeURIComponent((item.title || '') + (item.year ? ' ' + item.year : '') + ' tráiler oficial');
  return '<div class="trailer-fallback">' +
    (thumb ? '<img src="' + esc(thumb) + '" alt="" decoding="async" />' : '') +
    '<div class="tf-shade"></div>' +
    '<div class="tf-body">' +
      '<strong>TMDB no enlaza un tráiler para este título</strong>' +
      '<p>Pasa seguido con estrenos recientes, anime y títulos que solo tienen tráiler en otro idioma. No te quedes sin verlo: búscalo directo en YouTube, donde está el tráiler oficial.</p>' +
      '<div class="btn-row">' +
        '<a class="btn btn-play" href="' + esc(t.search_url) + '" target="_blank" rel="noopener">Buscar tráiler en YouTube</a>' +
        '<a class="btn btn-outline" href="https://www.youtube.com/results?search_query=' + qEs + '" target="_blank" rel="noopener">Buscar en español</a>' +
      '</div>' +
    '</div></div>';
}
/** Abre el popup del tráiler de YouTube de un título (primero el de TMDB, si lo hay). */
async function openTrailer(item) {
  trailerItem = item;
  const seq = ++trailerSeq;
  $('#trailerTitle').textContent = 'Tráiler · ' + item.title;
  $('#trailerStage').innerHTML = '<div class="trailer-loading">Buscando el tráiler oficial…</div>';
  $('#trailerMeta').innerHTML = '';
  $('#trailerOverlay').classList.add('open');
  document.body.style.overflow = 'hidden';
  let t = null;
  try { t = await DflixTMDB.getTrailer(item); } catch (e) { t = null; }
  if (seq !== trailerSeq || !$('#trailerOverlay').classList.contains('open')) return;
  if (t && t.kind === 'youtube' && t.youtube_id) {
    $('#trailerStage').innerHTML = '<iframe src="' + esc(t.embed_url + '&autoplay=1') + '" title="Tráiler de ' + esc(item.title) + '" allow="accelerometer; autoplay; encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>';
    $('#trailerMeta').innerHTML = '<span>' + (t.source === 'tmdb' ? 'Tráiler enlazado por TMDB' : 'Tráiler oficial incluido en el catálogo') + (t.name ? ' · ' + esc(t.name) : '') + (t.channel ? ' · ' + esc(t.channel) : '') + '</span>' +
      '<span class="tm-links"><a href="' + esc(t.watch_url) + '" target="_blank" rel="noopener">Abrir en YouTube ↗</a><a href="' + esc(t.search_url) + '" target="_blank" rel="noopener">Más tráilers ↗</a></span>';
  } else if (t) {
    $('#trailerStage').innerHTML = trailerFallbackHTML(item, t);
    $('#trailerMeta').innerHTML = '<span>Respaldo de YouTube: TMDB no trae tráiler enlazado para «' + esc(item.title) + '».</span>';
  } else {
    $('#trailerStage').innerHTML = '<div class="trailer-loading">No se pudo buscar el tráiler. Revisa tu conexión e inténtalo de nuevo.</div>';
    $('#trailerMeta').innerHTML = '';
  }
}
/** Cierra el popup del tráiler y detiene el video. */
function closeTrailer() {
  trailerSeq++;
  const stage = $('#trailerStage'); if (stage) stage.innerHTML = '';
  $('#trailerOverlay').classList.remove('open');
  if (!$('#detailOverlay').classList.contains('open') && !$('#playerOverlay').classList.contains('open')) document.body.style.overflow = '';
  trailerItem = null;
}

/* Filtro de contenido del perfil activo, aplicado a todo el catálogo
   (filas, héroe, catálogo y búsqueda):
   - Adultos: si el perfil no lo permite (o es infantil), los títulos
     marcados como «solo adultos» no existen para ese perfil.
   - Edad: si el perfil tiene límite de edad (maxAge; el infantil lo
     fija en 12), se ocultan los títulos cuya clasificación conocida
     pida más edad que el límite (ver rating.js). */
/** Quita de una lista los títulos para adultos si el perfil activo no puede verlos (ver rating.js). */
function applyAdultFilter(items) {
  const p = Store.activeProfile();
  let out = items;
  if (p && !p.adult) out = out.filter(x => !x.adult);
  if (p && typeof Rating !== 'undefined' && Rating.limitFor(p) != null) {
    out = out.filter(x => Rating.allows(x, p));
  }
  return out;
}
/** Recarga el catálogo desde la fuente activa (demo o TMDB del servidor) y repinta el inicio y el catálogo. */
async function reloadCatalog(keepView) {
  // SSR: en la primera carga el servidor ya incrustó el catálogo en
  // window.__DFLIX_SSR__ (ver src/index.ts). Solo se reutiliza si el
  // provider guardado en Ajustes coincide con el que sirvió el HTML;
  // si el usuario cambió de provider, se recarga desde /api.
  const ssr = window.__DFLIX_SSR__;
  const savedProvider = savedProviderName();
  const ssrMatches = !savedProvider ||
    !ssr || !ssr.provider ||
    savedProvider.toLowerCase() === String(ssr.provider).toLowerCase();
  if (!reloadCatalog._ssrUsed && ssrMatches && ssr && Array.isArray(ssr.catalog)) {
    reloadCatalog._ssrUsed = true;
    CATALOG = ssr.catalog.slice();
    // El SSR manda las categorías como referencias (itemIds) para no
    // repetir cada ficha en el HTML. Se resuelven contra el catálogo.
    const byId = new Map(CATALOG.map(it => [String(it.id), it]));
    CATALOG_CATEGORIES = (Array.isArray(ssr.categories) ? ssr.categories : []).map(c => {
      if (Array.isArray(c.items)) return c;
      const ids = Array.isArray(c.itemIds) ? c.itemIds : [];
      return {
        ...c,
        items: ids.map(id => byId.get(String(id))).filter(Boolean),
      };
    });
  } else {
    try {
      CATALOG = await DflixTMDB.trending();
      CATALOG_CATEGORIES = DflixTMDB.getCategories ? DflixTMDB.getCategories() : [];
    } catch (e) {
      // Sin provider no se inventa nada: la home queda vacía y ofrece reintentar.
      CATALOG = [];
      CATALOG_CATEGORIES = [];
      toast('No se pudo cargar el catálogo. Reintenta en un momento.');
    }
  }
  CATALOG = applyAdultFilter(CATALOG);
  CATALOG_CATEGORIES = CATALOG_CATEGORIES
    .filter(c => c && c.name)
    .map(c => ({ ...c, items: applyAdultFilter(Array.isArray(c.items) ? c.items : []) }))
    .filter(c => c.items.length);
  catalogByKey = new Map(CATALOG.map(x => [keyOf(x), x]));
  CATALOG_CATEGORIES.forEach(c => c.items.forEach(it => catalogByKey.set(keyOf(it), it)));
  ensureProviderGenres();
  heroItems = CATALOG.filter(x => x.featured && x.backdrop_path);
  if (!heroItems.length) heroItems = CATALOG.filter(x => x.backdrop_path).sort(byPop).slice(0, 4);
  setHero(0);
  if (currentView === 'home') renderHome();
  else if (VIEW_META[currentView] || currentView === 'search' || currentView === 'category') renderCatalog();
  else if (currentView === 'list') renderList();
  if (!keepView) showView('home');
}
/* ---------- Events ---------- */
// Si una carátula falla, se prueba su imagen de respaldo (normalmente el
// backdrop). Los errores de <img> no burbujean: hay que escucharlos en
// fase de captura. Así el inicio no se queda con imágenes rotas.
document.addEventListener('error', e => {
  const img = e.target;
  if (!img || img.tagName !== 'IMG') return;
  const raw = img.getAttribute('data-fallback');
  if (!raw) {
    // Sin más respaldos: se deja el degradado de la tarjeta, nunca un
    // icono de imagen rota.
    if (img.closest('.poster')) {
      img.remove();
      img.closest('.poster').classList.add('poster--empty');
    }
    return;
  }
  const list = raw.split('|').filter(Boolean);
  if (!list.length) {
    img.removeAttribute('data-fallback');
    if (img.closest('.poster')) {
      img.remove();
      img.closest('.poster').classList.add('poster--empty');
    }
    return;
  }
  const next = list.shift();
  if (list.length) img.setAttribute('data-fallback', list.join('|'));
  else img.removeAttribute('data-fallback');
  img.removeAttribute('srcset');
  img.src = next;
}, true);

/* Sin zoom por pellizco, sin doble toque para ampliar y sin menú de
   pulsación larga. Los campos de texto quedan fuera para poder editar. */
['gesturestart', 'gesturechange', 'gestureend'].forEach(type => {
  document.addEventListener(type, e => e.preventDefault(), { passive: false });
});
document.addEventListener('touchmove', e => {
  if (e.touches && e.touches.length > 1) e.preventDefault();
}, { passive: false });
document.addEventListener('dblclick', e => {
  if (!e.target.closest('input,textarea,[contenteditable="true"]')) e.preventDefault();
}, { passive: false });
document.addEventListener('contextmenu', e => {
  if (!e.target.closest('input,textarea,[contenteditable="true"]')) e.preventDefault();
});

document.addEventListener('click', e => {
  if (e.target.closest('#dReadMore')) {
    const overview = $('#dOverview'), button = $('#dReadMore');
    if (overview) overview.classList.toggle('expanded');
    if (button) button.textContent = overview && overview.classList.contains('expanded') ? 'Leer menos' : 'Leer más';
    return;
  }
  const nav = e.target.closest('[data-nav]');
  if (nav) { e.preventDefault(); showView(nav.dataset.nav); return; }
  const open = e.target.closest('[data-open]');
  if (open) { const it = catalogByKey.get(open.dataset.open); if (it) openDetail(it); return; }
  const epPlay = e.target.closest('[data-ep-id]');
  if (epPlay) {
    const it = catalogByKey.get(epPlay.dataset.play);
    if (it) {
      it.provider_episode = epPlay.dataset.epId;
      it.provider_episode_number = parseInt(epPlay.dataset.epN, 10) || 1;
      it.provider_season = parseInt(epPlay.dataset.epSeason, 10) || 1;
      openPlayer(it);
    }
    return;
  }
  const play = e.target.closest('[data-play]');
  if (play) { const it = catalogByKey.get(play.dataset.play); if (it) openPlayer(it); return; }
  const watch = e.target.closest('[data-watch]');
  if (watch) {
    const it = catalogByKey.get(watch.dataset.watch); if (!it) return;
    const added = toggleList('watchlist', it);
    toast(added ? '«' + it.title + '» agregado a Ver después' : '«' + it.title + '» quitado de Ver después');
    if (detailItem) { renderDetailActions(); homeDirty = true; }
    else if (currentView === 'home') { setHero(heroIdx); renderHome(); }
    if (currentView === 'list' && !detailItem) renderList();
    return;
  }
  const fav = e.target.closest('[data-fav]');
  if (fav) {
    const it = catalogByKey.get(fav.dataset.fav); if (!it) return;
    const added = toggleList('favorites', it);
    toast(added ? '«' + it.title + '» en tus favoritos ♥' : '«' + it.title + '» fuera de favoritos');
    if (detailItem) { renderDetailActions(); homeDirty = true; }
    else if (currentView === 'home') { setHero(heroIdx); renderHome(); }
    if (currentView === 'list' && !detailItem) renderList();
    return;
  }
  const tr = e.target.closest('[data-trailer]');
  if (tr) { const it = catalogByKey.get(tr.dataset.trailer); if (it) openTrailer(it); return; }
  if (e.target.closest('[data-close-trailer]')) { closeTrailer(); return; }
  const heroDot = e.target.closest('[data-hero]');
  if (heroDot) { setHero(parseInt(heroDot.dataset.hero, 10)); startHeroTimer(); return; }
  const sc = e.target.closest('[data-scroll]');
  if (sc) { const el = document.getElementById('row-' + sc.dataset.row); if (el) el.scrollBy({ left: parseInt(sc.dataset.scroll, 10) * Math.min(el.clientWidth * 0.85, 720), behavior: 'smooth' }); return; }
  const genre = e.target.closest('[data-genre]');
  if (genre) { catState.genre = genre.dataset.genre; renderCatalog(); return; }
  const tab = e.target.closest('[data-listtab]');
  if (tab) { listTab = tab.dataset.listtab; renderList(); return; }
  const star = e.target.closest('[data-star]');
  if (star && detailItem) {
    const k = keyOf(detailItem), n = parseInt(star.dataset.star, 10);
    if (Store.data.ratings[k] === n) delete Store.data.ratings[k]; else Store.data.ratings[k] = n;
    Store.save(); renderStars(); toast('Calificación guardada en este navegador');
    return;
  }
  if (e.target.closest('[data-open-profile]')) { renderProfileStats(); $('#drawer').classList.add('open'); $('#scrim').classList.add('open'); return; }
  if (e.target.closest('[data-close-profile]') || e.target.id === 'scrim') { $('#drawer').classList.remove('open'); $('#scrim').classList.remove('open'); return; }
  const category = e.target.closest('[data-category-url]');
  if (category) {
    e.preventDefault();
    catState.view = 'category';
    catState.categoryUrl = category.dataset.categoryUrl || '';
    catState.categoryName = category.dataset.categoryName || 'Sección';
    catState.genre = 'all';
    catState.query = '';
    $('#fType').value = 'all';
    $('#fYear').value = 'all';
    $('#fSort').value = 'popularity';
    $$('[data-nav]').forEach(b => b.classList.remove('active'));
    $('#view-home').hidden = true;
    $('#view-list').hidden = true;
    $('#view-tv').hidden = true;
    $('#view-settings').hidden = true;
    $('#view-catalog').hidden = false;
    if (typeof TV !== 'undefined') TV.stop();
    currentView = 'category';
    stopHeroTimer();
    window.scrollTo({ top: 0 });
    renderCatalog();
    return;
  }
  if (e.target.closest('[data-retry-catalog]')) { reloadCatalog(true); return; }
  if (e.target.closest('[data-close-detail]')) { closeDetail(); return; }
  if (e.target.closest('[data-close-player]')) { closePlayer(); return; }
});
$$('.overlay').forEach(ov => ov.addEventListener('click', e => {
  if (e.target !== ov) return;
  if (ov.id === 'detailOverlay') closeDetail();
  if (ov.id === 'playerOverlay') closePlayer();
  if (ov.id === 'trailerOverlay') closeTrailer();
  if (ov.id === 'profileEditor' && typeof Profiles !== 'undefined') Profiles.closeEditor();
}));
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if ($('#trailerOverlay').classList.contains('open')) closeTrailer();
    else if ($('#playerOverlay').classList.contains('open')) closePlayer();
    else if ($('#detailOverlay').classList.contains('open')) closeDetail();
    else if ($('#profileEditor').classList.contains('open') && typeof Profiles !== 'undefined') Profiles.closeEditor();
    $('#drawer').classList.remove('open'); $('#scrim').classList.remove('open');
  }
});

let searchDebounce = null;
/** Ejecuta una búsqueda real contra el provider y muestra los resultados. */
function runSearch(value) {
  const q = String(value || '').trim();
  if (!q) { if (currentView === 'search') showView('home'); return; }
  catState.view = 'search';
  catState.query = q;
  catState.genre = 'all';
  catState.categoryUrl = '';
  catState.categoryName = '';
  $('#fType').value = 'all';
  $('#fYear').value = 'all';
  $('#fSort').value = 'popularity';
  $$('[data-nav]').forEach(b => b.classList.remove('active'));
  $('#view-home').hidden = true;
  $('#view-list').hidden = true;
  $('#view-tv').hidden = true;
  $('#view-settings').hidden = true;
  $('#view-catalog').hidden = false;
  if (typeof TV !== 'undefined') TV.stop();
  currentView = 'search';
  stopHeroTimer();
  renderCatalog();
}
$('#searchInput').addEventListener('input', e => {
  clearTimeout(searchDebounce);
  const q = e.target.value;
  searchDebounce = setTimeout(() => runSearch(q), 400);
});
$('#searchInput').addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  clearTimeout(searchDebounce);
  e.preventDefault();
  runSearch(e.target.value);
});
['fType', 'fYear', 'fSort'].forEach(id => $('#' + id).addEventListener('change', applyCatalogFilters));

/** Borra TODOS los datos locales de Dflix (cuenta, perfiles, listas e historial) y vuelve a la pantalla de perfiles. */
function wipeAll() {
  Store.wipe();
  DflixTMDB.configure({ source: 'provider', language: 'es-MX', provider: currentProviderName() });
  detailClientCache.clear();
  genreClientCache.clear();
  collectionClientCache.clear();
  PROVIDER_GENRES = [];
  providerGenresLoaded = false;
  renderProfileStats();
  if (typeof Notify !== 'undefined') { Notify.render(); Notify.renderPerm(); }
  $('#drawer').classList.remove('open'); $('#scrim').classList.remove('open');
  reloadCatalog(false);
  toast('Datos locales borrados: se creó un perfil nuevo desde cero');
  if (typeof Profiles !== 'undefined') Profiles.showPicker();
}
$('#wipeBtn').addEventListener('click', wipeAll);

/* Parallax del héroe: el fondo se mueve más lento que el scroll, el
   texto un poco menos y el panel de episodios a otro ritmo, para dar
   profundidad. Solo trabaja mientras el héroe está en pantalla, con
   requestAnimationFrame, y se apaga con movimiento reducido. */
let heroParallaxTicking = false;
/** Mueve el fondo y el texto del héroe a distinta velocidad al hacer scroll (efecto parallax). */
function updateHeroParallax() {
  heroParallaxTicking = false;
  const hero = $('#hero'); if (!hero || currentView !== 'home') return;
  const y = window.scrollY || 0;
  const h = hero.offsetHeight || window.innerHeight || 1;
  const bg = $('#heroBg');
  if (y > h) { if (bg) bg.style.transform = 'translate3d(0,' + (h * 0.36).toFixed(1) + 'px,0)'; return; }
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    if (bg) bg.style.transform = '';
    const b0 = hero.querySelector('.hero-body'); if (b0) { b0.style.transform = ''; b0.style.opacity = ''; }
    return;
  }
  if (bg) bg.style.transform = 'translate3d(0,' + (y * 0.36).toFixed(1) + 'px,0)';
  const body = hero.querySelector('.hero-body');
  if (body) { body.style.transform = 'translate3d(0,' + (y * 0.14).toFixed(1) + 'px,0)'; body.style.opacity = String(Math.max(0.2, 1 - (y / h) * 0.6)); }
  const panel = $('#epPanel');
  if (panel) panel.style.transform = 'translate3d(0,' + (y * 0.22).toFixed(1) + 'px,0)';
  const shade = hero.querySelector('.hero-shade');
  if (shade) shade.style.opacity = String(Math.min(1, 0.92 + (y / h) * 0.08));
}
/** Pide un fotograma de animación para actualizar el parallax del héroe (para no hacerlo en cada píxel de scroll). */
function requestHeroParallax() { if (!heroParallaxTicking) { heroParallaxTicking = true; requestAnimationFrame(updateHeroParallax); } }
window.addEventListener('scroll', () => { const on = window.scrollY > 24; $('#topbar').classList.toggle('solid', on); $('#topbar').classList.toggle('scrolled', on); requestHeroParallax(); }, { passive: true });
window.addEventListener('resize', requestHeroParallax, { passive: true });
$('#hero').addEventListener('mouseenter', stopHeroTimer);
$('#hero').addEventListener('mouseleave', () => { if (currentView === 'home') startHeroTimer(); });
/* Carrusel del héroe: avanza solo cada cierto tiempo (sin flechas); también responde al deslizamiento táctil */
let touchX = null;
$('#hero').addEventListener('touchstart', e => { touchX = e.changedTouches[0].clientX; }, { passive: true });
$('#hero').addEventListener('touchend', e => {
  if (touchX == null) return;
  const dx = e.changedTouches[0].clientX - touchX; touchX = null;
  if (Math.abs(dx) > 48) { setHero(heroIdx + (dx < 0 ? 1 : -1)); startHeroTimer(); }
}, { passive: true });
/* Carrusel de DFlix Original: flechas que desplazan las tarjetas */
const origPrevEl = $('#origPrev'), origNextEl = $('#origNext');
function scrollOrig(dir) { const el = $('#origCards'); if (el) el.scrollBy({ left: dir * Math.min(el.clientWidth * 0.85, 640), behavior: 'smooth' }); }
if (origPrevEl) origPrevEl.addEventListener('click', () => scrollOrig(-1));
if (origNextEl) origNextEl.addEventListener('click', () => scrollOrig(1));
/* ---------- Init ---------- */
/** Arranque de la app: usa únicamente el catálogo del provider (SSR o /api). */
(async function init() {
  // La única fuente del catálogo es el provider. TMDB solo enriquece
  // fichas, tráilers y clasificaciones en el servidor.
  try { await DflixTMDB.refreshServerStatus(); } catch (e) { /* sin TMDB */ }
  await normalizeProviderSelection();
  DflixTMDB.configure({ source: 'provider', language: 'es-MX', provider: currentProviderName() });
  renderProfileStats();
  await reloadCatalog(false);
  // Ruta de detalle SSR (/titulo/:type/:id): el servidor ya incrustó
  // la ficha; se abre el modal con ella al cargar.
  if (window.__DFLIX_SSR__ && window.__DFLIX_SSR__.detail) {
    const d = window.__DFLIX_SSR__.detail;
    catalogByKey.set(keyOf(d), d);
    openDetail(d);
  }
  if (!Store.persistent) setTimeout(() => toast('Aviso: este navegador no permitió el almacenamiento local; tus datos durarán solo esta sesión.'), 1200);
})();
