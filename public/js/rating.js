/* =====================================================================
   Autor: Antonio Mirabal · Creado: 2026-11-24 · Migrado a Bun + Elysia: 2026-11-25
   CLASIFICACIÓN POR EDAD — Rating
   ---------------------------------------------------------------------
   Convierte la clasificación de un título (la que trae el catálogo o
   la que devuelve DflixTMDB.getRating: México para películas — AA, A,
   B, B15, C, D — y la de TV de EE. UU. como respaldo — TV-Y, TV-PG,
   TV-14, TV-MA… — o la de cine de EE. UU. — G, PG, PG-13, R, NC-17)
   en una edad mínima, y decide qué puede ver cada perfil:

   - Cada perfil guarda su límite en el campo maxAge (store.js):
     null = sin límite; un número = edad máxima del contenido que
     puede ver. El modo infantil fija el límite en 12 años.
   - El filtro del catálogo (app.js) oculta los títulos cuya edad
     mínima conocida supere el límite del perfil activo. Un título
     sin clasificación conocida no se oculta: no se inventa su edad.
   - El reproductor (player.js) muestra al empezar la reproducción
     un aviso estilo Netflix con la clasificación del título, que se
     desvanece solo a los pocos segundos.
   ===================================================================== */
const Rating = (() => {
  /* Edad mínima de cada clasificación conocida. */
  const AGES = {
    'AA': 0, 'A': 0, 'G': 0, 'TV-Y': 0, 'TV-G': 0,
    'TV-Y7': 7, 'PG': 7,
    'TV-PG': 10,
    'B': 12,
    'PG-13': 13,
    'TV-14': 14,
    'B15': 15,
    'TV-MA': 17, 'R': 17,
    'C': 18, 'D': 18, 'NC-17': 18
  };
  const KIDS_LIMIT = 12;

  /** Normaliza una clasificación (mayúsculas, sin espacios) para compararla con las demás. */
  function norm(rating) {
    return String(rating || '').trim().toUpperCase().replace(/\s+/g, '');
  }
  /* Edad mínima de una clasificación, o null si no se conoce. */
  /** Devuelve la edad mínima de una clasificación (por ejemplo, TV-MA → 17, B15 → 15). */
  function minAge(rating) {
    const key = norm(rating);
    return Object.prototype.hasOwnProperty.call(AGES, key) ? AGES[key] : null;
  }
  /* Texto corto que acompaña a la clasificación en avisos y fichas. */
  /** Devuelve la descripción en español de una clasificación («No apta para menores de 17 años», …). */
  function describe(rating) {
    const age = minAge(rating);
    if (age == null) return 'Clasificación por edad';
    if (age <= 0) return 'Apto para todo público';
    return 'Para mayores de ' + age + ' años';
  }
  /* Límite efectivo de un perfil: su maxAge; el modo infantil manda. */
  /** Devuelve el límite de edad de un perfil (su maxAge, o 12 si es infantil, o null si no tiene). */
  function limitFor(profile) {
    if (!profile) return null;
    if (profile.kids) return KIDS_LIMIT;
    return (profile.maxAge != null && profile.maxAge !== '') ? Number(profile.maxAge) : null;
  }
  /* ¿Puede este perfil ver este título? Sin clasificación conocida no
     se oculta nada: solo se filtra lo que sí se sabe que supera el
     límite. */
  /** Dice si un perfil puede ver un título según su clasificación por edad y su límite. */
  function allows(item, profile) {
    const limit = limitFor(profile);
    if (limit == null || !item) return true;
    const age = minAge(item.rating);
    return age == null || age <= limit;
  }
  /* Resuelve la clasificación de un título (catálogo o TMDB en vivo,
     vía DflixTMDB.getRating) y la deja guardada en el propio título
     para que el filtro y las fichas la reutilicen sin pedirla otra
     vez. Devuelve { rating, country } o null. */
  /** Resuelve la clasificación de un título: primero la guardada en el catálogo y, si no hay, la de TMDB. */
  async function resolve(item) {
    if (!item) return null;
    if (item.rating) return { rating: item.rating, country: item.rating_country || null };
    if (typeof DflixTMDB === 'undefined' || !DflixTMDB.getRating) return null;
    let r = null;
    try { r = await DflixTMDB.getRating(item); } catch (e) { r = null; }
    if (r && r.rating) { item.rating = r.rating; item.rating_country = r.country || null; }
    return r;
  }
  /* Distintivo con la clasificación, estilo Netflix, para las líneas
     de metadatos del héroe y del detalle. Vacío si no hay ninguna. */
  /** Devuelve el HTML del distintivo de clasificación por edad para una ficha (héroe o detalle). */
  function badgeHTML(item) {
    if (!item || !item.rating) return '';
    return '<span class="rating-badge" title="' + esc(describe(item.rating)) + (item.rating_country ? ' · Clasificación ' + esc(item.rating_country) : '') + '">' + esc(item.rating) + '</span>';
  }

  return { AGES, KIDS_LIMIT, minAge, describe, limitFor, allows, resolve, badgeHTML };
})();
