/* =====================================================================
   Autor: Antonio Mirabal · Creado: 2026-11-24 · Migrado a Bun + Elysia: 2026-11-25
   REPRODUCTOR — Video.js con controles estilo Netflix / Dflix
   ---------------------------------------------------------------------
   El motor es Video.js local (public/vendor/videojs), con HLS
   adaptativo (VHS) para gastar solo el ancho de banda necesario,
   MP4 directo, PiP y pantalla completa. Los controles son propios
   (HTML/CSS en ui/videojs.css), con la piel de Dflix: acento menta,
   superficies redondeadas y desenfoque ligero, como el reproductor
   de Netflix pero más moderno.

   Fuentes de video: el reproductor usa únicamente los servidores y
   enlaces reales del título. Si el provider no entrega una fuente
   reproducible, se muestra un aviso claro: no se inventan enlaces ni
   se reproduce una señal ajena.

   El avance se guarda como porcentaje en el Store del perfil activo,
   igual que antes: «Seguir viendo» y el botón «Continuar» funcionan
   con la posición real del video.

   Miniaturas de la barra de progreso: al pasar el cursor o arrastrar
   la barra, encima aparece una tarjeta con la imagen de ese momento y
   su tiempo, como en Netflix. Si el título trae sus propias
   miniaturas en el catálogo (campo `seek_thumbs`: lista de imágenes
   en orden, una por tramo, o de objetos { t: segundos, src }), se
   usan esas. Si no, se captura el fotograma real con un <video>
   oculto que carga la misma fuente y se pinta en un canvas; si la
   fuente no permite capturar (CORS), se muestra el fondo del título.
   El video oculto se crea solo la primera vez que tocas la barra,
   para no gastar datos de más.

   Aviso de clasificación: al empezar la reproducción (y al pasar al
   siguiente episodio) aparece arriba a la izquierda, estilo Netflix,
   la clasificación por edad del título con su edad mínima, y se
   desvanece solo a los 6 segundos. La clasificación sale del propio
   título o de TMDB (ver rating.js y DflixTMDB.getRating); si el
   título no tiene ninguna, el aviso no se muestra.
   ===================================================================== */
const DflixPlayer = (() => {
  const SVG = {
    play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z"/></svg>',
    pause: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z"/></svg>',
    back10: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6.5 9.5 11 14"/><path d="M6.5 9.5H15a5 5 0 0 1 0 10h-3.5"/></svg>',
    fwd10: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m13 5 4.5 4.5L13 14"/><path d="M17.5 9.5H9a5 5 0 0 0 0 10h3.5"/></svg>',
    volOn: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 9v6h4l5 4.5v-15L8 9H4z"/><path d="M16 9a4.2 4.2 0 0 1 0 6M18.4 6.6a8 8 0 0 1 0 10.8" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>',
    volOff: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 9v6h4l5 4.5v-15L8 9H4z"/><path d="m16.5 9.5 5 5m0-5-5 5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>',
    cast: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="14" rx="2"/><path d="M3 14.5A6.5 6.5 0 0 1 9.5 21M3 18a3 3 0 0 1 3 3"/><circle cx="4" cy="20" r="1" fill="currentColor" stroke="none"/></svg>'
  };
  const el = id => document.getElementById(id);
  let player = null, isOpen = false, fallback = false, errShown = false;
  let item = null, epIndex = 0, hideTimer = null, lastSave = 0, resumePct = null;
  let ratingTimer = null, ratingFadeTimer = null;
  let scrubbing = false, clickTimer = null, lastVol = 1, lastSeekRatio = 0;
  let sourceRetries = 0;
  /* Modo compatible H.264: algunas fuentes de XuperTV llegan en HEVC y
     el navegador reproduce el audio pero no la imagen. */
  let currentMeta = null, playbackOffset = 0;
  let compatTried = false, compatRunning = false, compatTimer = null, compatChecks = 0;
  let hevcHls = null;
  let transcodeToken = null;
  /* Origen del backend de vídeo (VPS) cuando la sesión vive fuera de este
     origen. Con el backend en local es null y todo sigue same-origin. */
  let transcodeOrigin = null;
  /** Origen de una URL de sesión si es distinto al de esta página. */
  function transcodeUrlOrigin(url) {
    try {
      const origin = new URL(String(url || ''), location.href).origin;
      return origin && origin !== location.origin ? origin : null;
    } catch (e) {
      return null;
    }
  }
  /** Registra una sesión de transcode y de dónde se sirve. */
  function setTranscodeSession(url) {
    transcodeToken = transcodeTokenOf(url);
    transcodeOrigin = transcodeToken ? transcodeUrlOrigin(url) : null;
  }
  let openSeq = 0;
  /* Búsqueda en la barra: punto elegido mientras se prepara una nueva
     sesión de ffmpeg para saltos fuera del tramo ya generado. Si llegan
     varios saltos seguidos, solo se atiende el último (seekQueued). */
  let seekTarget = null, seekSession = 0;
  let seekBusy = false, seekQueued = null, seekRun = 0;
  /* Cast / AirPlay: la API Remote Playback de Chrome/Edge y el selector
     nativo de AirPlay de Safari. */
  let castBound = false, castState = 'disconnected', castEl = null;
  /* Presencia para /dashboard: un latido cada 10 s mientras hay algo
     reproduciéndose. El servidor lo borra solo si deja de llegar. */
  let presenceId = null, presenceTimer = null, presenceSentAt = 0;
  /* Video.js puede disparar play/pause antes de actualizar player.paused();
     se guarda el estado del evento para que el dashboard no lo invierta. */
  let presenceState = 'paused';
  let panelStopping = false;
  /* Subtítulos: pista activa, preferencia guardada en este navegador y
     pistas remotas que hay que retirar al cambiar de episodio. */
  let subtitleItems = [], activeSubtitle = 'off';
  const SUBTITLE_PREF_KEY = 'dflix:subtitle-lang';
  const subtitleCueTracks = new WeakSet();

  /** Formatea segundos como tiempo de video («1:05:30» con horas o «4:32» sin ellas). */
  function fmtT(s) {
    if (!isFinite(s) || s == null) s = 0;
    s = Math.max(0, Math.round(s));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
    return h > 0 ? h + ':' + String(m).padStart(2, '0') + ':' + String(ss).padStart(2, '0') : m + ':' + String(ss).padStart(2, '0');
  }
  /** Devuelve el contenedor del reproductor (#npShell), donde viven los controles propios. */
  function shell() { return el('npShell'); }
  /** Devuelve el elemento <video> real que usa Video.js (o null si aún no existe). */
  function videoEl() { return player ? player.el().querySelector('video') : null; }
  /** Dice si el título que se está viendo es una serie o anime (tiene episodios). */
  function isSeries() { return item && (item.media_type === 'tv' || item.media_type === 'anime'); }
  /** Temporada que se está viendo (la primera si la ficha no la indica). */
  function currentSeason() {
    if (!item || !item.provider_seasons || !item.provider_seasons.length) return null;
    const seasons = item.provider_seasons.slice().sort((a, b) => a.number - b.number);
    return (item.provider_season ? seasons.find(s => s.number === item.provider_season) : null) || seasons[0];
  }
  /** Devuelve cuántos episodios tiene la lista actual (temporada si la hay). */
  function episodeLimit() {
    if (!item || !isSeries()) return 0;
    if (item.episodes_list && item.episodes_list.length) return item.episodes_list.length;
    const season = currentSeason();
    if (season) {
      const cached = item.provider_episodes && item.provider_episodes[season.number];
      const count = (cached && cached.length) || Number(season.episode_count) || 0;
      if (count) return count;
    }
    return item.episodes || (item.seasons ? item.seasons * 8 : 0);
  }
  /** Devuelve cuántos episodios tiene el título en el catálogo (o una estimación si no los trae). */
  function epTotal() {
    return episodeLimit();
  }
  /** Devuelve la etiqueta del episodio actual («Temporada 2 · Episodio 3 «Nombre»»). */
  function epLabel() {
    if (!isSeries()) return '';
    const unit = typeof seasonUnit === 'function' ? seasonUnit(item) : 'Temporada';
    if (item.episodes_list && item.episodes_list[epIndex]) {
      const ep = item.episodes_list[epIndex];
      return unit + ' ' + (item.episode_season || 1) + ' · Episodio ' + (epIndex + 1) + (ep.title ? ' «' + ep.title + '»' : '');
    }
    return unit + ' · Episodio ' + (epIndex + 1);
  }
  /** Pinta el título y el subtítulo (temporada/episodio o año y duración) en la barra superior del reproductor. */
  function renderTitle() {
    const t = el('npTitle'); if (!t || !item) return;
    const sub = isSeries() ? epLabel() : [item.year || '', typeof fmtRuntime === 'function' ? fmtRuntime(item) : ''].filter(Boolean).join(' · ');
    t.innerHTML = '<strong>' + esc(item.title) + '</strong>' + (sub ? ' <span>' + esc(sub) + '</span>' : '');
    const next = el('npNext');
    if (next) next.hidden = !(isSeries() && epIndex + 1 < episodeLimit());
  }
  /* ---------- Subtítulos ---------- */
  /** Normaliza el idioma que anuncia el provider (es, en, es-MX…). */
  function subtitleCode(subtitle) {
    const raw = String(subtitle && (subtitle.language || subtitle.label) || "")
      .trim().toLowerCase().replace(/_/g, "-");
    if (/^es(?:-|$)/.test(raw) || /spanish|español|espanol/.test(raw)) return "es";
    if (/^en(?:-|$)/.test(raw) || /english|inglés|ingles/.test(raw)) return "en";
    if (/^pt(?:-|$)/.test(raw) || /portugu/.test(raw)) return "pt";
    if (/^fr(?:-|$)/.test(raw) || /français|frances/.test(raw)) return "fr";
    if (/^de(?:-|$)/.test(raw) || /alemán|aleman/.test(raw)) return "de";
    if (/^it(?:-|$)/.test(raw) || /italiano/.test(raw)) return "it";
    if (/^ja(?:-|$)/.test(raw) || /japonés|japones/.test(raw)) return "ja";
    if (/^ko(?:-|$)/.test(raw) || /coreano/.test(raw)) return "ko";
    return raw.split("-")[0] || "und";
  }
  /** Nombre legible del idioma para el menú de ajustes. */
  function subtitleLanguageName(code) {
    return {
      es: "Español", en: "Inglés", pt: "Portugués", fr: "Francés",
      de: "Alemán", it: "Italiano", ja: "Japonés", ko: "Coreano",
      zh: "Chino", ru: "Ruso", ar: "Árabe", und: "Subtítulo",
    }[code] || String(code || "Subtítulo").toUpperCase();
  }
  /** Preferencia de subtítulos guardada en este navegador (off por defecto). */
  function subtitlePref() {
    try { return localStorage.getItem(SUBTITLE_PREF_KEY) || "off"; } catch (e) { return "off"; }
  }
  /** Quita las pistas de subtítulos anteriores al cambiar de episodio o cerrar. */
  function clearSubtitleTracks() {
    subtitleItems = [];
    activeSubtitle = "off";
    if (player && typeof player.removeRemoteTextTrack === "function") {
      try {
        const remote = player.remoteTextTracks();
        const stale = [];
        for (let i = 0; i < remote.length; i++) {
          const track = remote[i];
          if (track && (track.kind === "subtitles" || track.kind === "captions")) stale.push(track);
        }
        // El build local de Video.js no expone clearRemoteTextTracks();
        // se retiran una por una para no dejar pistas del episodio anterior.
        for (const track of stale) {
          try { player.removeRemoteTextTrack(track); } catch (e) {}
        }
      } catch (e) {}
    }
    updateSubtitleMenu();
    updateSubtitleText();
  }
  /** Pinta las opciones de subtítulos en el menú de ajustes. */
  function updateSubtitleMenu() {
    const box = el("npSubOptions"); if (!box) return;
    const rows = [
      '<button type="button" data-sub="off" class="' + (activeSubtitle === "off" ? "on" : "") + '">Desactivados</button>',
    ];
    for (const subtitle of subtitleItems) {
      rows.push(
        '<button type="button" data-sub="' + esc(subtitle.code) + '" class="' +
        (activeSubtitle === subtitle.code ? "on" : "") + '">' + esc(subtitle.label) + "</button>"
      );
    }
    if (!subtitleItems.length) {
      rows.push('<span class="np-sub-empty">Sin subtítulos disponibles</span>');
    }
    box.innerHTML = rows.join("");
  }
  /** Muestra el texto de los cues activos en el overlay propio (sin depender del CSS de Video.js). */
  function updateSubtitleText() {
    const box = el("npSubtitle"); if (!box) return;
    if (!player || activeSubtitle === "off") {
      box.hidden = true; box.textContent = "";
      return;
    }
    let text = "";
    try {
      const tracks = player.textTracks();
      for (let i = 0; i < tracks.length; i++) {
        const track = tracks[i];
        if (!track || track.mode !== "showing" || !track.activeCues) continue;
        for (let j = 0; j < track.activeCues.length; j++) {
          const line = String(track.activeCues[j] && track.activeCues[j].text || "")
            .replace(/<[^>]*>/g, "").replace(/\u00a0/g, " ").trim();
          if (line) text += (text ? "\n" : "") + line;
        }
      }
    } catch (e) {}
    if (text) { box.textContent = text; box.hidden = false; }
    else { box.textContent = ""; box.hidden = true; }
  }
  /** Activa una pista por idioma, o todas desactivadas, y guarda la preferencia. */
  function applySubtitleMode(code, persist) {
    const wanted = code || "off";
    let matched = wanted === "off";
    if (player) {
      try {
        const tracks = player.textTracks();
        for (let i = 0; i < tracks.length; i++) {
          const track = tracks[i];
          if (!track || (track.kind !== "subtitles" && track.kind !== "captions")) continue;
          const match = wanted !== "off" && String(track.language || "") === wanted;
          try { track.mode = match ? "showing" : "disabled"; } catch (e) {}
          if (match) matched = true;
        }
      } catch (e) {}
    }
    activeSubtitle = matched ? wanted : "off";
    if (persist) {
      try { localStorage.setItem(SUBTITLE_PREF_KEY, activeSubtitle); } catch (e) {}
    }
    updateSubtitleMenu();
    updateSubtitleText();
  }
  /** Conecta las pistas recién creadas para refrescar el texto al cambiar de cue. */
  function bindSubtitleCues() {
    if (!player) return;
    try {
      const tracks = player.textTracks();
      for (let i = 0; i < tracks.length; i++) {
        const track = tracks[i];
        if (!track || subtitleCueTracks.has(track)) continue;
        subtitleCueTracks.add(track);
        track.addEventListener("cuechange", updateSubtitleText);
      }
    } catch (e) {}
  }
  /** Añade al motor las pistas de subtítulos que trae el servidor. */
  function applySubtitles(list) {
    const wanted = subtitlePref();
    clearSubtitleTracks();
    if (!player || !Array.isArray(list)) return;
    const seen = new Set();
    for (const raw of list) {
      if (!raw || !raw.file) continue;
      const code = subtitleCode(raw);
      if (seen.has(code)) continue;
      seen.add(code);
      subtitleItems.push({ code, label: subtitleLanguageName(code), file: String(raw.file) });
      try {
        player.addRemoteTextTrack({
          kind: "subtitles",
          src: String(raw.file),
          srclang: code,
          label: subtitleLanguageName(code),
          default: false,
        }, false);
      } catch (e) {}
    }
    bindSubtitleCues();
    if (wanted !== "off" && subtitleItems.some((subtitle) => subtitle.code === wanted)) {
      applySubtitleMode(wanted, false);
    } else {
      applySubtitleMode("off", false);
    }
  }
  /* ---------- Aviso de clasificación (estilo Netflix) ---------- */
  /** Oculta el aviso de clasificación por edad del reproductor. */
  function hideRatingNotice() {
    clearTimeout(ratingTimer); clearTimeout(ratingFadeTimer);
    const box = el('npRating');
    if (box) { box.classList.remove('show'); box.hidden = true; }
  }
  /** Muestra el aviso de clasificación por edad (estilo Netflix) al empezar a ver algo; se desvanece solo a los 6 segundos. */
  function showRatingNotice() {
    const box = el('npRating'); if (!box || !item) return;
    hideRatingNotice();
    const current = item;
    const apply = r => {
      if (!isOpen || item !== current || !r || !r.rating) return;
      el('npRatingBadge').textContent = r.rating;
      el('npRatingTitle').textContent = current.title;
      el('npRatingDesc').textContent = (typeof Rating !== 'undefined' ? Rating.describe(r.rating) : 'Clasificación por edad') + (r.country ? ' · ' + r.country : '');
      box.hidden = false;
      void box.offsetWidth; // reinicia la transición de entrada
      box.classList.add('show');
      ratingTimer = setTimeout(() => {
        box.classList.remove('show');
        ratingFadeTimer = setTimeout(() => { box.hidden = true; }, 500);
      }, 6000);
    };
    if (typeof Rating !== 'undefined') Rating.resolve(current).then(apply).catch(() => {});
    else if (current.rating) apply({ rating: current.rating, country: current.rating_country || null });
  }

  /** Fuente directa incluida en la propia ficha (si existe). */
  function directSrcFor(it) {
    const url = it.video_url || it.stream_url;
    if (!url) throw new Error('Este título no tiene una fuente de video disponible.');
    return [{ src: url, type: /\.m3u8($|\?)/i.test(url) ? 'application/x-mpegURL' : 'video/mp4' }];
  }

  const providerSrcCache = new Map();
  const PROVIDER_CACHE_TTL = 90_000;

  /** Dice si un id de servidor pertenece a un canal en vivo (no se transcodifica). */
  function isLiveServer(id) {
    return /^xuper:l:/i.test(String(id || ""));
  }

  /**
   * Safari en iOS/iPadOS y macOS reproduce HLS+HEVC de forma nativa.
   * Los demás navegadores de Apple (Chrome/Firefox en Mac) no usan HLS
   * nativo, así que se dejan al camino MSE/remux.
   */
  function isAppleNativeHls() {
    try {
      const ua = String(navigator.userAgent || '');
      const platform = String(navigator.platform || '');
      const touchMac = platform === 'MacIntel' && Number(navigator.maxTouchPoints || 0) > 1;
      if (/iPad|iPhone|iPod/i.test(ua) || touchMac) return true;
      const mac = /Macintosh|Mac OS X/i.test(ua);
      if (!mac) return false;
      const safari = /Safari\//i.test(ua);
      const other = /Chrome\/|Chromium\/|CriOS\/|Edg\/|EdgA\/|OPR\/|Firefox\/|FxiOS\//i.test(ua);
      return safari && !other;
    } catch (e) {
      return false;
    }
  }

  /** true si el navegador puede decodificar HEVC con MSE (Firefox, Safari moderno, Chrome con códec del sistema…). */
  function canPlayHevcMse() {
    try {
      const MS = (typeof window !== 'undefined' && (window.ManagedMediaSource || window.MediaSource)) || null;
      if (!MS || !MS.isTypeSupported) return false;
      return MS.isTypeSupported('video/mp4; codecs="hvc1.1.6.L93.B0"')
        || MS.isTypeSupported('video/mp4; codecs="hev1.1.6.L93.B0"');
    } catch (e) {
      return false;
    }
  }

  /** hls.js 1.6+ es la primera build completa que demuxa HEVC dentro de MPEG-TS. */
  function hlsSupportsHevcTs() {
    try {
      if (typeof Hls === 'undefined' || !Hls.isSupported()) return false;
      const match = /^(\d+)\.(\d+)/.exec(String(Hls.version || ''));
      if (!match) return false;
      const major = Number(match[1]);
      const minor = Number(match[2]);
      return major > 1 || (major === 1 && minor >= 6);
    } catch (e) {
      return false;
    }
  }

  /** Número de pistas de audio anunciadas por el provider (0 si no hay dato). */
  function audioTrackCount(meta) {
    if (!meta) return 0;
    const explicit = Number(meta.audioCount);
    if (Number.isFinite(explicit) && explicit > 0) return explicit;
    if (Array.isArray(meta.audio)) return meta.audio.length;
    if (typeof meta.audio === 'string' && meta.audio.trim()) {
      return meta.audio.split(',').map((part) => part.trim()).filter(Boolean).length || 1;
    }
    return 0;
  }

  /**
   * hls.js elige el primer PID de audio del MPEG-TS y no permite cambiarlo.
   * El modo directo solo es seguro si el español es la primera pista (índice
   * 0), si no hay lista de idiomas o si el contenedor trae una sola pista.
   */
  function audioDirectSafe(meta) {
    const index = Number(meta && meta.audioIndex);
    if (Number.isFinite(index) && index > 0) return false;
    const count = audioTrackCount(meta);
    return !(count > 1 && Number.isFinite(index) && index < 0);
  }

  /**
   * Decide cómo reproducir un stream HEVC:
   *  - direct: la fuente ya es un manifiesto HLS (.m3u8); el navegador lo
   *    reproduce solo, sin servidor (Safari nativo, el resto Video.js/VHS).
   *  - copy-native: Apple (Safari/iOS). Apple exige HEVC en fMP4; solo se
   *    cambia el contenedor TS→fMP4, sin recodificar a H.264.
   *  - hevc-client: Android/Chrome/Firefox con MSE-HEVC. hls.js 1.6+
   *    demuxa el HEVC del TS y lo entrega al navegador sin ffmpeg ni caché.
   *  - remux: hay que elegir una pista de audio concreta; el servidor
   *    remuxea TS→fMP4 sin recodificar para conservar el español.
   *  - transcode: el navegador no decodifica HEVC; hay que convertir a H.264.
   */
  /** true si la fuente ya es un manifiesto HLS y no un TS crudo. */
  function isHlsMeta(meta) {
    if (!meta) return false;
    if (String(meta.type || '').toLowerCase() === 'application/x-mpegURL') return true;
    return /\.m3u8($|\?)/i.test(String(meta.src || meta.url || ''));
  }

  function compatMode(meta) {
    if (!meta || !meta.serverId || isLiveServer(meta.serverId)) return 'direct';
    // HLS directo: la fuente ya trae su manifiesto y el navegador la
    // reproduce sin tocar el servidor. Solo cuando el audio español es el
    // primero (o no hay varias pistas); si hay que elegir pista, se sigue
    // el camino de siempre para que el servidor escoja el español.
    if (isHlsMeta(meta) && audioDirectSafe(meta)) return 'direct';
    const codec = String(meta.codec || '').toUpperCase();
    if (!/H\.?265|HEVC/.test(codec)) return 'direct';
    if (isAppleNativeHls()) {
      // Safari reproduce HEVC fMP4 de forma nativa. Se usa el HLS nativo
      // pero sin fullscreen/controles nativos, para que la interfaz visible
      // siga siendo la de Video.js.
      return 'copy-native';
    }
    if (hlsSupportsHevcTs() && canPlayHevcMse()) {
      if (audioDirectSafe(meta)) return 'hevc-client';
      // El español no es el primer PID: hls.js no puede seleccionarlo.
      return 'remux';
    }
    return 'transcode';
  }

  /** true si el stream es HEVC de VOD (sin importar cómo se esté reproduciendo). */
  function isHevcMeta(meta) {
    if (!meta || isLiveServer(meta.serverId)) return false;
    return /H\.?265|HEVC/i.test(String(meta.codec || ''));
  }

  /** Carga un script una sola vez (con tiempo límite) para el motor local. */
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector('script[data-engine="' + src + '"]');
      if (existing) { resolve(); return; }
      const node = document.createElement('script');
      node.src = src;
      node.async = true;
      node.dataset.engine = src;
      const timer = setTimeout(() => {
        node.remove();
        reject(new Error('Tiempo de espera agotado al cargar ' + src));
      }, 12000);
      node.onload = () => { clearTimeout(timer); resolve(); };
      node.onerror = () => { clearTimeout(timer); node.remove(); reject(new Error('No se pudo cargar ' + src)); };
      document.head.appendChild(node);
    });
  }

  /** Recupera la ficha real del título cuando se pulsa Reproducir antes de que hidrate el detalle. */
  async function hydrateForPlayback(it) {
    if (!it || !it.provider || it.provider_hydrated) return;
    if (isLiveServer(it.provider_id)) return;
    const episodic = typeof providerIsEpisodic === 'function'
      ? providerIsEpisodic(it)
      : (it.media_type === 'tv' || it.media_type === 'anime');
    const kind = episodic ? 'tv' : 'movie';
    const url = '/api/provider/detail?provider=' + encodeURIComponent(it.provider) +
      '&kind=' + kind + '&id=' + encodeURIComponent(it.provider_id) +
      '&title=' + encodeURIComponent(it.title || '') +
      (it.year ? '&year=' + encodeURIComponent(it.year) : '');
    try {
      const res = await fetch(url);
      if (!res.ok) return;
      const data = await res.json();
      if (!data || !data.item) return;
      const keep = {
        id: it.id,
        media_type: it.media_type,
        provider: it.provider,
        provider_id: it.provider_id,
        featured: it.featured,
        provider_episode: it.provider_episode,
        provider_episode_number: it.provider_episode_number,
        provider_season: it.provider_season,
      };
      Object.assign(it, data.item, keep);
      it.provider_hydrated = true;
      if (typeof catalogByKey !== 'undefined' && catalogByKey instanceof Map) {
        catalogByKey.set(keyOf(it), it);
      }
    } catch (e) {
      // Sin ficha extra se sigue con lo que ya tenía la tarjeta.
    }
  }

  /**
   * Comprueba con HEAD que un enlace proxado responde. Sirve para saltar
   * servidores que el provider anuncia pero que ya devuelven 404 (el
   * episodio se borró del CDN) y probar el siguiente de la lista.
   * Solo se valida lo que pasa por el proxy (mismo origen); un MP4
   * externo sin cabeceras no se toca para no provocar errores de CORS.
   */
  async function sourceReachable(playback, hasProxy) {
    if (!hasProxy) return true;
    try {
      const res = await fetch(playback, { method: 'HEAD', cache: 'no-store' });
      return ![403, 404, 410, 451].includes(res.status);
    } catch (e) {
      return true;
    }
  }

  /** Pide al servidor los servidores y el vídeo de un título del provider. */
  async function providerSrcFor(it, epIndex) {
    const provider = it.provider;
    let id = it.provider_id;
    const episodic = typeof providerIsEpisodic === 'function'
      ? providerIsEpisodic(it)
      : (it.media_type === 'tv' || it.media_type === 'anime');
    let kind = episodic ? 'episode' : 'movie';
    let seasonNumber = it.provider_season || null;
    let episodeNumber = it.provider_episode_number || null;
    const live = isLiveServer(id);

    // Si el usuario pulsó Reproducir antes de que el detalle hidrate la
    // serie, el reproductor pide la ficha y sigue por su cuenta.
    if (!live) await hydrateForPlayback(it);

    if (kind === 'episode' && !live) {
      const seasons = (it.provider_seasons || []).slice().sort((a, b) => a.number - b.number);
      const season = seasonNumber
        ? seasons.find(s => s.number === seasonNumber)
        : seasons[0];
      if (!season) throw new Error('Este título no tiene temporadas disponibles.');

      it.provider_episodes = it.provider_episodes || {};
      let eps = it.provider_episodes[season.number];
      if (!eps || !eps.length) {
        const res = await fetch('/api/provider/episodes?provider=' + encodeURIComponent(provider) +
          '&seasonId=' + encodeURIComponent(season.id) +
          (it.tmdb_id ? '&tmdbId=' + encodeURIComponent(it.tmdb_id) : '') +
          '&season=' + encodeURIComponent(season.number));
        if (!res.ok) throw new Error('No se pudieron cargar los episodios.');
        const data = await res.json();
        eps = Array.isArray(data.results) ? data.results : [];
        it.provider_episodes[season.number] = eps;
        season.episode_count = eps.length;
      }
      if (!eps.length) throw new Error('Esta temporada no tiene episodios disponibles.');
      const idx = Math.max(0, Math.min(epIndex || 0, eps.length - 1));
      const ep = eps[idx];
      id = ep.id;
      episodeNumber = ep.n;
      seasonNumber = season.number;
      it.provider_episode = ep.id;
      it.provider_episode_number = ep.n;
      it.provider_season = season.number;
      // Si el capítulo trae su propia duración, la barra usa ese dato
      // exacto en vez de la duración media de la serie.
      it.episode_runtime = null;
      const rawRuntime = ep.runtimeMin != null ? ep.runtimeMin : ep.runtime;
      if (Number(rawRuntime) > 0) it.episode_runtime = Number(rawRuntime);
      else if (rawRuntime && /\d/.test(String(rawRuntime))) {
        const minutes = parseInt(String(rawRuntime), 10);
        if (minutes > 0) it.episode_runtime = minutes;
      }
    }

    const params = new URLSearchParams({
      id,
      kind,
      title: it.title || '',
      season: seasonNumber != null ? String(seasonNumber) : '',
      number: episodeNumber != null ? String(episodeNumber) : '',
      releaseDate: it.release_date || '',
    });
    const serversRes = await fetch('/api/providers/' + encodeURIComponent(provider) + '/servers?' + params.toString());
    if (!serversRes.ok) throw new Error('No se pudieron obtener los servidores.');
    const serversData = await serversRes.json();
    const servers = Array.isArray(serversData.results) ? serversData.results : [];

    for (const server of servers) {
      const q = new URLSearchParams({
        id: server.id || '',
        name: server.name || '',
        src: server.src || '',
        title: it.title || '',
        kind,
      });
      const videoRes = await fetch('/api/providers/' + encodeURIComponent(provider) + '/video?' + q.toString());
      if (!videoRes.ok) continue;
      const videoData = await videoRes.json();
      const video = videoData && videoData.video;
      const source = video && video.source;
      if (!source) continue;
      const type = String(video.type || '').toLowerCase();
      if (type === 'iframe' || type === 'torrent') continue;
      // El servidor devuelve `proxy` para HLS y para MP4 que exigen
      // Referer/Cookie. Es same-origin, así que el navegador no bloquea
      // el HLS por CORS ni pierde las cabeceras del CDN.
      const playback = video.proxy || source;
      if (!(await sourceReachable(playback, !!video.proxy))) continue;
      const isHls = type === 'hls' || /\.m3u8($|\?)/i.test(source);
      return [{
        src: playback,
        type: isHls ? 'application/x-mpegURL' : 'video/mp4',
        codec: video.codec || '',
        audio: video.audio || null,
        audioIndex: video.audioIndex == null ? null : Number(video.audioIndex),
        audioCount: video.audioCount == null ? null : Number(video.audioCount),
        serverId: server.id || '',
        provider: provider,
        startOffset: 0,
        duration: Number(video.duration) || 0,
        subtitles: Array.isArray(video.subtitles) ? video.subtitles : [],
      }];
    }
    throw new Error('No se encontró un servidor reproducible para este título.');
  }

  /** Devuelve las fuentes reales del título. */
  async function srcFor(it, epIndex) {
    if (it.provider) {
      const key = it.provider + ':' + (it.provider_id || '') + ':' + (it.provider_season || '') + ':' + (epIndex || 0);
      const cached = providerSrcCache.get(key);
      if (cached && Date.now() - cached.at < PROVIDER_CACHE_TTL) return cached.sources;
      if (cached) providerSrcCache.delete(key);
      const sources = await providerSrcFor(it, epIndex || 0);
      providerSrcCache.set(key, { at: Date.now(), sources });
      if (providerSrcCache.size > 60) {
        const first = providerSrcCache.keys().next().value;
        if (first) providerSrcCache.delete(first);
      }
      return sources;
    }
    return directSrcFor(it);
  }

  /** Borra la fuente cacheada del título abierto (tras un 410 o un error de media). */
  function invalidateSourceCache() {
    if (!item || !item.provider) return;
    const prefix = item.provider + ':' + (item.provider_id || '') + ':';
    for (const key of Array.from(providerSrcCache.keys())) {
      if (key.startsWith(prefix)) providerSrcCache.delete(key);
    }
  }

  /* ---------- Estado de reproducción / progreso ---------- */
  /** Duración real que reporta el elemento <video> o Video.js (0 si aún no hay metadatos). */
  function streamDurationSeconds() {
    if (!player) return 0;
    const fromPlayer = Number(player.duration());
    const video = videoEl();
    const fromVideo = video && isFinite(video.duration) ? Number(video.duration) : 0;
    const safePlayer = isFinite(fromPlayer) && fromPlayer > 0 ? fromPlayer : 0;
    return Math.max(safePlayer, fromVideo > 0 && isFinite(fromVideo) ? fromVideo : 0);
  }
  /**
   * Ventana realmente buscable del motor actual, en segundos absolutos.
   * Con la caché acotada, el HLS de ffmpeg es una ventana deslizante:
   * `duration` no sirve para saber si un punto ya está generado, pero
   * `seekable` sí marca el tramo disponible.
   */
  function seekWindowAbs() {
    const v = videoEl();
    if (!v || !v.seekable || !v.seekable.length) return null;
    try {
      const start = Number(v.seekable.start(0));
      const end = Number(v.seekable.end(v.seekable.length - 1));
      if (!isFinite(start) || !isFinite(end) || end <= start) return null;
      return { start: playbackOffset + start, end: playbackOffset + end };
    } catch (e) {
      return null;
    }
  }
  /** Duración conocida por la ficha (película o capítulo), en segundos. */
  function knownRuntimeSeconds() {
    if (!item) return 0;
    const episode = Number(item.episode_runtime) || 0;
    if (episode > 0) return episode * 60;
    return Number(item.runtime) ? Number(item.runtime) * 60 : 0;
  }
  /** Duración total para la barra: la ficha manda y el stream cubre lo que falte. */
  function progressDuration() {
    if (!player || !currentMeta) return 0;
    if (isLiveServer(currentMeta.serverId)) return 0;
    const streamTotal = playbackOffset + streamDurationSeconds();
    const runtime = knownRuntimeSeconds();
    const metaDuration = Number(currentMeta.duration) || 0;
    return Math.max(streamTotal, runtime, metaDuration);
  }
  /** true cuando el reproductor está mostrando un canal en directo. */
  function isLivePlayback() {
    return !!(currentMeta && isLiveServer(currentMeta.serverId));
  }
  /** Guarda el avance del video (porcentaje) en el perfil activo, para «Sigue viendo». */
  function saveProgress() {
    if (!player || !item) return;
    const dur = progressDuration();
    if (!dur || !isFinite(dur)) return;
    const cur = seekTarget != null ? seekTarget : playbackOffset + (player.currentTime() || 0);
    const pct = Math.max(0, Math.min(99.9, Math.round((cur / dur) * 1000) / 10));
    Store.data.progress[keyOf(item)] = pct;
    Store.save();
  }
  /** Pone el icono de reproducir o pausa en los dos botones (centro y barra) según el estado del video. */
  function syncPlayIcons() {
    const paused = !player || player.paused();
    const html = paused ? SVG.play : SVG.pause;
    const b1 = el('npPlayBtn'), b2 = el('npPlayBig');
    if (b1) b1.innerHTML = html;
    if (b2) b2.innerHTML = html;
  }
  /** Vuelve a mostrar los controles y programa que se escondan solos a los 2,6 s mientras se reproduce. */
  function poke() {
    const sh = shell(); if (!sh) return;
    sh.classList.remove('ui-hide');
    clearTimeout(hideTimer);
    if (player && !player.paused() && isOpen) {
      hideTimer = setTimeout(() => sh.classList.add('ui-hide'), 2600);
    }
  }
  /** Deja la barra a cero al abrir un título nuevo (evita ver el avance anterior). */
  function resetSeekUI() {
    seekRun++;
    seekSession++;
    seekTarget = null;
    seekBusy = false;
    seekQueued = null;
    const fill = el('npFill'), buf = el('npBuf'), cur = el('npCur'), rem = el('npRem'), seek = el('npSeek');
    if (fill) fill.style.width = '0%';
    if (buf) buf.style.width = '0%';
    if (cur) cur.textContent = '0:00';
    if (rem) rem.textContent = '-0:00';
    if (seek) { seek.setAttribute('aria-valuenow', '0'); seek.setAttribute('aria-valuetext', '0:00'); }
  }
  /** Actualiza la barra de progreso, el tiempo actual, el restante y la parte ya cargada (buffer). */
  function updateSeek() {
    if (!player || scrubbing) return;
    const fill = el('npFill'), curEl = el('npCur'), remEl = el('npRem'), seek = el('npSeek');
    if (!fill || !curEl || !remEl || !seek) return;
    const np = shell();
    if (np) np.classList.toggle('is-live', isLivePlayback());
    if (isLivePlayback()) {
      fill.style.width = '100%';
      const buf = el('npBuf'); if (buf) buf.style.width = '100%';
      curEl.textContent = 'EN VIVO';
      remEl.textContent = 'EN VIVO';
      seek.setAttribute('aria-valuenow', '100');
      seek.setAttribute('aria-valuetext', 'En vivo');
      return;
    }
    const dur = progressDuration();
    if (!dur || !isFinite(dur) || dur <= 0) return;
    const pending = seekTarget != null ? Math.max(0, Math.min(dur, seekTarget)) : null;
    const cur = pending != null ? pending : Math.max(0, playbackOffset + (player.currentTime() || 0));
    const pct = Math.max(0, Math.min(100, (cur / dur) * 100));
    fill.style.width = pct + '%';
    curEl.textContent = fmtT(cur);
    remEl.textContent = '-' + fmtT(Math.max(0, dur - cur));
    seek.setAttribute('aria-valuenow', String(Math.round(pct)));
    seek.setAttribute('aria-valuetext', fmtT(cur) + ' de ' + fmtT(dur));
    const v = videoEl();
    if (v && v.buffered && v.buffered.length) {
      try {
        const edge = playbackOffset + v.buffered.end(v.buffered.length - 1);
        el('npBuf').style.width = Math.min(100, (edge / dur) * 100) + '%';
      } catch (e) {}
    }
  }
  /** Marca el título como terminado (100 %), avisa con un toast y lo anota en la bandeja de avisos. */
  function finish() {
    if (!item || isLivePlayback()) return;
    const total = progressDuration();
    const watched = playbackOffset + (player ? (player.currentTime() || 0) : 0);
    // El HLS virtual de algunos providers termina antes de tiempo: no se
    // marca 100 % si en realidad falta más de dos minutos de metraje.
    if (total && watched > 0 && watched < total - 120) {
      saveProgress();
      return;
    }
    Store.data.progress[keyOf(item)] = 100;
    Store.save();
    syncPlayIcons();
    poke();
    toast('Terminaste «' + item.title + '»');
    if (typeof Notify !== 'undefined') {
      Notify.push('🏁', 'Terminaste de ver «' + item.title + '»', isSeries() ? epLabel() + ' completado. Quedó guardado en tu historial de este perfil.' : 'Quedó guardado en tu historial de este perfil.');
    }
  }

  /* ---------- Motor Video.js ---------- */
  /** Carga el motor local si la página llegó sin él (caché vieja, red lenta…). */
  async function ensureEngine() {
    if (typeof videojs !== 'undefined') return ensurePlayer();
    try {
      await loadScript('/vendor/videojs/video.min.js?v=40');
    } catch (e) {
      return false;
    }
    return typeof videojs !== 'undefined' ? ensurePlayer() : false;
  }

  /** Crea el motor Video.js la primera vez (con calidad adaptativa HLS) y conecta sus eventos. */
  function ensurePlayer() {
    if (player) return true;
    if (typeof videojs === 'undefined') return false;
    player = videojs('npVideo', {
      controls: false, bigPlayButton: false, loadingSpinner: false,
      preload: 'auto', playsinline: true, fill: true, responsive: false,
      html5: { vhs: { bandwidth: 4194304 } }
    });
    prepareVideoElement(videoEl());
    setupCast();
    player.on('play', () => { presenceState = 'playing'; transcodeControl('resume'); syncPlayIcons(); poke(); sendPresence(false); });
    player.on('pause', () => { presenceState = 'paused'; transcodeControl('pause'); syncPlayIcons(); poke(); sendPresence(false); });
    player.on('waiting', () => shell().classList.add('loading'));
    player.on('seeking', () => shell().classList.add('loading'));
    player.on('playing', () => {
      shell().classList.remove('loading');
      scheduleCompatCheck();
    });
    player.on('canplay', () => shell().classList.remove('loading'));
    player.on('durationchange', updateSeek);
    player.on('progress', updateSeek);
    player.on('loadedmetadata', () => {
      updateSeek();
      if (currentMeta && currentMeta.transcoded) {
        // El HLS de ffmpeg conserva una ventana deslizante; el primer
        // segmento de una sesión nueva corresponde al punto solicitado.
        try { player.currentTime(0); } catch (e) {}
      }
      if (resumePct != null) {
        const total = progressDuration();
        const streamDur = streamDurationSeconds();
        if (total > 0) {
          const wanted = (resumePct / 100) * total - playbackOffset;
          // Si el HLS todavía no conoce su duración completa, se espera al
          // primer segmento con metadatos; si no, se salta al punto exacto.
          if (!streamDur || wanted <= streamDur) {
            try { player.currentTime(Math.max(0, wanted)); } catch (e) {}
          }
        }
        resumePct = null;
      }
    });
    player.on('timeupdate', () => {
      updateSeek();
      updateSubtitleText();
      const now = Date.now();
      if (now - lastSave > 1500) { lastSave = now; saveProgress(); }
      // HEVC: si hay audio y el tiempo avanza pero no hay imagen, se
      // cambia al H.264 sin esperar a que el usuario note el fallo.
      if (!compatTried && !compatRunning && isHevcMeta(currentMeta)) {
        const v = videoEl();
        if (v && player.currentTime() > 3 && v.videoWidth === 0) {
          maybeTranscode(player.currentTime());
        }
      }
    });
    player.on('seeked', () => { updateSubtitleText(); schedulePresence(); });
    player.on('ended', finish);
    player.on('error', () => {
      shell().classList.remove('loading');
      const mediaError = player.error();
      // Error de red en el HLS compatible: se reintenta la misma sesión
      // de ffmpeg antes de volver a la fuente original (que era HEVC).
      if (isOpen && sourceRetries < 2 && mediaError && mediaError.code === 2 && currentMeta && currentMeta.transcoded && !currentMeta.remux) {
        sourceRetries++;
        const url = currentMeta.src;
        setTimeout(() => {
          if (!isOpen || !url) return;
          try {
            player.src([{ src: url, type: 'application/x-mpegURL' }]);
            applySubtitles(currentMeta && currentMeta.subtitles);
            const retry = player.play();
            if (retry && retry.catch) retry.catch(() => {});
          } catch (e) { /* el aviso de abajo cubrirá el fallo */ }
        }, 1200);
        return;
      }
      // Error de red transitorio: se renueva la fuente (el token del
      // proxy puede haber caducado) antes de avisar.
      if (isOpen && sourceRetries < 2 && mediaError && mediaError.code === 2) {
        sourceRetries++;
        invalidateSourceCache();
        setTimeout(async () => {
          if (!isOpen || !item) return;
          try {
            const sources = await srcFor(item, epIndex);
            if (!isOpen) return;
            currentMeta = sources[0] || null;
            playbackOffset = currentMeta && currentMeta.startOffset ? currentMeta.startOffset : 0;
            player.src(sources.map(s => ({ src: s.src, type: s.type })));
            applySubtitles(currentMeta && currentMeta.subtitles);
            const retry = player.play();
            if (retry && retry.catch) retry.catch(() => {});
          } catch (e) { /* el aviso de abajo cubrirá el fallo */ }
        }, 1200);
        return;
      }
      // HEVC no soportado (o audio sin imagen): cambio automático a H.264.
      if (isOpen && !compatTried && !isLiveServer(currentMeta && currentMeta.serverId)) {
        const codec = String((currentMeta && currentMeta.codec) || '').toUpperCase();
        if (mediaError && (mediaError.code === 3 || mediaError.code === 4 || /H\.?265|HEVC/i.test(codec))) {
          maybeTranscode(player ? (player.currentTime() || 0) : 0);
          return;
        }
      }
      if (!errShown) {
        errShown = true;
        toast('El servidor de vídeo no respondió. Prueba otro servidor o inténtalo de nuevo.');
      }
    });
    player.on('volumechange', syncVolIcon);
    return true;
  }

  /** Extrae el token de una URL /api/xuper/transcode/<token>/… */
  function transcodeTokenOf(url) {
    const match = /\/transcode\/([a-f0-9]{24})\//i.exec(String(url || ''));
    return match ? match[1] : null;
  }

  /** Pide al servidor que detenga una conversión concreta y espera a que libere la sesión.
      Cuando la sesión vive en el VPS, el aviso va a ese origen. */
  function stopToken(token, origin) {
    if (!token) return Promise.resolve();
    try {
      const base = origin || transcodeOrigin || '';
      return fetch(base + '/api/xuper/transcode/stop?token=' + encodeURIComponent(token), { keepalive: true }).catch(() => {});
    } catch (e) {
      return Promise.resolve();
    }
  }

  /** Libera la conversión de la reproducción actual (al cerrar o cambiar). */
  function stopCurrentTranscode() {
    stopToken(transcodeToken);
    transcodeToken = null;
    transcodeOrigin = null;
  }

  /**
   * Pausa o reanuda ffmpeg cuando el espectador pausa. Sin esto, con
   * `-readrate` la ventana HLS seguiría avanzando y borraría el punto de
   * reproducción durante una pausa larga.
   */
  function transcodeControl(action) {
    if (!transcodeToken) return;
    try {
      fetch((transcodeOrigin || '') + '/api/xuper/transcode/' + action + '?token=' + encodeURIComponent(transcodeToken), {
        keepalive: true,
        cache: 'no-store',
      }).catch(() => {});
    } catch (e) {}
  }

  /* ---------- Presencia para el panel de control ---------- */
  function newPresenceId() {
    try {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    } catch (e) {}
    return 'v-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  /** Datos que ve el dashboard: título, modo, estado, posición y pantalla. */
  function presencePayload() {
    if (!item || !player) return null;
    const live = isLivePlayback();
    const mode = !currentMeta
      ? 'direct'
      : live
        ? 'live'
        : currentMeta.nativeCopy
          ? 'copy-native'
          : currentMeta.hevcClient
            ? 'hevc-client'
            : currentMeta.remux
              ? 'hevc-remux'
              : currentMeta.transcoded
                ? 'h264-transcode'
                : 'direct';
    const position = live ? 0 : Math.max(0, playbackOffset + (player.currentTime() || 0));
    const duration = live ? 0 : progressDuration();
    const screen = window.screen && window.screen.width
      ? window.screen.width + 'x' + window.screen.height
      : '';
    return {
      id: presenceId,
      title: item.title || '',
      subtitle: isSeries() ? epLabel() : (item.year ? String(item.year) : ''),
      provider: item.provider || 'XuperTV',
      kind: live ? 'live' : isSeries() ? 'episode' : 'movie',
      season: item.provider_season || null,
      episode: item.provider_episode_number || null,
      mode,
      live,
      state: presenceState,
      position: Math.round(position),
      duration: Math.round(duration || 0),
      quality: item.quality || (currentMeta && currentMeta.quality) || '',
      codec: (currentMeta && currentMeta.codec) || '',
      serverId: (currentMeta && currentMeta.serverId) || item.provider_id || '',
      url: (currentMeta && currentMeta.src) || '',
      transcodeToken: transcodeToken || '',
      screen,
    };
  }

  /** Envía un latido (o el cierre) sin bloquear la reproducción. */
  function sendPresence(closed = false) {
    if (!presenceId) return;
    const payload = presencePayload();
    if (!payload) return;
    presenceSentAt = Date.now();
    if (closed) payload.closed = true;
    const body = JSON.stringify(payload);
    try {
      if (closed && navigator.sendBeacon) {
        navigator.sendBeacon('/api/presence', new Blob([body], { type: 'application/json' }));
        return;
      }
      fetch('/api/presence', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        keepalive: !!closed,
      })
        .then(res => (res.ok ? res.json() : null))
        .then(data => {
          // Solo se obedece la orden de la sesión actual: una respuesta
          // atrasada de un reproductor ya cerrado no debe cerrar el nuevo.
          if (data && data.stop && data.id === presenceId && isOpen) stopFromPanel();
        })
        .catch(() => {});
    } catch (e) {
      // El panel es opcional: si falla, la reproducción sigue igual.
    }
  }

  /** El panel pidió detener esta reproducción: se cierra el reproductor. */
  function stopFromPanel() {
    if (panelStopping) return;
    panelStopping = true;
    try { if (player) player.pause(); } catch (e) {}
    if (typeof toast === 'function') toast('La reproducción fue detenida desde el panel.');
    const btn = document.querySelector('#playerOverlay [data-close-player]');
    if (btn) btn.click();
    else close();
    setTimeout(() => { panelStopping = false; }, 1_500);
  }

  /** Arranca el latido al abrir o cambiar de episodio. */
  function startPresence() {
    if (!item) return;
    if (!presenceId) presenceId = newPresenceId();
    clearInterval(presenceTimer);
    presenceState = player && !player.paused() ? 'playing' : 'paused';
    sendPresence(false);
    // El evento play/pause que llega justo después debe poder corregir el
    // estado (al abrir, play() todavía no ha cambiado paused todavía).
    presenceSentAt = 0;
    presenceTimer = setInterval(() => {
      if (!isOpen) {
        clearInterval(presenceTimer);
        presenceTimer = null;
        return;
      }
      sendPresence(false);
    }, 10_000);
  }

  /** Actualiza el estado (play/pausa/seek) sin esperar al siguiente latido. */
  function schedulePresence() {
    if (!presenceId) return;
    const now = Date.now();
    if (now - presenceSentAt < 2_000) return;
    presenceSentAt = now;
    sendPresence(false);
  }

  /** Cierra la presencia al salir del reproductor o de la página. */
  function stopPresence(closeRemote = true) {
    if (presenceTimer) {
      clearInterval(presenceTimer);
      presenceTimer = null;
    }
    if (closeRemote && presenceId) sendPresence(true);
    presenceId = null;
  }

  /** Destruye la instancia de hls.js usada para HEVC fMP4 (remux). */
  function destroyHevcHls() {
    if (hevcHls) {
      try { hevcHls.destroy(); } catch (e) {}
      hevcHls = null;
    }
  }

  /** Reproduce un HLS HEVC fMP4 con hls.js sobre el <video> de Video.js. */
  function attachHevcHls(url) {
    destroyHevcHls();
    let volume = 1, muted = false;
    try { player.pause(); volume = player.volume(); muted = player.muted(); } catch (e) {}
    try { player.reset(); } catch (e) {}
    try { player.volume(volume); player.muted(muted); } catch (e) {}
    const v = videoEl();
    if (!v || typeof Hls === 'undefined' || !Hls.isSupported()) return false;
    prepareVideoElement(v);
    const wasDirect = !!(currentMeta && currentMeta.hevcClient);
    hevcHls = new Hls({ enableWorker: true, lowLatencyMode: false, backBufferLength: 60, startPosition: 0, preferManagedMediaSource: true });
    hevcHls.on(Hls.Events.ERROR, (event, data) => {
      if (!data || !data.fatal) return;
      const resumeAt = playbackOffset + (player ? (player.currentTime() || 0) : 0);
      destroyHevcHls();
      // Si el HEVC directo falla, primero se prueba el remux del servidor
      // (sigue sin recodificar); si tampoco, el detector cae a H.264.
      compatTried = false;
      compatChecks = 0;
      if (isOpen) maybeTranscode(resumeAt, wasDirect ? 'copy' : undefined);
    });
    hevcHls.loadSource(url);
    hevcHls.attachMedia(v);
    hevcHls.on(Hls.Events.MANIFEST_PARSED, () => {
      if (!isOpen) return;
      try { v.currentTime = 0; } catch (e) {}
      const sh = shell(); if (sh) sh.classList.remove('loading');
      const pr = player.play();
      if (pr && pr.catch) pr.catch(() => {});
    });
    return true;
  }

  /* ---------- Transmitir a una pantalla (Cast / AirPlay) ---------- */
  /** Dice si el navegador ofrece Remote Playback o el selector AirPlay. */
  function castSupported(v) {
    if (!v) return false;
    try {
      return !!v.remote || typeof v.webkitShowPlaybackTargetPicker === 'function';
    } catch (e) {
      return false;
    }
  }
  /** Estado real de la transmisión según la API disponible. */
  function currentCastState(v) {
    try {
      if (v && v.remote && v.remote.state) return v.remote.state;
      if (v && v.webkitCurrentPlaybackTargetIsWireless) return 'connected';
    } catch (e) {}
    return 'disconnected';
  }
  /** Pinta el botón de cast: oculto si no hay API, encendido si transmite. */
  function syncCastButton() {
    const btn = el('npCastBtn');
    if (!btn) return;
    const v = videoEl();
    const supported = castSupported(v);
    btn.hidden = !supported;
    if (!supported) return;
    castState = currentCastState(v);
    btn.classList.toggle('on', castState === 'connected');
    btn.classList.toggle('connecting', castState === 'connecting');
    const label = castState === 'connected' ? 'Dejar de transmitir' : 'Transmitir a una pantalla';
    btn.setAttribute('aria-label', label);
    btn.title = label;
  }
  /** Conecta los eventos de cast una sola vez por elemento <video>. */
  function setupCast() {
    const v = videoEl();
    if (!v) return;
    if (castBound && castEl === v) { syncCastButton(); return; }
    castEl = v;
    castBound = true;
    castState = currentCastState(v);
    syncCastButton();
    const onChange = () => {
      const next = currentCastState(v);
      const previous = castState;
      castState = next;
      if (next === 'connected' && previous !== 'connected') toast('Transmitiendo en la pantalla');
      else if (next === 'disconnected' && previous === 'connected') toast('Transmisión finalizada');
      syncCastButton();
    };
    try {
      if (v.remote && typeof v.remote.addEventListener === 'function') {
        v.remote.addEventListener('statechange', onChange);
        if (typeof v.remote.watchAvailability === 'function') {
          const watch = v.remote.watchAvailability(() => syncCastButton());
          if (watch && watch.catch) watch.catch(() => {});
        }
      }
    } catch (e) {}
    try {
      v.addEventListener('webkitplaybacktargetavailabilitychanged', syncCastButton);
      v.addEventListener('webkitcurrentplaybacktargetiswirelesschanged', onChange);
    } catch (e) {}
  }
  /** Abre el selector de pantalla: Remote Playback (Chrome/Edge) o AirPlay (Safari). */
  async function toggleCast() {
    const v = videoEl();
    if (!v) { toast('El reproductor todavía no está listo.'); return; }
    try {
      if (v.remote && typeof v.remote.prompt === 'function') {
        await v.remote.prompt();
        return;
      }
    } catch (e) {
      // Un rechazo por gesto no debe caer a AirPlay; el resto sí.
      if (e && e.name === 'NotAllowedError') {
        toast('No se pudo abrir el selector de pantalla.');
        return;
      }
    }
    if (typeof v.webkitShowPlaybackTargetPicker === 'function') {
      try { v.webkitShowPlaybackTargetPicker(); return; } catch (e) {}
    }
    toast('Este navegador no permite transmitir a una pantalla.');
  }

  /** Quita controles nativos y fuerza reproducción inline en móviles. */
  function prepareVideoElement(v) {
    if (!v) return;
    try {
      v.removeAttribute('controls');
      v.setAttribute('playsinline', '');
      v.setAttribute('webkit-playsinline', '');
      v.setAttribute('x5-playsinline', '');
      // AirPlay (Safari/iOS) y Remote Playback (Chrome/Edge).
      v.setAttribute('x-webkit-airplay', 'allow');
      v.removeAttribute('disableRemotePlayback');
      try { v.disableRemotePlayback = false; } catch (e) {}
    } catch (e) {}
  }

  /** Reproduce un HLS con el reproductor nativo (Safari/iOS), sin VHS ni hls.js. */
  function attachNativeHls(url) {
    destroyHevcHls();
    let volume = 1, muted = false;
    try { player.pause(); volume = player.volume(); muted = player.muted(); } catch (e) {}
    try { player.reset(); } catch (e) {}
    try { player.volume(volume); player.muted(muted); } catch (e) {}
    const v = videoEl();
    if (!v) return false;
    prepareVideoElement(v);
    try {
      v.src = url;
      v.load();
      // iOS puede bloquear el autoplay con sonido tras una petición async.
      // Se intenta con audio y, si lo rechaza, se arranca en silencio para
      // que al menos la imagen aparezca; el usuario puede activar el sonido.
      const start = () => {
        const pr = v.play();
        if (pr && pr.catch) {
          pr.catch(() => {
            try { v.muted = true; player.muted(true); syncVolIcon(); } catch (e) {}
            const retry = v.play();
            if (retry && retry.catch) retry.catch(() => {});
          });
        }
      };
      start();
      return true;
    } catch (e) {
      return false;
    }
  }

  /** Aplica una lista de fuentes: nativo para Apple, hls.js para HEVC directo/remux o Video.js para el resto. */
  function applySources(sources) {
    const meta = sources[0] || null;
    if (meta && meta.nativeCopy) {
      currentMeta = meta;
      return attachNativeHls(meta.src);
    }
    if (meta && (meta.hevcClient || meta.remux)) {
      currentMeta = meta;
      return attachHevcHls(meta.src);
    }
    destroyHevcHls();
    player.src(sources.map(s => ({ src: s.src, type: s.type })));
    return false;
  }

  /** Pide al backend una conversión H.264 del punto actual y devuelve su URL HLS. */
  async function requestTranscode(startAt, mode = 'transcode') {
    if (!item || !item.provider || !currentMeta || !currentMeta.serverId) {
      throw new Error('No hay servidor para convertir.');
    }
    const start = Math.max(0, Math.floor(Number(startAt) || 0));
    const url = '/api/providers/' + encodeURIComponent(item.provider) + '/transcode?id=' +
      encodeURIComponent(currentMeta.serverId) + '&start=' + encodeURIComponent(String(start)) +
      '&mode=' + encodeURIComponent(mode);
    const res = await fetch(url);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.url) throw new Error(data.error || 'No se pudo iniciar el modo compatible.');
    return {
      url: String(data.url),
      start: Math.max(0, Number(data.start) || 0),
      mode: data.mode === 'copy' ? 'copy' : 'transcode',
      audio: data.audio || null,
      audioIndex: data.audioIndex == null ? null : Number(data.audioIndex),
    };
  }

  /**
   * Pide una sesión de ffmpeg para un salto. Si el servidor está ocupado
   * porque esta misma reproducción ocupa el último hueco, se libera la
   * sesión actual y se reintenta: así el seek funciona también en
   * equipos configurados con una sola conversión simultánea.
   */
  async function requestSeekSession(target) {
    const mode = seekServerMode();
    try {
      return await requestTranscode(target, mode);
    } catch (error) {
      const message = String((error && error.message) || '');
      if (!/ocupad|conversiones|busy/i.test(message) || !transcodeToken) throw error;
      const previous = transcodeToken;
      transcodeToken = null;
      await stopToken(previous);
      return requestTranscode(target, mode);
    }
  }

  /**
   * Cambia la reproducción al modo servidor conservando el punto.
   * Si el HEVC directo falla se intenta primero remux (`copy`, sin
   * recodificar); solo si tampoco arranca se convierte a H.264.
   */
  async function maybeTranscode(startAt, preferredMode) {
    if (compatTried || compatRunning || !item || !currentMeta) return false;
    compatTried = true;
    compatRunning = true;
    clearTimeout(compatTimer);
    const sourceCodec = String((currentMeta && currentMeta.codec) || 'H265');
    /* Si el navegador habla HEVC y todavía no se probó el remux del
       servidor, se intenta primero el remux (barato, sin recodificar) y
       solo si falla se convierte a H.264. Así un HLS directo que el
       navegador no acepta (p. ej. HEVC en TS en Safari) no salta directo
       al H.264. Tras un remux, `transcoded` ya es true y el siguiente
       intento sí va a H.264, así que no se puede ciclar. */
    const mode = preferredMode === 'copy'
      ? 'copy'
      : currentMeta && currentMeta.hevcClient
        ? 'copy'
        : isHevcMeta(currentMeta) && !(currentMeta && currentMeta.transcoded)
          ? 'copy'
          : 'transcode';
    try {
      toast(mode === 'copy' ? 'Ajustando el audio y el contenedor…' : 'Preparando el modo compatible H.264…');
      let result;
      try {
        result = await requestTranscode(startAt, mode);
      } catch (error) {
        // Si el remux no arranca (por ejemplo, un TS con una estructura
        // que ffmpeg no puede copiar), se usa la conversión H.264.
        if (mode !== 'copy') throw error;
        result = await requestTranscode(startAt, 'transcode');
      }
      if (!isOpen) { stopToken(transcodeTokenOf(result.url)); return false; }
      playbackOffset = result.start;
      const previousToken = transcodeToken;
      setTranscodeSession(result.url);
      if (previousToken && previousToken !== transcodeToken) stopToken(previousToken);
      destroyHevcHls();
      const nativeCopy = result.mode === 'copy' && isAppleNativeHls();
      const remux = result.mode === 'copy' && !nativeCopy;
      currentMeta = {
        ...currentMeta,
        src: result.url,
        type: 'application/x-mpegURL',
        codec: result.mode === 'copy' ? sourceCodec : 'H264',
        transcoded: true,
        remux,
        nativeCopy,
        hevcClient: false,
        startOffset: result.start,
      };
      resumePct = null;
      // Un remux aún puede fallar; se deja abierta la comprobación de
      // imagen para caer a H.264. El H.264 ya no necesita más fallbacks.
      compatTried = result.mode !== 'copy';
      compatChecks = 0;
      try {
        console.info('[dflix:player]', JSON.stringify({
          event: result.mode === 'copy' ? 'fallback-remux' : 'fallback-h264',
          title: item && item.title,
          serverId: currentMeta.serverId || null,
          start: result.start,
          url: result.url,
          userAgent: navigator.userAgent,
        }));
      } catch (e) {}
      applySources([currentMeta]);
      applySubtitles(currentMeta && currentMeta.subtitles);
      schedulePresence();
      const pr = player.play();
      if (pr && pr.catch) pr.catch(() => {});
      if (result.mode === 'copy') scheduleCompatCheck();
      return true;
    } catch (e) {
      errShown = true;
      toast((e && e.message) || 'No se pudo activar el modo compatible.');
      return false;
    } finally {
      compatRunning = false;
    }
  }

  /** Programa una comprobación de imagen para fuentes HEVC que no fallan solas. */
  function scheduleCompatCheck(delay = 6500) {
    clearTimeout(compatTimer);
    if (!isHevcMeta(currentMeta)) return;
    compatTimer = setTimeout(() => {
      if (!isOpen || !player || compatTried || compatRunning) return;
      const v = videoEl();
      const t = player.currentTime() || 0;
      if (v && v.videoWidth === 0) {
        compatChecks++;
        // Con audio se detecta en 3 s; si ni siquiera arrancó la imagen
        // (algunos navegadores no emiten error), a los ~12 s se prueba H.264.
        if (t > 1 || compatChecks >= 2) maybeTranscode(t);
        else scheduleCompatCheck(5000);
      }
    }, delay);
  }
  /** Pone el icono de volumen (con o sin sonido) y el valor del deslizador según el volumen real. */
  function syncVolIcon() {
    if (!player) return;
    const btn = el('npMuteBtn'); if (!btn) return;
    btn.innerHTML = (player.muted() || player.volume() === 0) ? SVG.volOff : SVG.volOn;
    const range = el('npVol');
    if (range && document.activeElement !== range) range.value = player.muted() ? 0 : player.volume();
  }

  /* ---------- Pantalla completa / orientación ---------- */
  /** true en teléfonos/tabletas, donde el reproductor debe ir en horizontal. */
  function isMobileDevice() {
    try {
      if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return true;
      if (/Android|iPhone|iPad|iPod|Mobile|Silk|Kindle/i.test(String(navigator.userAgent || ''))) return true;
      return navigator.platform === 'MacIntel' && Number(navigator.maxTouchPoints || 0) > 1;
    } catch (e) { return false; }
  }
  /** Rota el reproductor en móvil cuando el navegador no puede bloquear la orientación (iOS). */
  function syncMobileLandscape() {
    const sh = shell(); if (!sh) return;
    const portrait = window.matchMedia
      ? window.matchMedia('(orientation: portrait)').matches
      : window.innerHeight > window.innerWidth;
    sh.classList.toggle('force-landscape', !!isOpen && isMobileDevice() && portrait);
  }
  let orientationBound = false;
  /** Escucha los cambios de tamaño/orientación para activar o quitar el giro de respaldo. */
  function bindOrientation() {
    if (orientationBound) return;
    orientationBound = true;
    const update = () => setTimeout(syncMobileLandscape, 80);
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    try {
      const mq = window.matchMedia('(orientation: portrait)');
      if (mq.addEventListener) mq.addEventListener('change', update);
      else if (mq.addListener) mq.addListener(update);
    } catch (e) {}
  }
  /** Bloquea la orientación en horizontal cuando el navegador lo permite (móvil). */
  function lockLandscape() {
    try {
      const so = screen.orientation;
      if (so && typeof so.lock === 'function') {
        const attempt = so.lock('landscape');
        if (attempt && attempt.catch) attempt.catch(() => {});
      }
    } catch (e) { /* el navegador no permite bloquear la orientación */ }
  }
  /** Pide pantalla completa al abrir el reproductor, dentro del gesto del usuario. */
  function enterImmersive() {
    const sh = shell(); if (!sh) return;
    try {
      if (document.fullscreenElement === sh) { lockLandscape(); syncMobileLandscape(); return; }
      if (document.fullscreenElement) {
        const p = document.exitFullscreen();
        if (p && p.then) p.then(() => enterImmersive()).catch(() => {});
        return;
      }
      if (sh.requestFullscreen) {
        const attempt = sh.requestFullscreen({ navigationUI: 'hide' });
        if (attempt && attempt.then) {
          attempt.then(() => { lockLandscape(); syncMobileLandscape(); setTimeout(syncMobileLandscape, 300); })
            .catch(() => syncMobileLandscape());
        } else {
          lockLandscape();
          syncMobileLandscape();
        }
        return;
      }
      // iOS no permite pantalla completa sobre un div: el overlay ya ocupa
      // toda la ventana. No se usa el fullscreen nativo del <video> porque
      // reemplazaría la interfaz de Video.js por la de Safari.
      lockLandscape();
      syncMobileLandscape();
      setTimeout(syncMobileLandscape, 300);
    } catch (e) { syncMobileLandscape(); }
  }
  /** Sale de pantalla completa y libera la orientación al cerrar. */
  function exitImmersive() {
    const sh = shell(); if (sh) sh.classList.remove('force-landscape');
    try {
      if (screen.orientation && typeof screen.orientation.unlock === 'function') screen.orientation.unlock();
    } catch (e) { /* sin bloqueo de orientación */ }
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        const p = document.exitFullscreen();
        if (p && p.catch) p.catch(() => {});
      }
    } catch (e) { /* ya estaba fuera */ }
  }

  /* ---------- Abrir / cerrar ---------- */
  /** Abre el reproductor con un título: carga su fuente, retoma donde se quedó y muestra el aviso de clasificación. */
  async function open(it) {
    // La petición de pantalla completa debe hacerse antes del primer
    // await para no perder el gesto del usuario.
    enterImmersive();
    const seq = ++openSeq;
    stopCurrentTranscode();
    stopPresence(true);
    item = it;
    epIndex = it.provider_episode_number ? Math.max(0, Number(it.provider_episode_number) - 1) : 0;
    errShown = false; isOpen = true;
    syncMobileLandscape();
    sourceRetries = 0;
    currentMeta = null;
    playbackOffset = 0;
    resetSeekUI();
    compatTried = false; compatRunning = false; compatChecks = 0;
    clearTimeout(compatTimer);
    destroyHevcHls();
    const startShell = shell(); if (startShell) startShell.classList.remove('is-live');
    resetPreview();
    const saved = Store.data.progress[keyOf(it)] || 0;
    resumePct = saved > 2 && saved < 98 ? saved : null;
    renderTitle();
    const fb = el('npFallback');
    if (!(await ensureEngine())) {
      if (seq !== openSeq) return;
      fallback = true;
      const img = el('npFbImg'); if (img) img.src = it.backdrop_path || it.poster_path || '';
      if (fb) fb.hidden = false;
      return;
    }
    if (seq !== openSeq) return;
    fallback = false;
    if (fb) fb.hidden = true;
    player.poster(it.backdrop_path || it.poster_path || '');
    const spinner = shell(); if (spinner) spinner.classList.add('loading');

    let sources;
    try {
      sources = await srcFor(it, epIndex);
    } catch (e) {
      if (seq !== openSeq) return;
      fallback = true;
      if (spinner) spinner.classList.remove('loading');
      const img = el('npFbImg'); if (img) img.src = it.backdrop_path || it.poster_path || '';
      if (fb) fb.hidden = false;
      const detail = e && e.message && !/provider/i.test(e.message) ? e.message : '';
      toast(detail || 'No se pudo reproducir este título en este momento.');
      return;
    }
    if (!isOpen || seq !== openSeq) return;

    currentMeta = sources[0] || null;

    // VOD HEVC:
    //  - hevc-client: el dispositivo decodifica HEVC y el audio español es
    //    la primera pista; hls.js lo demuxa sin ffmpeg ni caché;
    //  - remux si hay que elegir audio (solo cambia TS→fMP4, sin CPU);
    //  - H.264 si no lo decodifica (Chrome sin códec HEVC).
    const mode = compatMode(currentMeta);
    if (mode === 'hevc-client') {
      currentMeta = {
        ...currentMeta,
        hevcClient: true,
        transcoded: false,
        remux: false,
        nativeCopy: false,
        startOffset: 0,
      };
      sources = [currentMeta];
    }
    if (mode !== 'direct' && mode !== 'hevc-client') {
      const startAt = resumePct != null && item.runtime
        ? (resumePct / 100) * Number(item.runtime) * 60
        : 0;
      compatRunning = true;
      try {
        const result = await requestTranscode(startAt, (mode === 'remux' || mode === 'copy-native') ? 'copy' : 'transcode');
        if (!isOpen || seq !== openSeq) { stopToken(transcodeTokenOf(result.url)); return; }
        playbackOffset = result.start;
        setTranscodeSession(result.url);
        resumePct = null;
        const nativeCopy = mode === 'copy-native';
        const remux = result.mode === 'copy' && !nativeCopy;
        sources = [{
          ...sources[0],
          src: result.url,
          type: 'application/x-mpegURL',
          codec: result.mode === 'copy' ? String(currentMeta && currentMeta.codec || 'H265') : 'H264',
          transcoded: true,
          remux,
          nativeCopy,
          startOffset: result.start,
        }];
        compatTried = result.mode !== 'copy';
      } catch (e) {
        // Si el modo compatible no arranca, se intenta la fuente original y
        // el detector de imagen volverá a probar el remux y luego el H.264.
        compatTried = false;
        compatChecks = 0;
        console.warn('[dflix] modo compatible no disponible:', (e && e.message) || e);
      } finally {
        compatRunning = false;
      }
      currentMeta = sources[0] || currentMeta;
    }
    if (!isOpen || seq !== openSeq) return;

    try {
      const modeLabel = currentMeta && currentMeta.nativeCopy
        ? 'apple-hevc-copy'
        : currentMeta && currentMeta.hevcClient
          ? 'hevc-client'
          : currentMeta && currentMeta.remux
            ? 'hevc-remux'
            : currentMeta && currentMeta.transcoded
              ? 'h264-transcode'
              : 'direct';
      console.info('[dflix:player]', JSON.stringify({
        event: 'selected',
        title: item.title,
        provider: item.provider || null,
        serverId: currentMeta && currentMeta.serverId || null,
        codec: currentMeta && currentMeta.codec || null,
        mode: modeLabel,
        url: currentMeta && currentMeta.src || null,
        episode: item.provider_episode_number || null,
        season: item.provider_season || null,
        userAgent: navigator.userAgent,
      }));
    } catch (e) {}

    applySources(sources);
    setupCast();
    startPresence();
    renderTitle();
    applySubtitles(sources[0] && sources[0].subtitles);
    playbackOffset = Number(currentMeta && currentMeta.startOffset) || 0;
    syncVolIcon();
    poke();
    const pr = player.play();
    if (pr && pr.catch) pr.catch(() => { syncPlayIcons(); poke(); });
    showRatingNotice();
    scheduleCompatCheck();
  }
  /** Cierra el reproductor: guarda el avance, pausa el video y limpia la vista previa. */
  function close() {
    isOpen = false;
    openSeq++;
    seekRun++;
    seekSession++;
    seekTarget = null;
    seekBusy = false;
    seekQueued = null;
    stopPresence(true);
    // Primero se guarda el avance y se suelta la fuente; después se mata
    // la sesión de ffmpeg. Si se hiciera al revés, VHS pediría un último
    // segmento ya borrado y la consola mostraría 404 al cerrar.
    if (player && !fallback) {
      saveProgress();
      try {
        const volume = player.volume();
        const muted = player.muted();
        player.pause();
        player.reset();
        player.volume(volume);
        player.muted(muted);
      } catch (e) {}
    }
    stopCurrentTranscode();
    syncCastButton();
    exitImmersive();
    clearTimeout(hideTimer);
    clearTimeout(compatTimer);
    destroyHevcHls();
    compatTried = false; compatRunning = false; compatChecks = 0;
    currentMeta = null; playbackOffset = 0;
    hideRatingNotice();
    clearSubtitleTracks();
    const sh = shell(); if (sh) sh.classList.remove('ui-hide', 'loading', 'force-landscape', 'is-live');
    const sm = el('npSpeedWrap'); if (sm) sm.classList.remove('open');
    resetPreview();
    item = null;
  }

  /* ---------- Controles ---------- */
  /** Reproduce o pausa el video (botón central, barra o tecla Espacio/K). */
  function togglePlay() {
    if (!player || fallback) return;
    if (player.paused()) { const pr = player.play(); if (pr && pr.catch) pr.catch(() => {}); }
    else player.pause();
    poke();
  }
  /** Muestra el destello de «−10 s» o «+10 s» al saltar en el video (doble toque en los lados). */
  function flash(side) {
    const f = el(side < 0 ? 'npFlashL' : 'npFlashR'); if (!f) return;
    f.classList.remove('go'); void f.offsetWidth; f.classList.add('go');
  }
  /** Salta hacia adelante o atrás un número de segundos en el video. */
  function seekBy(sec) {
    if (!player || fallback) return;
    const dur = player.duration() || 0;
    const t = Math.min(Math.max(0, (player.currentTime() || 0) + sec), dur || 0);
    try { player.currentTime(t); } catch (e) {}
    flash(sec);
    poke();
  }
  /** Pasa al siguiente episodio de la serie (o avisa si era el último del catálogo). */
  async function nextEpisode() {
    if (!item || !isSeries()) return;
    const seq = ++openSeq;
    stopCurrentTranscode();
    const limit = episodeLimit();
    if (epIndex + 1 >= limit) { toast('Es el último episodio disponible.'); return; }
    epIndex++;
    Store.data.progress[keyOf(item)] = 0; Store.save();
    errShown = false; sourceRetries = 0;
    currentMeta = null; playbackOffset = 0;
    item.episode_runtime = null;
    resetSeekUI();
    compatTried = false; compatRunning = false; compatChecks = 0;
    clearTimeout(compatTimer);
    destroyHevcHls();
    renderTitle();
    if (player && !fallback) {
      try {
        let sources = await srcFor(item, epIndex);
        if (!isOpen || seq !== openSeq) return;
        currentMeta = sources[0] || null;
        const mode = compatMode(currentMeta);
        if (mode === 'hevc-client') {
          currentMeta = {
            ...currentMeta,
            hevcClient: true,
            transcoded: false,
            remux: false,
            nativeCopy: false,
            startOffset: 0,
          };
          sources = [currentMeta];
        }
        if (mode !== 'direct' && mode !== 'hevc-client') {
          compatRunning = true;
          try {
            const result = await requestTranscode(0, (mode === 'remux' || mode === 'copy-native') ? 'copy' : 'transcode');
            if (!isOpen || seq !== openSeq) { stopToken(transcodeTokenOf(result.url)); return; }
            playbackOffset = result.start;
            setTranscodeSession(result.url);
            const nativeCopy = mode === 'copy-native';
            const remux = result.mode === 'copy' && !nativeCopy;
            sources = [{
              ...sources[0],
              src: result.url,
              type: 'application/x-mpegURL',
              codec: result.mode === 'copy' ? String(currentMeta && currentMeta.codec || 'H265') : 'H264',
              transcoded: true,
              remux,
              nativeCopy,
              startOffset: result.start,
            }];
            compatTried = result.mode !== 'copy';
          } catch (e) {
            compatTried = false;
          } finally {
            compatRunning = false;
          }
          currentMeta = sources[0] || currentMeta;
        }
        if (!isOpen || seq !== openSeq) return;
        applySources(sources);
        setupCast();
        startPresence();
        renderTitle();
        applySubtitles(sources[0] && sources[0].subtitles);
        playbackOffset = Number(currentMeta && currentMeta.startOffset) || 0;
        const pr = player.play(); if (pr && pr.catch) pr.catch(() => {});
        scheduleCompatCheck();
      } catch (e) {
        toast((e && e.message) || 'No se pudo cargar el siguiente episodio.');
      }
    }
    toast(epLabel());
    showRatingNotice();
    poke();
  }
  /** Entra o sale de pantalla completa. */
  function toggleFs() {
    const sh = shell(); if (!sh) return;
    if (document.fullscreenElement) {
      try { if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock(); } catch (e) {}
      document.exitFullscreen();
      return;
    }
    if (sh.requestFullscreen) {
      const r = sh.requestFullscreen({ navigationUI: 'hide' });
      if (r && r.then) r.then(lockLandscape).catch(() => { try { sh.requestFullscreen(); } catch (e) {} });
      if (r && r.catch) r.catch(() => {});
    }
    // En iOS no se llama a video.webkitEnterFullscreen: eso abre el
    // reproductor nativo de Safari y tapa los controles de Video.js.
  }
  /** Activa o quita la ventana flotante (Picture in Picture) del video. */
  async function togglePip() {
    const v = videoEl(); if (!v) return;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await v.requestPictureInPicture();
    } catch (e) { toast('Este navegador no permitió la ventana flotante (PiP).'); }
  }

  /* ---------- Miniaturas al deslizar la barra de progreso ---------- */
  let pv = null, pvHls = null, pvSrcKey = '', pvBroken = false, pvSeeking = false, pvPending = null, pvLastReq = 0;

  /** Devuelve la miniatura propia de un título para un instante (campo seek_thumbs), si la trae. */
  function catalogThumb(time, dur) {
    // Miniaturas propias del título: seek_thumbs = [url, …] en orden
    // (una por tramo) o [{ t: segundos, src: url }, …].
    const list = item && item.seek_thumbs;
    if (!list || !list.length) return null;
    if (typeof list[0] === 'string') {
      if (!dur) return null;
      const i = Math.min(list.length - 1, Math.floor((time / dur) * list.length));
      return list[i];
    }
    let best = null;
    list.forEach(o => { if (o && o.src && (o.t || 0) <= time) best = o.src; });
    return best || (list[0] && list[0].src) || null;
  }
  /** Muestra la miniatura de la barra de progreso como imagen. */
  function showPrevImg(src) {
    const img = el('npPrevImg'), cv = el('npPrevCanvas');
    if (img) { if (img.getAttribute('src') !== src) img.src = src; img.hidden = false; }
    if (cv) cv.style.display = 'none';
  }
  /** Muestra la miniatura de la barra de progreso como lienzo (fotograma capturado del video). */
  function showPrevCanvas() {
    const img = el('npPrevImg'), cv = el('npPrevCanvas');
    if (img) img.hidden = true;
    if (cv) cv.style.display = 'block';
  }
  /** Muestra el fondo o el póster del título como miniatura cuando no se pudo capturar el fotograma. */
  function fallbackThumb() {
    if (item && (item.backdrop_path || item.poster_path)) showPrevImg(item.backdrop_path || item.poster_path);
  }
  /** Crea el <video> oculto que captura fotogramas para las miniaturas de la barra (solo la primera vez que se toca). */
  function ensurePreviewVideo() {
    if (pv || pvBroken || !item) return;
    if (item.provider) { fallbackThumb(); return; }
    let first;
    try { first = directSrcFor(item)[0]; } catch (e) { fallbackThumb(); return; }
    if (!first) { fallbackThumb(); return; }
    pv = document.createElement('video');
    pv.muted = true; pv.preload = 'auto'; pv.playsInline = true;
    pv.setAttribute('crossorigin', 'anonymous');
    pv.style.display = 'none';
    document.body.appendChild(pv);
    pvSrcKey = first.src;
    if (/\.m3u8($|\?)/i.test(first.src) && !pv.canPlayType('application/vnd.apple.mpegurl')) {
      if (typeof Hls !== 'undefined' && Hls.isSupported()) {
        pvHls = new Hls({ maxBufferLength: 2, maxMaxBufferLength: 4, capLevelToPlayerSize: true });
        pvHls.loadSource(first.src);
        pvHls.attachMedia(pv);
      } else { pvBroken = true; return; }
    } else {
      pv.src = first.src;
    }
    pv.addEventListener('loadedmetadata', () => {
      if (pvPending != null) { const t = pvPending; pvPending = null; pvSeeking = false; requestPreviewSeek(t); }
    });
    pv.addEventListener('seeked', () => {
      pvSeeking = false;
      drawPreviewFrame();
      if (pvPending != null && Math.abs(pvPending - pv.currentTime) > 0.6) {
        const t = pvPending; pvPending = null; requestPreviewSeek(t);
      } else pvPending = null;
    });
    pv.addEventListener('error', () => { pvBroken = true; fallbackThumb(); }, true);
  }
  /** Pinta el fotograma actual del video oculto en el lienzo de la miniatura; si el origen lo bloquea (CORS), usa el fondo del título. */
  function drawPreviewFrame() {
    const cv = el('npPrevCanvas'); if (!cv || !pv) return;
    try {
      const ctx = cv.getContext('2d');
      ctx.drawImage(pv, 0, 0, cv.width, cv.height);
      // Si el lienzo quedó contaminado por CORS, esto lanza y caemos al fondo del título
      ctx.getImageData(0, 0, 1, 1);
      showPrevCanvas();
    } catch (e) { pvBroken = true; fallbackThumb(); }
  }
  /** Pide al video oculto que salte a un instante para capturar su fotograma (con límite para no saturarlo). */
  function requestPreviewSeek(t) {
    if (!pv || pvBroken) return;
    const now = Date.now();
    if (pvSeeking && now - pvLastReq > 1200) pvSeeking = false; // un «seeked» perdido no debe bloquear
    if (pvSeeking || now - pvLastReq < 90) { pvPending = t; return; }
    pvLastReq = now; pvSeeking = true;
    try { pv.currentTime = t; } catch (e) { pvSeeking = false; pvBroken = true; fallbackThumb(); }
  }
  /** Actualiza la miniatura de la barra para un instante: primero la propia del título y, si no hay, el fotograma capturado. */
  function updateThumb(time, dur) {
    const own = catalogThumb(time, dur);
    if (own) { showPrevImg(own); return; }
    if (pvBroken) { fallbackThumb(); return; }
    ensurePreviewVideo();
    if (pv) requestPreviewSeek(time);
    else fallbackThumb();
  }
  /** Limpia la vista previa de miniaturas y destruye el video oculto (al cerrar el reproductor). */
  function resetPreview() {
    pvPending = null; pvSeeking = false; pvBroken = false; pvSrcKey = '';
    if (pvHls) { try { pvHls.destroy(); } catch (e) {} pvHls = null; }
    if (pv) { try { pv.pause(); pv.removeAttribute('src'); pv.load(); pv.remove(); } catch (e) {} pv = null; }
    const cv = el('npPrevCanvas');
    if (cv) { const ctx = cv.getContext('2d'); if (ctx) ctx.clearRect(0, 0, cv.width, cv.height); }
    const img = el('npPrevImg'); if (img) { img.hidden = true; img.removeAttribute('src'); }
  }

  /* ---------- Barra de progreso (arrastrable) ---------- */
  /**
   * Devuelve 1 si el reproductor está girado 90° horario, -1 si es
   * antihorario y 0 si no hay giro. Se mira la matriz CSS real, no solo
   * la clase `force-landscape`: si el navegador no aplica el giro (por
   * ejemplo al entrar en fullscreen), la barra sigue horizontal.
   */
  function playerRotation() {
    const sh = shell();
    if (!sh) return 0;
    try {
      const transform = getComputedStyle(sh).transform;
      if (!transform || transform === 'none') return 0;
      const match = /matrix\(([^)]+)\)/.exec(transform);
      if (match) {
        const parts = match[1].split(',').map(Number);
        const a = parts[0] || 0;
        const b = parts[1] || 0;
        if (Math.abs(b) > Math.abs(a) + 0.05) return b > 0 ? 1 : -1;
        return 0;
      }
    } catch (e) {}
    return sh.classList.contains('force-landscape') ? 1 : 0;
  }
  /** Convierte la posición del puntero sobre la barra en un avance de 0 a 1. */
  function seekRatio(e) {
    const bar = el('npSeek');
    const r = bar.getBoundingClientRect();
    // En portrait móvil el reproductor se gira 90°: la barra horizontal
    // pasa a ser vertical en pantalla y hay que leer clientY, no clientX.
    const rotation = playerRotation();
    let raw;
    if (rotation > 0) {
      raw = (e.clientY - r.top) / Math.max(1, r.height);
    } else if (rotation < 0) {
      raw = 1 - (e.clientY - r.top) / Math.max(1, r.height);
    } else {
      raw = (e.clientX - r.left) / Math.max(1, r.width);
    }
    return Math.min(1, Math.max(0, raw));
  }
  /** Coloca la tarjeta de la miniatura sobre la barra, sin que se salga por los bordes. */
  function placeTip(ratio) {
    const bar = el('npSeek'), tip = el('npTip');
    // offsetWidth es el ancho local de la barra; getBoundingClientRect()
    // devuelve la caja girada (alto/ancho intercambiados) en móvil.
    const w = bar.offsetWidth || bar.clientWidth || bar.getBoundingClientRect().width;
    const half = Math.min(90, w / 2);
    const px = Math.min(w - half, Math.max(half, ratio * w));
    tip.style.left = px + 'px';
  }
  /** Al pasar el cursor o arrastrar la barra, muestra la miniatura y el tiempo de ese punto (y mueve el relleno si se está arrastrando). */
  function seekPreview(e, moveFill) {
    if (!player || isLivePlayback()) return;
    const ratio = seekRatio(e);
    const total = progressDuration();
    const dur = isFinite(total) && total > 0 ? total : (player.duration() || 0);
    if (moveFill) el('npFill').style.width = ratio * 100 + '%';
    const tt = el('npTipTime');
    if (tt) tt.textContent = fmtT(ratio * dur);
    placeTip(ratio);
    if (isFinite(dur) && dur > 0) updateThumb(ratio * dur, dur);
    if (moveFill) el('npCur').textContent = fmtT(ratio * dur);
  }
  /** Decide si un salto largo necesita una sesión de ffmpeg nueva (HEVC/transcode) o un seek nativo. */
  function seekServerMode() {
    if (!currentMeta) return "transcode";
    if (currentMeta.hevcClient) return "copy";
    const compat = compatMode(currentMeta);
    if (currentMeta.nativeCopy || compat === "copy-native") return "copy";
    if (currentMeta.remux || compat === "remux") return "copy";
    return "transcode";
  }
  /** Aplica una sesión de búsqueda (nueva o reutilizada) y salta al punto pedido. */
  function useSeekSession(result, mode, autoplay = true) {
    const previousToken = transcodeToken;
    setTranscodeSession(result.url);
    if (previousToken && previousToken !== transcodeToken) stopToken(previousToken);
    destroyHevcHls();
    playbackOffset = result.start;
    const compat = currentMeta ? compatMode(currentMeta) : "direct";
    const nativeCopy = mode === "copy" && (!!(currentMeta && currentMeta.nativeCopy) || compat === "copy-native");
    const remux = mode === "copy" && !nativeCopy;
    currentMeta = {
      ...(currentMeta || {}),
      src: result.url,
      type: "application/x-mpegURL",
      codec: mode === "copy" ? String((currentMeta && currentMeta.codec) || "H265") : "H264",
      transcoded: true,
      remux,
      nativeCopy,
      hevcClient: false,
      startOffset: result.start,
    };
    resumePct = null;
    applySources([currentMeta]);
    setupCast();
    applySubtitles(currentMeta.subtitles);
    schedulePresence();
    // No se fuerza currentTime(0) justo después de player.src: en algunos
    // navegadores el nuevo tech todavía no tiene metadatos y el salto se
    // perdía, dejando readyState 0. El HLS generado ya empieza en 0.
    if (autoplay) {
      const pr = player.play();
      if (pr && pr.catch) pr.catch(() => {});
    } else {
      try { player.pause(); } catch (e) {}
    }
    updateSeek();
  }
  /** Salta a un segundo absoluto; si está fuera del HLS ya generado, pide una sesión nueva. */
  async function seekToAbsolute(absolute) {
    if (!player || isLivePlayback()) return;
    const total = progressDuration();
    if (!total || !isFinite(total) || total <= 0) return;
    const target = Math.max(0, Math.min(total - 0.1, Number(absolute) || 0));
    const relative = target - playbackOffset;
    const currentStream = currentMeta;
    const serverSeek = !!currentStream && (
      currentStream.transcoded ||
      currentStream.remux ||
      currentStream.nativeCopy ||
      (isHevcMeta(currentStream) && compatMode(currentStream) !== "direct")
    );
    const available = streamDurationSeconds();
    const window = seekWindowAbs();
    const canSeekLocally = window
      ? target >= window.start - 0.25 && target <= window.end - 0.25
      : relative >= 0 && (available > 0 ? relative <= available - 0.25 : !serverSeek);
    if (canSeekLocally) {
      // El usuario se ha quedado dentro del tramo ya disponible: se
      // descarta cualquier salto de servidor pendiente.
      if (seekBusy) {
        seekRun++;
        seekSession++;
        seekBusy = false;
        seekQueued = null;
        seekTarget = null;
        const sh = shell(); if (sh) sh.classList.remove("loading");
      }
      try { player.currentTime(relative); } catch (e) {}
      updateSeek();
      return;
    }
    // Un MP4/H.264 directo no necesita ffmpeg: el propio navegador busca.
    if (!serverSeek) {
      try { player.currentTime(Math.max(0, relative)); } catch (e) {}
      return;
    }
    // Ya hay una sesión preparándose: se guarda el último punto pedido.
    // No se lanzan dos ffmpeg en paralelo (el servidor tiene un límite).
    if (seekBusy) {
      seekQueued = target;
      seekTarget = target;
      updateSeek();
      return;
    }

    const run = ++seekRun;
    const resumeAfter = !player.paused();
    let nextTarget = target;
    let firstAttempt = true;
    seekBusy = true;
    seekTarget = target;
    try {
      while (nextTarget != null && isOpen && run === seekRun) {
        const seq = ++seekSession;
        if (resumeAfter) { try { player.pause(); } catch (e) {} }
        toast("Preparando el salto al punto elegido…");
        const sh = shell(); if (sh) sh.classList.add("loading");
        // Un margen mínimo agrupa varios toques seguidos en la barra: si
        // el usuario cambia de idea antes de que arranque ffmpeg, solo se
        // convierte el último punto.
        if (firstAttempt) {
          firstAttempt = false;
          await new Promise(resolve => setTimeout(resolve, 240));
          if (run !== seekRun) break;
          if (seekQueued != null) {
            nextTarget = seekQueued;
            seekQueued = null;
            seekTarget = nextTarget;
            updateSeek();
          }
        }
        try {
          const result = await requestSeekSession(nextTarget);
          // Si mientras se preparaba llegó otro salto o se cerró el
          // reproductor, esta sesión ya no sirve: se libera.
          if (run !== seekRun) {
            await stopToken(transcodeTokenOf(result.url));
            break;
          }
          if (!isOpen || seq !== seekSession || seekQueued != null) {
            await stopToken(transcodeTokenOf(result.url));
          } else {
            useSeekSession(result, result.mode, resumeAfter);
            seekTarget = null;
            try {
              console.info("[dflix:player]", JSON.stringify({
                event: "seek-transcode",
                title: item && item.title,
                start: result.start,
                mode: result.mode,
                audio: result.audio || null,
                audioIndex: result.audioIndex,
                url: result.url,
              }));
            } catch (e) {}
          }
        } catch (e) {
          if (run === seekRun && seq === seekSession && seekQueued == null) {
            if (resumeAfter) {
              const again = player.play();
              if (again && again.catch) again.catch(() => {});
            }
            toast((e && e.message) || "No se pudo saltar a ese punto.");
          }
        }
        if (run !== seekRun) break;
        // Si el usuario pidió otro punto mientras tanto, gana el último.
        nextTarget = seekQueued;
        seekQueued = null;
        if (nextTarget != null) { seekTarget = nextTarget; updateSeek(); }
      }
    } finally {
      if (run === seekRun) {
        seekBusy = false;
        seekQueued = null;
        seekTarget = null;
        const shellEl = shell(); if (shellEl) shellEl.classList.remove("loading");
        updateSeek();
      }
    }
  }
  /** Convierte una posición de la barra (0-1) en un salto real del stream. */
  async function seekToRatio(ratio) {
    if (!player || isLivePlayback()) return;
    const total = progressDuration();
    const fallback = streamDurationSeconds();
    const dur = isFinite(total) && total > 0 ? total : fallback;
    if (!dur || !isFinite(dur)) return;
    await seekToAbsolute(dur * ratio);
  }
  /** Conecta los eventos de la barra de progreso: arrastrar para buscar, soltar para saltar. */
  function bindSeek() {
    const bar = el('npSeek'); if (!bar) return;
    bar.addEventListener('pointerdown', e => {
      if (!player || fallback || isLivePlayback()) return;
      scrubbing = true;
      lastSeekRatio = seekRatio(e);
      bar.classList.add('scrub');
      try { bar.setPointerCapture(e.pointerId); } catch (err) { /* Safari antiguo */ }
      seekPreview(e, true);
      poke();
    });
    bar.addEventListener('pointermove', e => {
      if (!player || fallback) return;
      // Al pasar el cursor también se ve la miniatura, sin mover el avance
      if (scrubbing) lastSeekRatio = seekRatio(e);
      seekPreview(e, scrubbing);
      if (scrubbing) poke();
    });
    const end = async e => {
      if (!scrubbing) return;
      scrubbing = false;
      bar.classList.remove('scrub');
      if (player) {
        // pointerup puede llegar fuera de la barra: seekRatio lo acota.
        lastSeekRatio = seekRatio(e);
        await seekToRatio(lastSeekRatio);
        saveProgress();
      }
      updateSeek();
    };
    bar.addEventListener('pointerup', end);
    bar.addEventListener('pointercancel', async () => {
      if (!scrubbing) return;
      scrubbing = false;
      bar.classList.remove('scrub');
      // Si el navegador cancela el gesto (por ejemplo al girar), se
      // respeta el último punto que el dedo marcó en la barra.
      if (player) {
        await seekToRatio(lastSeekRatio);
        saveProgress();
      }
      updateSeek();
    });
  }

  /* ---------- Eventos de la interfaz ---------- */
  /** Conecta todos los botones y atajos del reproductor (reproducir, ±10 s, siguiente, volumen, velocidad, PiP, pantalla completa y teclado). */
  function bind() {
    const sh = shell(); if (!sh) return;
    el('npPlayBtn').addEventListener('click', togglePlay);
    el('npPlayBig').addEventListener('click', togglePlay);
    el('npBack10').addEventListener('click', () => seekBy(-10));
    el('npFwd10').addEventListener('click', () => seekBy(10));
    el('npNext').addEventListener('click', nextEpisode);
    el('npFsBtn').addEventListener('click', toggleFs);
    const fsBtn = el('npFsBtn');
    if (fsBtn && !sh.requestFullscreen) fsBtn.hidden = true;
    el('npPipBtn').addEventListener('click', togglePip);
    el('npRestartBtn').addEventListener('click', () => {
      if (!player || !item) return;
      Store.data.progress[keyOf(item)] = 0; Store.save();
      try { player.currentTime(0); } catch (e) {}
      const pr = player.play(); if (pr && pr.catch) pr.catch(() => {});
      poke();
    });
    el('npMuteBtn').addEventListener('click', () => {
      if (!player) return;
      if (player.muted() || player.volume() === 0) { player.muted(false); if (player.volume() === 0) player.volume(lastVol || 1); }
      else { lastVol = player.volume(); player.muted(true); }
      syncVolIcon(); poke();
    });
    el('npVol').addEventListener('input', e => {
      if (!player) return;
      const v = parseFloat(e.target.value);
      player.volume(v); player.muted(v === 0);
      if (v > 0) lastVol = v;
      syncVolIcon();
    });
    const speedWrap = el('npSpeedWrap');
    el('npSpeedBtn').addEventListener('click', e => { e.stopPropagation(); speedWrap.classList.toggle('open'); poke(); });
    speedWrap.addEventListener('click', e => {
      const subtitle = e.target.closest('[data-sub]');
      if (subtitle) {
        applySubtitleMode(subtitle.dataset.sub, true);
        speedWrap.classList.remove('open');
        poke();
        return;
      }
      const b = e.target.closest('[data-speed]'); if (!b || !player) return;
      const rate = parseFloat(b.dataset.speed);
      player.playbackRate(rate);
      speedWrap.querySelectorAll('[data-speed]').forEach(x => x.classList.toggle('on', x === b));
      speedWrap.classList.remove('open');
      poke();
    });
    document.addEventListener('click', e => { if (speedWrap && !e.target.closest('#npSpeedWrap')) speedWrap.classList.remove('open'); });

    // Tocar la imagen: un toque reproduce/pausa; doble toque salta ±10 s
    sh.addEventListener('click', e => {
      if (fallback) return;
      if (e.target.closest('.np-top,.np-bottom,.np-center,.np-menu,button,input')) return;
      poke();
      if (clickTimer) {
        clearTimeout(clickTimer); clickTimer = null;
        const r = sh.getBoundingClientRect(), x = e.clientX - r.left;
        if (x < r.width / 3) seekBy(-10);
        else if (x > (r.width * 2) / 3) seekBy(10);
        else togglePlay();
      } else {
        clickTimer = setTimeout(() => { clickTimer = null; togglePlay(); }, 260);
      }
    });
    ['pointermove', 'pointerdown', 'touchstart'].forEach(ev => sh.addEventListener(ev, poke, { passive: true }));

    document.addEventListener('keydown', e => {
      if (!isOpen || fallback || !player) return;
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === ' ' || e.key === 'k') { e.preventDefault(); togglePlay(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); seekBy(10); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); seekBy(-10); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); player.volume(Math.min(1, player.volume() + 0.1)); syncVolIcon(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); player.volume(Math.max(0, player.volume() - 0.1)); syncVolIcon(); }
      else if (e.key === 'f') toggleFs();
      else if (e.key === 'm') el('npMuteBtn').click();
    });
    bindSeek();
    bindOrientation();
    const castBtn = el('npCastBtn');
    if (castBtn) {
      castBtn.addEventListener('click', toggleCast);
      syncCastButton();
    }
    const pipBtn = el('npPipBtn');
    if (pipBtn && !document.pictureInPictureEnabled) pipBtn.disabled = true;
  }
  bind();

  /* Al cerrar o abandonar la página se libera la conversión activa; si no,
     el servidor la mantiene ocupada hasta que expire por inactividad y los
     siguientes seeks se quedan sin hueco. */
  function releaseTranscodeOnLeave(event) {
    if (event && event.persisted) return;
    stopPresence(true);
    const token = transcodeToken;
    const origin = transcodeOrigin;
    transcodeToken = null;
    transcodeOrigin = null;
    stopToken(token, origin);
  }
  window.addEventListener('pagehide', releaseTranscodeOnLeave);
  window.addEventListener('beforeunload', releaseTranscodeOnLeave);

  return { open, close, get isOpen() { return isOpen; } };
})();
