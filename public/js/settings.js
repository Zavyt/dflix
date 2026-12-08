/* =====================================================================
   Autor: Antonio Mirabal · Creado: 2026-11-24 · Migrado a Bun + Elysia: 2026-11-25
   CONFIGURACIÓN — ajustes generales de la cuenta local
   ---------------------------------------------------------------------
   Nombre y PIN de la cuenta, administración de perfiles, permiso de
   contenido para adultos, avisos y borrado de datos. Todo se guarda en
   este navegador (store.js).
   Si la cuenta tiene PIN, se pide una vez por sesión para entrar.
   ===================================================================== */
const Settings = (() => {
  let unlocked = false;

  /** Abre la configuración de la cuenta; si la cuenta tiene PIN, lo pide una vez por sesión antes de entrar. */
  function open() {
    const pin = Store.data.account.pin;
    if (pin && !unlocked) {
      Profiles.askPin({
        pin,
        title: 'Configuración de la cuenta',
        sub: 'Esta cuenta tiene PIN. Ingrésalo para ver la configuración.',
        onOk: () => { unlocked = true; showView('settings'); }
      });
      Profiles.showPinGate();
      return;
    }
    showView('settings');
  }
  /** Pinta la pantalla de configuración: nombre y PIN de la cuenta, perfiles, permiso de adultos y avisos. */
  function render() {
    const wrap = $('#view-settings'); if (!wrap || wrap.hidden) return;
    const acc = Store.data.account;
    const nameInput = $('#accName'); if (nameInput && document.activeElement !== nameInput) nameInput.value = acc.name || '';
    const pinInput = $('#accPin'); if (pinInput && document.activeElement !== pinInput) pinInput.value = '';
    const pinState = $('#accPinState');
    if (pinState) pinState.textContent = acc.pin ? 'PIN de cuenta activo: se pide al entrar a esta sección.' : 'Sin PIN de cuenta: cualquiera que use este navegador puede ver la configuración.';
    // Perfiles
    const list = $('#setProfiles'); if (!list) return;
    const active = Store.activeProfile();
    list.innerHTML = Store.data.profiles.map(p =>
      '<div class="set-profile">' +
        '<span class="ps-avatar mini" style="--avatar-color:' + esc(p.color || '#ff4d3d') + '"><img class="ps-avatar-img" src="' + esc(Store.avatarSrc(p.emoji)) + '" alt="Avatar de ' + esc(p.name) + '" loading="lazy" /></span>' +
        '<span class="set-profile-info"><strong>' + esc(p.name) + (active && p.id === active.id ? ' <em>(en uso)</em>' : '') + '</strong>' +
        '<span>' + (p.kids ? 'Perfil infantil' : (p.adult ? 'Con contenido para adultos' : 'Sin contenido para adultos')) +
        (typeof Rating !== 'undefined' && Rating.limitFor(p) != null ? ' · Hasta ' + Rating.limitFor(p) + ' años' : ' · Sin límite de edad') +
        (p.pin ? ' · Con PIN' : ' · Sin PIN') + '</span></span>' +
        '<span class="set-profile-btns">' +
          (active && p.id === active.id ? '' : '<button class="btn btn-ghost set-mini" data-set-use="' + esc(p.id) + '">Usar</button>') +
          '<button class="btn btn-ghost set-mini" data-set-edit="' + esc(p.id) + '">Editar</button>' +
        '</span>' +
      '</div>').join('') +
      (Store.data.profiles.length < 5 ? '<button class="btn btn-outline" id="setAddProfile" style="margin-top:12px">＋ Agregar perfil</button>' : '<p class="hint" style="margin-top:12px">Ya tienes el máximo de 5 perfiles.</p>');
    // Adultos del perfil activo
    const adultToggle = $('#setAdult');
    if (adultToggle && active) {
      adultToggle.checked = !!active.adult;
      adultToggle.disabled = !!active.kids;
      const lbl = $('#setAdultLbl');
      if (lbl) lbl.textContent = active.kids ? 'El perfil activo es infantil: el contenido para adultos siempre está oculto.' : 'El perfil activo («' + active.name + '») puede ver títulos marcados para adultos cuando el catálogo los trae.';
    }
    if (typeof renderProfileStats === 'function') renderProfileStats();
    if (typeof Notify !== 'undefined') Notify.renderPerm();
  }

  document.addEventListener('click', e => {
    if (e.target.closest('[data-open-settings]')) {
      const d = $('#drawer'), sc = $('#scrim');
      if (d) d.classList.remove('open'); if (sc) sc.classList.remove('open');
      open(); return;
    }
    const use = e.target.closest('[data-set-use]');
    if (use) {
      const p = Store.data.profiles.find(x => x.id === use.dataset.setUse);
      if (!p) return;
      if (p.pin) {
        Profiles.askPin({ pin: p.pin, title: 'Hola, ' + p.name, sub: 'Este perfil tiene PIN. Ingrésalo para cambiar a él.', onOk: () => { Store.switchProfile(p.id); if (typeof onProfileChanged === 'function') onProfileChanged(); showView('settings'); toast('Ahora estás en el perfil «' + p.name + '»'); } });
        Profiles.showPinGate();
      } else {
        Store.switchProfile(p.id);
        if (typeof onProfileChanged === 'function') onProfileChanged();
        showView('settings');
        toast('Ahora estás en el perfil «' + p.name + '»');
      }
      return;
    }
    const ed = e.target.closest('[data-set-edit]');
    if (ed) { Profiles.openEditor(ed.dataset.setEdit); return; }
    if (e.target.closest('#setAddProfile')) { Profiles.openEditor(null); return; }
    if (e.target.closest('#accSaveName')) {
      const v = $('#accName').value.trim();
      if (!v) { toast('Escribe el nombre de la cuenta'); return; }
      Store.data.account.name = v; Store.save(); toast('Nombre de la cuenta guardado'); return;
    }
    if (e.target.closest('#accSavePin')) {
      const v = $('#accPin').value.trim();
      if (v && !/^\d{4}$/.test(v)) { toast('El PIN de la cuenta debe tener 4 dígitos (o déjalo vacío para quitarlo)'); return; }
      Store.data.account.pin = v; Store.save();
      unlocked = true;
      render();
      toast(v ? 'PIN de la cuenta activado' : 'PIN de la cuenta quitado');
      return;
    }
    if (e.target.closest('#wipeBtn2')) {
      if (typeof wipeAll === 'function') wipeAll();
      return;
    }
  });
  document.addEventListener('input', e => {
    if (e.target && e.target.id === 'accPin') e.target.value = e.target.value.replace(/\D/g, '').slice(0, 4);
  });
  document.addEventListener('change', e => {
    if (e.target && e.target.id === 'setAdult') {
      const p = Store.activeProfile(); if (!p) return;
      p.adult = !!e.target.checked && !p.kids;
      Store.save();
      if (typeof reloadCatalog === 'function') reloadCatalog(true);
      toast(p.adult ? 'Contenido para adultos visible en este perfil' : 'Contenido para adultos oculto en este perfil');
      render();
    }
  });

  return { open, render };
})();
