/* =====================================================================
   Autor: Antonio Mirabal · Creado: 2026-11-24 · Migrado a Bun + Elysia: 2026-11-25
   LIBRERÍA DflixTMDB — MODO SERVIDOR (Bun + Elysia)
   Pequeña librería que enriquece las fichas del provider con datos
   de TMDB (tráiler, logo y clasificación por edad).
   - El catálogo y la búsqueda siempre vienen del provider.
   - TMDB se consulta a través de /api/tmdb (mismo origen). La clave
     TMDB_API_KEY vive SOLO en el .env del servidor y jamás llega al
     navegador: este archivo no la maneja ni la guarda.
   Uso:
     await DflixTMDB.refreshServerStatus(); // pregunta a /api/status si el servidor tiene clave
     const lista = await DflixTMDB.trending();
     const found = await DflixTMDB.search('duna');
     const trailer = await DflixTMDB.getTrailer(item);

   LOGOS — getLogo(item) devuelve la URL del logo oficial sin fondo
   del título (PNG transparente), en este orden:
     1. El logo guardado en el propio título (campo logo_path).
     2. La base de datos de imágenes de TMDB (/movie|tv/{id}/images):
        se pide la lista completa de logos y se elige el mejor,
        prefiriendo el de español, luego el de inglés y luego el
        neutro (sin idioma), por votación y tamaño.
   Si no hay logo en ningún lado devuelve null y la interfaz muestra
   el nombre en texto, con la tipografía de siempre.

   CLASIFICACIÓN POR EDAD — getRating(item) devuelve la clasificación
   del título ({ rating, country }), en este orden:
     1. La guardada en el propio título (campo rating del catálogo).
     2. La de TMDB en vivo: películas con /movie/{id}/release_dates y
        series/anime con /tv/{id}/content_ratings, prefiriendo la de
        México (MX) y, si ese país no trae ninguna, la de EE. UU. (US).
   Si ningún lado la trae, devuelve null («sin clasificación»): el
   filtro por edad de los perfiles solo oculta títulos con una
   clasificación conocida mayor que el límite del perfil, y el aviso
   del reproductor solo se muestra cuando hay clasificación.

   TRÁILERS — getTrailer(item) resuelve en este orden:
     1. El tráiler enlazado en el propio título (catálogo de prueba).
     2. Los videos de TMDB (/movie|tv/{id}/videos): primero en el idioma
        configurado (es-MX) y, si ahí no hay ninguno, en inglés (en-US),
        que es donde TMDB guarda la mayoría de los tráilers.
     3. Si ni así hay tráiler, devuelve un respaldo de búsqueda en
        YouTube ("título + año + official trailer") para que el título
        nunca se quede sin tráiler.
   ===================================================================== */
const DflixTMDB = (() => {
  // Mismo origen: el servidor (src/index.ts) hace de proxy a TMDB y
  // añade la clave. El navegador nunca habla con api.themoviedb.org.
  const API_BASE = '/api/tmdb';
  const IMG_BASE = 'https://image.tmdb.org/t/p/';
  const GENRES = {28:'Acción',12:'Aventura',16:'Animación',35:'Comedia',80:'Crimen',99:'Documental',18:'Drama',10751:'Familia',14:'Fantasía',36:'Historia',27:'Terror',10402:'Música',9648:'Misterio',10749:'Romance',878:'Ciencia ficción',53:'Suspenso',10752:'Bélica',37:'Western',10759:'Acción y aventura',10762:'Infantil',10763:'Noticias',10764:'Reality',10765:'Sci-Fi y fantasía',10766:'Telenovela',10767:'Talk show',10768:'Guerra y política'};
  const state = { language: 'es-MX', source: 'provider', liveCache: null, categories: [], serverKey: null, provider: '' };
  const trailerCache = new Map();
  const logoCache = new Map();
  const ratingCache = new Map();
  const searchCache = new Map();

  /** id numérico de TMDB del título, si la ficha lo trae enriquecido. */
  function tmdbIdOf(item) {
    const raw = item && (item.tmdb_id != null ? item.tmdb_id : (typeof item.id === 'number' ? item.id : null));
    const id = Number(raw);
    return Number.isFinite(id) && id > 0 ? id : null;
  }

  function configure(opts) {
    if (!opts) return;
    // La API key ya no se usa en el navegador: vive en el .env del
    // servidor. Se acepta el parámetro solo por compatibilidad con
    // llamadas viejas; se ignora siempre.
    if (opts.serverKey !== undefined) state.serverKey = !!opts.serverKey;
    if (opts.language) state.language = opts.language;
    if (opts.provider) state.provider = String(opts.provider);
    // El catálogo siempre viene del provider; TMDB solo enriquece datos.
    state.source = 'provider';
    state.liveCache = null;
    state.categories = [];
    trailerCache.clear();
    logoCache.clear();
    ratingCache.clear();
    searchCache.clear();
  }
  function getConfig() { return { source: state.source, hasKey: state.serverKey === true, language: state.language, provider: state.provider }; }
  function getCategories() { return Array.isArray(state.categories) ? state.categories : []; }

  /* Pregunta al servidor si tiene clave de TMDB (/api/status) y lo
     guarda en state.serverKey (true/false). Si no hay clave, los
     enriquecidos de TMDB se omiten sin afectar al catálogo. */
  async function refreshServerStatus() {
    try {
      const res = await fetch('/api/status');
      if (!res.ok) return false;
      const data = await res.json();
      state.serverKey = !!data.tmdbConfigured;
      return state.serverKey;
    } catch (e) { return false; }
  }

  function normalize(item) {
    const type = item.media_type === 'tv' ? 'tv' : (item.media_type === 'movie' ? 'movie' : (item.first_air_date ? 'tv' : 'movie'));
    const isAnime = (item.genre_ids || []).includes(16) && item.original_language === 'ja';
    const date = item.release_date || item.first_air_date || '';
    return {
      id: item.id,
      adult: !!item.adult,
      rating: item.rating || null,
      rating_country: item.rating_country || null,
      media_type: isAnime ? 'anime' : type,
      title: item.title || item.name || 'Sin título',
      original_title: item.original_title || item.original_name || '',
      year: date ? parseInt(date.slice(0, 4), 10) : null,
      release_date: date,
      overview: item.overview || 'Sin sinopsis disponible.',
      tagline: '',
      genres: (item.genre_ids || []).map(id => GENRES[id]).filter(Boolean),
      vote_average: item.vote_average ? Math.round(item.vote_average * 10) / 10 : 0,
      vote_count: item.vote_count || 0,
      popularity: item.popularity || 0,
      runtime: null, seasons: null, episodes: null,
      poster_path: item.poster_path ? IMG_BASE + 'w500' + item.poster_path : null,
      backdrop_path: item.backdrop_path ? IMG_BASE + 'w1280' + item.backdrop_path : null,
      cast: [],
      logo_path: item.logo_path || null,
      trailer: (item.trailer && item.trailer.youtube_id) ? item.trailer : null,
      featured: false,
      fromTMDB: true
    };
  }

  async function request(path, params) {
    const qs = new URLSearchParams(Object.assign({ language: state.language, include_adult: 'false' }, params || {}));
    const res = await fetch(API_BASE + path + '?' + qs.toString());
    if (!res.ok) {
      let msg = 'El servidor respondió con error ' + res.status + '.';
      try { const body = await res.json(); if (body && body.error) msg = body.error; } catch (e) {}
      throw new Error(msg);
    }
    return res.json();
  }

  async function trending() {
    if (state.liveCache) return state.liveCache;
    const url = state.provider
      ? '/api/trending?provider=' + encodeURIComponent(state.provider)
      : '/api/trending';
    const res = await fetch(url);
    if (!res.ok) throw new Error('No se pudo cargar el catálogo.');
    const data = await res.json();
    state.liveCache = Array.isArray(data.results) ? data.results : [];
    state.categories = Array.isArray(data.categories) ? data.categories : [];
    return state.liveCache;
  }

  async function search(query) {
    const q = (query || '').trim();
    if (!q) return trending();
    // Caché corta en el navegador: cambiar tipo/año no repite la
    // búsqueda del provider mientras el usuario ajusta filtros.
    const cacheKey = (state.provider || 'default') + ':' + q.toLowerCase();
    const hit = searchCache.get(cacheKey);
    if (hit && Date.now() - hit.at < 60_000) return hit.data;
    const providerParam = state.provider ? '&provider=' + encodeURIComponent(state.provider) : '';
    const res = await fetch('/api/search?q=' + encodeURIComponent(q) + '&page=1' + providerParam);
    if (!res.ok) throw new Error('La búsqueda del catálogo falló.');
    const data = await res.json();
    const results = Array.isArray(data.results) ? data.results : [];
    searchCache.set(cacheKey, { data: results, at: Date.now() });
    return results;
  }

  async function discover(opts) {
    const o = opts || {};
    let items = await trending();
    if (o.type && o.type !== 'all') items = items.filter(x => x.media_type === o.type);
    if (o.genre && o.genre !== 'all') items = items.filter(x => x.genres.includes(o.genre));
    if (o.year && o.year !== 'all') items = items.filter(x => x.year === parseInt(o.year, 10));
    return items;
  }

  async function testConnection() {
    const data = await request('/configuration', {});
    return !!(data && data.images);
  }

  /* ------------------------- Tráilers ------------------------- */
  function trailerQuery(item) {
    const base = (item.original_title && item.original_title !== item.title) ? item.original_title : (item.title || '');
    return (base + (item.year ? ' ' + item.year : '') + ' official trailer').trim();
  }
  function youtubeSearchUrl(item, query) {
    return 'https://www.youtube.com/results?search_query=' + encodeURIComponent(query || trailerQuery(item));
  }
  function trailerResult(fields) {
    const id = fields.youtube_id;
    return {
      kind: id ? 'youtube' : 'search',
      youtube_id: id || null,
      name: fields.name || '',
      channel: fields.channel || '',
      source: fields.source,
      watch_url: id ? 'https://www.youtube.com/watch?v=' + id : fields.search_url,
      embed_url: id ? 'https://www.youtube-nocookie.com/embed/' + id + '?rel=0' : null,
      search_url: fields.search_url
    };
  }
  // Elige el mejor video de la lista de TMDB: solo YouTube, tráiler antes
  // que teaser o clip, oficial antes que no oficial, y el más grande.
  function pickTrailer(results) {
    const score = v => {
      let s = 0;
      if (v.type === 'Trailer') s += 100; else if (v.type === 'Teaser') s += 60; else if (v.type === 'Clip') s += 20; else return -1;
      if (v.official) s += 40;
      if (/official/i.test(v.name || '')) s += 10;
      if (v.size) s += Math.min(v.size, 2160) / 1000;
      return s;
    };
    const candidates = (results || []).filter(v => v.site === 'YouTube' && v.key);
    if (!candidates.length) return null;
    candidates.sort((a, b) => score(b) - score(a));
    return score(candidates[0]) < 0 ? null : candidates[0];
  }
  function episodicItem(item) {
    if (!item) return false;
    if (item.media_type === 'tv') return true;
    if (/^xuper:s:/i.test(String(item.provider_id || ''))) return true;
    if (/^xuper:m:/i.test(String(item.provider_id || ''))) return false;
    if (item.media_type !== 'anime') return false;
    return (Number(item.seasons) || 0) > 0 ||
      (Array.isArray(item.provider_seasons) && item.provider_seasons.length > 0) ||
      (Number(item.episodes) || 0) > 1;
  }
  async function fetchTmdbTrailer(item) {
    const type = episodicItem(item) ? 'tv' : 'movie';
    const langs = state.language === 'en-US' ? ['en-US'] : [state.language, 'en-US'];
    for (const lang of langs) {
      const data = await request('/' + type + '/' + item.id + '/videos', { language: lang });
      const picked = pickTrailer(data.results);
      if (picked) {
        return trailerResult({
          youtube_id: picked.key,
          name: picked.name || 'Tráiler',
          source: 'tmdb',
          search_url: youtubeSearchUrl(item)
        });
      }
    }
    return null;
  }
  /** Busca un tráiler real en YouTube desde el servidor (último respaldo). */
  async function fetchYoutubeFallback(item) {
    try {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 10000) : null;
      const response = await fetch('/api/youtube/trailer?q=' + encodeURIComponent(trailerQuery(item)), {
        headers: { accept: 'application/json' },
        signal: controller ? controller.signal : undefined
      });
      if (timer) clearTimeout(timer);
      if (!response.ok) return null;
      const data = await response.json();
      const found = data && data.trailer;
      if (!found || !found.youtube_id) return null;
      return trailerResult({
        youtube_id: found.youtube_id,
        name: found.name || 'Tráiler',
        channel: found.channel || '',
        source: 'youtube',
        search_url: youtubeSearchUrl(item)
      });
    } catch (e) {
      return null;
    }
  }
  async function getTrailer(item) {
    if (!item || item.id == null) return null;
    const tmdbId = tmdbIdOf(item);
    const cacheKey = item.media_type + ':' + (tmdbId || item.id);
    if (trailerCache.has(cacheKey)) return trailerCache.get(cacheKey);
    let result = null;
    // 1) TMDB manda: es el tráiler que se reproduce de fondo.
    if (tmdbId && state.serverKey !== false) {
      try { result = await fetchTmdbTrailer({ ...item, id: tmdbId }); } catch (e) { result = null; }
    }
    // 2) Si TMDB no tiene, se usa el tráiler enlazado por XuperTV.
    if (!result && item.trailer && item.trailer.youtube_id) {
      result = trailerResult({
        youtube_id: item.trailer.youtube_id,
        name: item.trailer.name || 'Tráiler oficial',
        channel: item.trailer.channel || '',
        source: 'provider',
        search_url: youtubeSearchUrl(item)
      });
    }
    // 3) Último recurso: búsqueda real en YouTube (vía servidor).
    if (!result) result = await fetchYoutubeFallback(item);
    // 4) Si ni YouTube responde, queda el enlace de búsqueda.
    if (!result) {
      result = trailerResult({ source: 'youtube-search', search_url: youtubeSearchUrl(item) });
    }
    trailerCache.set(cacheKey, result);
    return result;
  }

  /* ------------------------- Logos sin fondo ------------------------- */
  // Elige el mejor logo de la lista de TMDB: solo PNG (transparente),
  // primero en español, luego en inglés, luego sin idioma; dentro del
  // mismo idioma manda la votación de la comunidad y el tamaño.
  function pickLogo(logos) {
    const list = (logos || []).filter(l => l.file_path && /\.png$/i.test(l.file_path));
    if (!list.length) return null;
    const langRank = l => l.iso_639_1 === 'es' ? 0 : (l.iso_639_1 === 'en' ? 1 : (l.iso_639_1 == null ? 2 : 3));
    list.sort((a, b) =>
      langRank(a) - langRank(b) ||
      (b.vote_average || 0) - (a.vote_average || 0) ||
      (b.vote_count || 0) - (a.vote_count || 0) ||
      (b.width || 0) - (a.width || 0));
    return list[0];
  }
  async function getLogo(item) {
    if (!item || item.id == null) return null;
    // 1) Logo guardado en la propia ficha.
    if (item.logo_path) return item.logo_path;
    const tmdbId = tmdbIdOf(item);
    const cacheKey = item.media_type + ':' + (tmdbId || item.id);
    if (logoCache.has(cacheKey)) return logoCache.get(cacheKey);
    let url = null;
    // 2) Base de imágenes de TMDB para fichas enriquecidas.
    if (tmdbId && state.serverKey !== false) {
      try {
        const type = episodicItem(item) ? 'tv' : 'movie';
        const data = await request('/' + type + '/' + tmdbId + '/images', { include_image_language: 'es,en,null' });
        const picked = pickLogo(data.logos);
        if (picked) url = IMG_BASE + 'w500' + picked.file_path;
      } catch (e) { url = null; }
    }
    logoCache.set(cacheKey, url);
    return url;
  }

  /* ------------------- Clasificación por edad ------------------- */
  // Películas: /release_dates trae una entrada por país, cada una con
  // sus fechas y su «certification». Se prefiere la de México y, en su
  // defecto, la de EE. UU.; dentro del país, la de cine (type 3) si
  // existe, y si no la primera certificación no vacía.
  function pickMovieRating(results) {
    const byCountry = c => (results || []).find(r => r.iso_3166_1 === c);
    for (const country of ['MX', 'US']) {
      const entry = byCountry(country);
      if (!entry || !entry.release_dates) continue;
      const withCert = entry.release_dates.filter(d => d.certification && String(d.certification).trim());
      if (!withCert.length) continue;
      const theatrical = withCert.find(d => d.type === 3);
      return { rating: String((theatrical || withCert[0]).certification).trim(), country };
    }
    return null;
  }
  // Series y anime: /content_ratings trae { iso_3166_1, rating } por país.
  function pickTvRating(results) {
    for (const country of ['MX', 'US']) {
      const entry = (results || []).find(r => r.iso_3166_1 === country && r.rating && String(r.rating).trim());
      if (entry) return { rating: String(entry.rating).trim(), country };
    }
    return null;
  }
  async function getRating(item) {
    if (!item || item.id == null) return null;
    // 1) Clasificación guardada en la propia ficha.
    if (item.rating) return { rating: item.rating, country: item.rating_country || (episodicItem(item) ? null : 'MX') };
    const tmdbId = tmdbIdOf(item);
    const cacheKey = item.media_type + ':' + (tmdbId || item.id);
    if (ratingCache.has(cacheKey)) return ratingCache.get(cacheKey);
    let result = null;
    // 2) TMDB para fichas enriquecidas: México primero, EE. UU. después.
    if (tmdbId && state.serverKey !== false) {
      try {
        if (episodicItem(item)) {
          const data = await request('/tv/' + tmdbId + '/content_ratings', {});
          result = pickTvRating(data.results);
        } else {
          const data = await request('/movie/' + tmdbId + '/release_dates', {});
          result = pickMovieRating(data.results);
        }
      } catch (e) { result = null; }
    }
    ratingCache.set(cacheKey, result);
    return result;
  }

  return { configure, getConfig, getCategories, refreshServerStatus, trending, search, discover, testConnection, getTrailer, getLogo, getRating, trailerQuery, youtubeSearchUrl, GENRES };
})();
