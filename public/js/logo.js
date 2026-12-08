/* =====================================================================
   Autor: Antonio Mirabal · Creado: 2026-11-24 · Migrado a Bun + Elysia: 2026-11-25
   DFLIX · Logos de títulos (assets/js/logo.js)
   Pinta el logo oficial sin fondo de cada título — como hace Netflix —
   en lugar del nombre en texto plano, tanto en el héroe del inicio
   como en el popup de detalles.

   El logo se resuelve con DflixTMDB.getLogo(item), en este orden:
     1. El logo guardado en el propio catálogo (campo logo_path).
     2. La base de datos de imágenes de TMDB (endpoint /images), que
        guarda los logos oficiales en PNG transparente; se prefiere el
        logo en español y, si no hay, el de inglés.
   Si un título no tiene logo en ningún lado, se queda su nombre en
   texto con la tipografía de siempre: el diseño nunca se rompe.
   ===================================================================== */
const TitleLogo = (() => {
  /** Pinta el logo oficial sin fondo de un título en un elemento (héroe o popup); si no hay logo, deja el nombre en texto. */
  function apply(el, item) {
    if (!el) return;
    const title = item ? (item.title || '') : '';
    // Respaldo inmediato: el nombre en texto, con la letra de siempre.
    el.textContent = title;
    el.classList.remove('has-logo');
    if (!item) return;
    // Token por elemento: si el héroe ya cambió de título (o el popup
    // ya muestra otro), la respuesta tardía de este logo se descarta.
    const token = (el._logoToken || 0) + 1;
    el._logoToken = token;
    DflixTMDB.getLogo(item).then(url => {
      if (!url || el._logoToken !== token) return;
      const img = new Image();
      img.className = 'title-logo';
      img.alt = title;
      img.onload = () => {
        if (el._logoToken !== token) return;
        el.textContent = '';
        el.appendChild(img);
        el.classList.add('has-logo');
      };
      // Si la imagen falla al cargar, no se toca nada: queda el texto.
      img.src = url;
    }).catch(() => { /* Sin logo: se queda el nombre en texto. */ });
  }
  return { apply };
})();
