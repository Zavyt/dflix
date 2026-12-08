/* =====================================================================
   Autor: Antonio Mirabal · Creado: 2026-11-24 · Migrado a Bun + Elysia: 2026-11-25
   PERFILES — pantalla previa «¿Quién está viendo?», PIN y editor
   ---------------------------------------------------------------------
   Como en Netflix: al abrir Dflix eliges perfil (cada uno con su
   nombre, avatar, color, PIN opcional, permiso de contenido para
   adultos, modo infantil y límite de edad según la clasificación de
   cada título — ver rating.js), y todo se guarda solo en este navegador
   (localStorage, ver store.js). Desde aquí también se edita cualquier
   perfil; la pantalla se abre al cargar la página y desde
   «Cambiar de perfil» en el panel de perfil.
   ===================================================================== */
const Profiles = (() => {
  const AVATARS = (typeof Store !== 'undefined' && Store.avatars) ? Store.avatars : [];
  const COLORS = ['#ff4d3d', '#ff8a3d', '#ffb340', '#e84343', '#c04bff', '#ff5fa2', '#3dc8a8', '#4d8dff', '#f5c518', '#a8e063'];
  const MAX_PROFILES = 5;
  /** Devuelve la imagen del avatar de un perfil (con respaldo de texto si falta). */
  function avatarImg(value, label) {
    const id = Store.normalizeAvatar(value);
    const avatar = AVATARS.find(a => a.id === id) || AVATARS[0];
    if (!avatar) return '<span class="ps-avatar-fallback">' + esc(label || 'D') + '</span>';
    return '<img class="ps-avatar-img" src="' + esc(Store.avatarSrc(id)) + '" alt="' + esc(label || avatar.label) + '" loading="lazy" />';
  }

  const screen = () => $('#profilesScreen');
  let manageMode = false;
  let entered = false;
  let gateOnly = false;  // la pantalla se mostró solo para pedir un PIN
  let pinState = null;   // { pin, title, sub, onOk }
  let pinEntry = '';
  let editingId = null;  // null = crear perfil nuevo
  let draft = null;

  /* ---------------- Pantalla de selección ---------------- */
  /** Pinta la pantalla «¿Quién está viendo?» con las tarjetas de los perfiles (o el editor, si no hay ninguno). */
  function renderPicker() {
    const list = Store.data.profiles;
    const grid = $('#psGrid'); if (!grid) return;
    $('#psTitle').textContent = manageMode ? 'Administrar perfiles' : '¿Quién está viendo?';
    $('#psSub').textContent = manageMode
      ? 'Toca un perfil para editar su nombre, avatar, PIN y permisos.'
      : 'Elige tu perfil para entrar. Tu lista, tu historial y tu avance son solo tuyos.';
    $('#psManage').textContent = manageMode ? 'Listo' : 'Administrar perfiles';
    let html = list.map(p =>
      '<button class="ps-tile" data-profile="' + esc(p.id) + '" aria-label="' + (manageMode ? 'Editar perfil ' : 'Entrar como ') + esc(p.name) + '">' +
        '<span class="ps-avatar" style="--avatar-color:' + esc(p.color || '#ff4d3d') + '">' + avatarImg(p.emoji, p.name) +
          (manageMode ? '<span class="ps-edit-badge" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg></span>' : '') +
        '</span>' +
        '<span class="ps-name">' + esc(p.name) + '</span>' +
        '<span class="ps-tags">' +
          (p.pin ? '<span class="ps-tag"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>PIN</span>' : '') +
          (p.kids ? '<span class="ps-tag kids">Infantil</span>' : (typeof Rating !== 'undefined' && Rating.limitFor(p) != null ? '<span class="ps-tag">Hasta ' + Rating.limitFor(p) + ' años</span>' : '')) +
        '</span>' +
      '</button>').join('');
    if (list.length < MAX_PROFILES) {
      html += '<button class="ps-tile ps-add" data-profile-add aria-label="Agregar perfil">' +
        '<span class="ps-avatar"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg></span>' +
        '<span class="ps-name">Agregar perfil</span><span class="ps-tags"></span></button>';
    }
    grid.innerHTML = html;
    if (!list.length) openEditor(null);
  }
  /** Muestra la pantalla de selección de perfil y bloquea el scroll de la página. */
  function showPicker() {
    manageMode = false;
    closePin();
    const s = screen(); if (!s) return;
    s.hidden = false;
    document.body.style.overflow = 'hidden';
    renderPicker();
  }
  /** Oculta la pantalla de selección de perfil y devuelve el scroll. */
  function hidePicker() {
    const s = screen(); if (s) s.hidden = true;
    document.body.style.overflow = '';
  }
  /** Elige un perfil: si está en modo administrar lo edita; si tiene PIN lo pide; si no, entra directo. */
  function chooseProfile(id) {
    const p = Store.data.profiles.find(x => x.id === id);
    if (!p) return;
    if (manageMode) { openEditor(id); return; }
    if (p.pin) { askPin({ pin: p.pin, title: 'Hola, ' + p.name, sub: 'Este perfil tiene PIN. Ingresa los 4 dígitos para entrar.', onOk: () => enterWith(id) }); return; }
    enterWith(id);
  }
  /** Entra con un perfil: lo activa en el Store, cierra la pantalla y repinta la app con sus datos. */
  function enterWith(id) {
    Store.switchProfile(id);
    entered = true;
    hidePicker();
    const p = Store.activeProfile();
    toast('Hola, ' + (p ? p.name : '') + ' 👋');
    if (typeof onProfileChanged === 'function') onProfileChanged();
  }

  /* ---------------- PIN (teclado en pantalla) ---------------- */
  /** Muestra el teclado PIN en pantalla para un perfil o para la configuración (con título, texto y qué hacer al acertar). */
  function askPin(opts) {
    pinState = opts; pinEntry = '';
    $('#psPinTitle').textContent = opts.title || 'Ingresa tu PIN';
    $('#psPinSub').textContent = opts.sub || '';
    $('#psPinError').textContent = '';
    $('#psPin').hidden = false;
    $('#psPicker').hidden = true;
    renderPinDots();
  }
  /** Cierra el teclado PIN y vuelve a la pantalla de perfiles (o la oculta si solo se había abierto para el PIN). */
  function closePin() {
    pinState = null; pinEntry = '';
    const pin = $('#psPin'); if (pin) pin.hidden = true;
    const pk = $('#psPicker'); if (pk) pk.hidden = false;
    if (gateOnly) { gateOnly = false; hidePicker(); }
  }
  /* Muestra la pantalla solo con el teclado PIN (para proteger la
     configuración de la cuenta o un cambio de perfil desde ajustes). */
  /** Muestra la pantalla solo con el teclado PIN (para proteger la configuración de la cuenta). */
  function showPinGate() {
    gateOnly = true;
    const s = screen(); if (!s) return;
    s.hidden = false;
    document.body.style.overflow = 'hidden';
  }
  /** Pinta los 4 puntos del PIN según los dígitos ya escritos. */
  function renderPinDots() {
    $('#psPinDots').innerHTML = [0, 1, 2, 3].map(i => '<span class="pin-dot' + (i < pinEntry.length ? ' on' : '') + '"></span>').join('');
  }
  /** Procesa una tecla del PIN (dígito o borrar): al completar 4 dígitos comprueba el PIN y entra o muestra el error. */
  function pinKey(k) {
    if (!pinState) return;
    if (k === 'back') pinEntry = pinEntry.slice(0, -1);
    else if (/^\d$/.test(k) && pinEntry.length < 4) pinEntry += k;
    renderPinDots();
    if (pinEntry.length === 4) {
      if (pinEntry === String(pinState.pin)) {
        const cb = pinState.onOk; closePin(); if (cb) cb();
      } else {
        $('#psPinError').textContent = 'PIN incorrecto. Inténtalo de nuevo.';
        const dots = $('#psPinDots'); dots.classList.remove('shake'); void dots.offsetWidth; dots.classList.add('shake');
        pinEntry = ''; renderPinDots();
      }
    }
  }

  /* ---------------- Editor de perfil ---------------- */
  /** Crea un borrador vacío para un perfil nuevo (avatar y color al azar). */
  function blankDraft() {
    const avatar = AVATARS[Math.floor(Math.random() * AVATARS.length)];
    return { name: '', emoji: avatar ? avatar.id : 'zorro', color: COLORS[Math.floor(Math.random() * COLORS.length)], pin: '', adult: true, kids: false, maxAge: null };
  }
  /** Abre el editor de perfil: con un id edita ese perfil; sin id, crea uno nuevo. */
  function openEditor(id) {
    editingId = id;
    const p = id ? Store.data.profiles.find(x => x.id === id) : null;
    draft = p ? { name: p.name, emoji: Store.normalizeAvatar(p.emoji), color: p.color || COLORS[0], pin: p.pin || '', adult: !!p.adult, kids: !!p.kids, maxAge: p.maxAge != null ? p.maxAge : (p.kids ? 12 : null) } : blankDraft();
    $('#peTitle').textContent = p ? 'Editar perfil' : 'Crear perfil';
    $('#peName').value = draft.name;
    $('#pePin').value = draft.pin;
    $('#peAdult').checked = draft.adult;
    $('#peKids').checked = draft.kids;
    const ageSel = $('#peMaxAge'); if (ageSel) ageSel.value = draft.maxAge == null ? '' : String(draft.maxAge);
    $('#peError').textContent = '';
    $('#peDelete').style.display = p && Store.data.profiles.length > 1 ? '' : 'none';
    renderEditorChoices();
    $('#profileEditor').classList.add('open');
  }
  /** Cierra el editor de perfil y descarta el borrador. */
  function closeEditor() { $('#profileEditor').classList.remove('open'); draft = null; editingId = null; }
  /** Pinta la vista previa del perfil en el editor (avatar, color, PIN, modo infantil y límite de edad). */
  function renderEditorChoices() {
    if (!draft) return;
    $('#pePreview').innerHTML = '<span class="ps-avatar" style="--avatar-color:' + esc(draft.color) + '">' + avatarImg(draft.emoji, draft.name || 'Vista previa') + '</span><span class="ps-name">' + esc(draft.name || 'Sin nombre') + '</span>';
    $('#peAvatars').innerHTML = AVATARS.map(a => '<button type="button" class="pe-ava' + (draft.emoji === a.id ? ' sel' : '') + '" data-ava="' + esc(a.id) + '" aria-label="Avatar ' + esc(a.label) + '" title="' + esc(a.label) + '">' + avatarImg(a.id, a.label) + '</button>').join('');
    $('#peColors').innerHTML = COLORS.map(c => '<button type="button" class="pe-color' + (draft.color === c ? ' sel' : '') + '" data-color="' + esc(c) + '" style="background:' + esc(c) + '" aria-label="Color ' + esc(c) + '"></button>').join('');
    const kids = $('#peKids').checked;
    $('#peAdult').disabled = kids;
    if (kids) $('#peAdult').checked = false;
    // En modo infantil el límite de edad queda fijo en 12 años.
    const ageSel = $('#peMaxAge');
    if (ageSel) {
      ageSel.disabled = kids;
      if (kids) ageSel.value = '12';
      else if (draft) ageSel.value = draft.maxAge == null ? '' : String(draft.maxAge);
    }
  }
  /** Valida y guarda el perfil del editor (nuevo o editado) en el Store. */
  function saveEditor() {
    const name = $('#peName').value.trim();
    const pin = $('#pePin').value.trim();
    if (!name) { $('#peError').textContent = 'Escribe un nombre para el perfil.'; return; }
    if (pin && !/^\d{4}$/.test(pin)) { $('#peError').textContent = 'El PIN debe tener exactamente 4 dígitos (o déjalo vacío para no usar PIN).'; return; }
    const kids = $('#peKids').checked;
    const ageVal = $('#peMaxAge') ? $('#peMaxAge').value : '';
    const maxAge = kids ? 12 : (ageVal === '' ? null : parseInt(ageVal, 10));
    const fields = { name, emoji: draft.emoji, color: draft.color, pin, kids, adult: kids ? false : $('#peAdult').checked, maxAge };
    if (editingId) {
      const p = Store.data.profiles.find(x => x.id === editingId);
      if (p) Object.assign(p, fields);
      Store.save();
      toast('Perfil «' + name + '» actualizado');
    } else {
      if (Store.data.profiles.length >= MAX_PROFILES) { $('#peError').textContent = 'Ya tienes el máximo de ' + MAX_PROFILES + ' perfiles.'; return; }
      const p = Object.assign({ id: Store.uid() }, fields);
      Store.data.profiles.push(p);
      Store.data.library[p.id] = Store.emptyLibrary();
      Store.save();
      toast('Perfil «' + name + '» creado');
    }
    const wasEditing = editingId;
    closeEditor();
    renderPicker();
    if (typeof renderProfileStats === 'function') renderProfileStats();
    if (wasEditing && Store.data.activeProfileId === wasEditing && typeof reloadCatalog === 'function') reloadCatalog(true);
    const s = screen();
    if (s && !s.hidden) renderPicker();
    if (typeof Settings !== 'undefined' && Settings) Settings.render();
  }
  /** Elimina el perfil que se está editando (y su biblioteca) y, si era el activo, pasa al primero. */
  function deleteEditor() {
    if (!editingId) return;
    const idx = Store.data.profiles.findIndex(x => x.id === editingId);
    if (idx < 0) return;
    const name = Store.data.profiles[idx].name;
    const wasActive = Store.data.activeProfileId === editingId;
    Store.data.profiles.splice(idx, 1);
    delete Store.data.library[editingId];
    if (wasActive && Store.data.profiles.length) Store.switchProfile(Store.data.profiles[0].id);
    Store.save();
    closeEditor();
    toast('Perfil «' + name + '» eliminado');
    renderPicker();
    if (typeof renderProfileStats === 'function') renderProfileStats();
    if (wasActive && typeof onProfileChanged === 'function') onProfileChanged();
    if (typeof Settings !== 'undefined' && Settings) Settings.render();
  }

  /* ---------------- Eventos ---------------- */
  document.addEventListener('click', e => {
    const tile = e.target.closest('[data-profile]');
    if (tile) { chooseProfile(tile.dataset.profile); return; }
    if (e.target.closest('[data-profile-add]')) { openEditor(null); return; }
    if (e.target.closest('#psManage')) { manageMode = !manageMode; renderPicker(); return; }
    const pk = e.target.closest('[data-pinkey]');
    if (pk) { pinKey(pk.dataset.pinkey); return; }
    if (e.target.closest('[data-pin-cancel]')) { closePin(); return; }
    const ava = e.target.closest('[data-ava]');
    if (ava && draft) { draft.emoji = ava.dataset.ava; renderEditorChoices(); return; }
    const col = e.target.closest('[data-color]');
    if (col && draft) { draft.color = col.dataset.color; renderEditorChoices(); return; }
    if (e.target.closest('#peSave')) { saveEditor(); return; }
    if (e.target.closest('#peDelete')) { deleteEditor(); return; }
    if (e.target.closest('[data-close-editor]')) { closeEditor(); if (screen() && !screen().hidden) renderPicker(); return; }
    if (e.target.closest('#switchProfileBtn')) {
      const d = $('#drawer'), sc = $('#scrim');
      if (d) d.classList.remove('open'); if (sc) sc.classList.remove('open');
      showPicker(); return;
    }
    if (e.target.closest('#editProfileBtn')) {
      const d = $('#drawer'), sc = $('#scrim');
      if (d) d.classList.remove('open'); if (sc) sc.classList.remove('open');
      const p = Store.activeProfile(); if (p) openEditor(p.id);
      return;
    }
  });
  document.addEventListener('input', e => {
    if (e.target && e.target.id === 'peName' && draft) { draft.name = e.target.value; const pv = $('#pePreview .ps-name'); if (pv) pv.textContent = e.target.value || 'Sin nombre'; }
    if (e.target && e.target.id === 'pePin') { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 4); }
  });
  document.addEventListener('change', e => {
    if (e.target && (e.target.id === 'peKids' || e.target.id === 'peAdult')) renderEditorChoices();
    if (e.target && e.target.id === 'peMaxAge' && draft) draft.maxAge = e.target.value === '' ? null : parseInt(e.target.value, 10);
  });
  document.addEventListener('keydown', e => {
    if (pinState && $('#psPin') && !$('#psPin').hidden) {
      if (/^\d$/.test(e.key)) pinKey(e.key);
      else if (e.key === 'Backspace') pinKey('back');
      else if (e.key === 'Escape') closePin();
    }
  });

  /* Al cargar: la pantalla de perfiles recibe al usuario, como en Netflix. */
  showPicker();

  return { showPicker, hidePicker, openEditor, closeEditor, askPin, showPinGate, renderPicker, get entered() { return entered; } };
})();
