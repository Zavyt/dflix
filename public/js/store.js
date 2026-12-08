/* =====================================================================
   Autor: Antonio Mirabal · Creado: 2026-11-24 · Migrado a Bun + Elysia: 2026-11-25
   STORE — cuenta y perfiles locales (solo almacenamiento local)
   ---------------------------------------------------------------------
   Todo vive en localStorage, en este navegador, como en Netflix pero
   sin servidor: una CUENTA con varios PERFILES, y cada perfil guarda
   su propia lista, favoritos, historial, avance y calificaciones.

   Estructura guardada (clave dflix.v1):
     account:  { name, pin }            nombre y PIN opcional de la cuenta
     profiles: [ { id, name, emoji, color, pin, adult, kids, maxAge } ]
               maxAge es el límite de edad del perfil: null = sin
               límite; un número = edad máxima del contenido visible
               según su clasificación (ver rating.js). El modo
               infantil (kids) lo fija en 12 años.
     activeProfileId: id del perfil en uso
     library:  { [profileId]: { favorites, watchlist, ratings,
                                history, progress, notifications } }
     favorites / watchlist / ratings / history / progress / notifications:
               la biblioteca «en vivo» del perfil activo (la app lee y
               escribe aquí; al cambiar de perfil se intercambia con
               el cajón correspondiente de library). notifications es
               la bandeja de avisos del perfil: se guarda aquí para
               que los avisos sigan esperando aunque el usuario vuelva
               días después (ver notifications.js).
     notifSeed: { [profileId]: true }  perfiles que ya recibieron los
               avisos de bienvenida (para no sembrarlos dos veces)
     settings: { source, apiKey }       fuente de datos (TMDB / demo)

   Migración: si venías de la versión de un solo perfil, ese perfil se
   crea automáticamente con tu nombre y conserva tu lista e historial.
   ===================================================================== */
const Store = (() => {
  const KEY = 'dflix.v1';
  /* Avatares ilustrados de Dflix. Se guarda solo el id en el perfil;
     la ruta se resuelve aquí para que funcione también en /titulo/... */
  const AVATARS = [
    { id: 'zorro', file: 'avatar-zorro-512.png', label: 'Zorro' },
    { id: 'panda', file: 'avatar-panda-512.png', label: 'Panda' },
    { id: 'panda-rojo', file: 'avatar-panda-rojo-512.png', label: 'Panda rojo' },
    { id: 'oso', file: 'avatar-oso-512.png', label: 'Oso' },
    { id: 'conejo', file: 'avatar-conejo-512.png', label: 'Conejo' },
    { id: 'gato', file: 'avatar-gato-512.png', label: 'Gato' },
    { id: 'rana', file: 'avatar-rana-512.png', label: 'Rana' },
    { id: 'buho', file: 'avatar-buho-512.png', label: 'Búho' },
  ];
  const AVATAR_BY_ID = new Map(AVATARS.map((a) => [a.id, a]));
  const LEGACY_AVATARS = {
    '🦊': 'zorro', '🐼': 'panda', '🐻': 'oso', '🐸': 'rana',
    '🦉': 'buho', '🐱': 'gato', '🐶': 'zorro', '🐰': 'conejo',
    '🦁': 'panda-rojo', '🐯': 'panda-rojo', '🐙': 'buho', '🦄': 'conejo',
    '🦖': 'panda-rojo', '🚀': 'zorro', '🎧': 'buho', '⚽': 'oso',
    '🍕': 'panda', '👾': 'rana',
  };
  /** Convierte emojis viejos, nombres de archivo o ids al id de avatar actual. */
  function normalizeAvatar(value) {
    const raw = String(value == null ? '' : value).trim();
    if (AVATAR_BY_ID.has(raw)) return raw;
    if (LEGACY_AVATARS[raw]) return LEGACY_AVATARS[raw];
    const file = /avatar-([a-z-]+)-512\.png/i.exec(raw);
    if (file && AVATAR_BY_ID.has(file[1].toLowerCase())) return file[1].toLowerCase();
    let hash = 0;
    for (let i = 0; i < raw.length; i++) hash = (hash * 31 + raw.charCodeAt(i)) >>> 0;
    return AVATARS[hash % AVATARS.length].id;
  }
  /** Ruta pública del avatar de un perfil. */
  function avatarSrc(value) {
    const avatar = AVATAR_BY_ID.get(normalizeAvatar(value)) || AVATARS[0];
    return '/assets/avatars/' + avatar.file;
  }
  const emptyLibrary = () => ({ favorites: [], watchlist: [], ratings: {}, history: [], progress: {}, notifications: [] });
  const defaults = () => ({
    profile: { name: 'Antonio' },           // legado (v1): nombre del único perfil
    account: { name: '', pin: '' },
    profiles: [],
    activeProfileId: null,
    library: {},
    favorites: [], watchlist: [], ratings: {}, history: [], progress: {}, notifications: [],
    notifSeed: {},
    settings: { source: 'provider', apiKey: '' }
  });
  let data = defaults();
  let persistent = true;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) data = Object.assign(defaults(), JSON.parse(raw));
  } catch (e) { persistent = false; }
  if (!data.account) data.account = { name: '', pin: '' };
  if (!data.library) data.library = {};
  if (!data.notifSeed) data.notifSeed = {};
  if (!Array.isArray(data.notifications)) data.notifications = [];
  if (!Array.isArray(data.profiles)) data.profiles = [];

  let uidSeq = 0;
  /** Genera un id único para un perfil nuevo. */
  function uid() { uidSeq++; return 'p' + Date.now().toString(36) + uidSeq.toString(36) + Math.floor(Math.random() * 1296).toString(36); }

  /** Copia la biblioteca en vivo del perfil activo (favoritos, lista, historial, avance y avisos). */
  function snapshotLibrary() {
    return {
      favorites: data.favorites.slice(),
      watchlist: data.watchlist.slice(),
      ratings: Object.assign({}, data.ratings),
      history: data.history.map(h => Object.assign({}, h)),
      progress: Object.assign({}, data.progress),
      notifications: (data.notifications || []).map(n => Object.assign({}, n))
    };
  }
  /** Carga en vivo la biblioteca guardada de un perfil (la pone como la activa). */
  function loadLibrary(id) {
    const lib = data.library[id] || emptyLibrary();
    data.favorites = (lib.favorites || []).slice();
    data.watchlist = (lib.watchlist || []).slice();
    data.ratings = Object.assign({}, lib.ratings || {});
    data.history = (lib.history || []).map(h => Object.assign({}, h));
    data.progress = Object.assign({}, lib.progress || {});
    data.notifications = (lib.notifications || []).map(n => Object.assign({}, n));
  }
  /** Devuelve el perfil activo (o el primero, si no hay ninguno marcado). */
  function activeProfile() {
    return data.profiles.find(p => p.id === data.activeProfileId) || data.profiles[0] || null;
  }
  /* Crea el primer perfil a partir de los datos de la v1 (un solo
     usuario) para no perder la lista ni el historial de nadie. */
  /** Crea el primer perfil (desde los datos de la versión de un solo usuario, si los hay) y deja lista la biblioteca activa. */
  function ensureProfiles() {
    if (!data.profiles.length) {
      const first = {
        id: uid(),
        name: (data.profile && data.profile.name) || 'Antonio',
        emoji: 'zorro',
        color: '#ff4d3d',
        pin: '',
        adult: true,
        kids: false,
        maxAge: null
      };
      data.profiles = [first];
      data.activeProfileId = first.id;
      data.library[first.id] = snapshotLibrary();
      if (!data.account.name) data.account.name = first.name;
      save();
      return;
    }
    if (!data.profiles.some(p => p.id === data.activeProfileId)) {
      data.activeProfileId = data.profiles[0].id;
    }
    let migratedAvatar = false;
    // Perfiles viejos con emoji: se convierten al avatar ilustrado.
    data.profiles.forEach(p => {
      const avatar = normalizeAvatar(p.emoji);
      if (p.emoji !== avatar) { p.emoji = avatar; migratedAvatar = true; }
      if (String(p.color || '').toLowerCase() === '#00d9a6') { p.color = '#ff4d3d'; migratedAvatar = true; }
    });
    // Perfiles creados antes del filtro por edad: sin límite, salvo
    // los infantiles, que quedan en 12 años (ver rating.js).
    data.profiles.forEach(p => { if (p.maxAge === undefined) p.maxAge = p.kids ? 12 : null; });
    if (migratedAvatar) save();
    // La biblioteca en vivo debe ser la del perfil activo.
    if (data.library[data.activeProfileId]) loadLibrary(data.activeProfileId);
    else data.library[data.activeProfileId] = snapshotLibrary();
  }
  /** Cambia al perfil indicado: guarda la biblioteca del actual y carga la del nuevo. */
  function switchProfile(id) {
    if (!data.profiles.some(p => p.id === id)) return false;
    if (data.activeProfileId && data.library) data.library[data.activeProfileId] = snapshotLibrary();
    data.activeProfileId = id;
    loadLibrary(id);
    const p = activeProfile();
    if (p) data.profile.name = p.name; // compatibilidad con la v1
    save();
    return true;
  }
  /** Guarda toda la cuenta (perfiles, bibliotecas y ajustes) en localStorage. */
  function save() {
    // Antes de guardar, la biblioteca en vivo queda respaldada en su cajón.
    if (data.activeProfileId) data.library[data.activeProfileId] = snapshotLibrary();
    try { localStorage.setItem(KEY, JSON.stringify(data)); }
    catch (e) { persistent = false; }
  }
  /** Borra todos los datos locales de Dflix y vuelve a crear el primer perfil. */
  function wipe() {
    data = defaults();
    try { localStorage.removeItem(KEY); } catch (e) {}
    ensureProfiles();
    save();
  }
  ensureProfiles();
  return {
    get data() { return data; },
    save, wipe, uid, activeProfile, switchProfile, emptyLibrary,
    avatars: AVATARS, normalizeAvatar, avatarSrc,
    get persistent() { return persistent; }
  };
})();

/* Clave única de un título en las listas y el avance del perfil:
   su tipo y su id, por ejemplo «movie:693134» o «tv:71446». */
const keyOf = item => item.media_type + ':' + item.id;
