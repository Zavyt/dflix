# Dflix — código estructurado

Autor y copyright: Antonio Mirabal
Creado: 2026-11-24 · Migrado a Bun + Elysia: 2026-11-25
> Nota (versión con servidor, 2026-11-25): este README describe la parte del
> frontend (public/). El servidor Bun + Elysia vive en `src/` y la API en
> `/api`. Ver el README.md de la raíz del proyecto para correrlo.
Dflix no aloja ninguna película, serie, anime, video ni dato en sus servidores: es solo una interfaz de catálogo. La TV en vivo tampoco pasa por Dflix: el navegador se conecta directo a la señal pública de cada canal. El reproductor usa únicamente los enlaces reales que entrega el proveedor del título.

## Estructura

- `index.html` — esqueleto de la página: cabecera, `<main>` y marcadores `<!-- @include partials/… -->`; el servidor compone las secciones al servirla
- `partials/` — secciones HTML separadas: `topbar.html`, `notifications.html`, `home.html`, `catalog.html`, `list.html`, `tv.html`, `settings.html`, `footer.html`, `navbar.html`, `detail.html`, `player.html`, `trailer.html`, `profile-editor.html`, `profile-drawer.html`, `profiles.html`, `shell-extras.html` y `scripts.html`
- `manifest.webmanifest` — PWA: nombre, iconos y modo app (pantalla completa) para instalar Dflix
- `sw.js` — service worker de la PWA: caché sin conexión y recepción de notificaciones push (va en la raíz, junto a index.html)
- `dashboard.html` — panel de control en `/dashboard`: salud del servidor, espectadores activos con URL del vídeo y botón de parada, transcodes, almacenamiento, consultas lentas/errores y un visor de detalle con la URL completa. Es una página aparte y consulta `/api/dashboard`
- `ui/` — CSS, un archivo por componente
  - `base.css` — variables, reset y botones compartidos
  - `topbar.css` — barra superior (transparente y con blur al hacer scroll)
  - `hero.css` — panel destacado / héroe
  - `logo.css` — logos oficiales sin fondo de los títulos
  - `carousel.css` — carrusel del héroe y panel de episodios
  - `timeline.css` — línea de tiempo de temporadas y lista de capítulos
  - `original.css` — estilos legacy de la franja Dflix Original retirada de la home
  - `player.css` — sección de reproductor, reproductor popup y popup de tráiler
  - `videojs.css` — piel del reproductor Video.js estilo Netflix / Dflix, con margen seguro para el notch, controles que caben en móvil, giro horizontal de respaldo y overlay de subtítulos
  - `detail.css` — ficha inmersiva de detalle: portada, actores, sinopsis, tráiler, episodios y fila de títulos populares
  - `rating.css` — clasificación por edad: distintivo en las fichas, aviso al empezar a reproducir y selector de límite de edad
  - `cards.css` — filas y tarjetas
  - `keep-watching.css` — bloque «Sigue viendo»
  - `catalog.css` — catálogo, filtros y cuadrícula
  - `footer.css` — pie de página
  - `menus.css` — popup de detalle, formularios, perfil y avisos
  - `navbar.css` — barra de navegación inferior (móvil)
  - `responsive.css` — ajustes responsive y movimiento reducido
  - `profiles.css` — pantalla de perfiles «¿Quién está viendo?», PIN y editor de perfil
  - `tv.css` — TV en vivo: escenario y cuadrícula de canales
  - `settings.css` — configuración de la cuenta
  - `notifications.css` — bandeja de avisos (campana y panel)
  - `pwa.css` — botón de instalación, estado de la app y guía detallada de instalación
- `js/` — JavaScript, un archivo por responsabilidad
  - `tmdb.js` — librería DflixTMDB: enriquece las fichas del provider con tráiler, logo y clasificación por edad desde TMDB/YouTube
  - `rating.js` — clasificación por edad: edad mínima de cada clasificación (MX y EE. UU.), límite por perfil y resolución de la clasificación de cada título
  - `logo.js` — pone el logo sin fondo de cada título en el héroe y el detalle
  - `store.js` — cuenta y perfiles locales en localStorage: varios perfiles con avatar ilustrado, lista, favoritos, historial, avance y bandeja de avisos; migra los emojis antiguos a los avatares de `assets/avatars/`; PIN de cuenta y de perfil; permiso de contenido para adultos y límite de edad por perfil
  - `app.js` — aplicación: vistas, carrusel, tarjetas, popup y eventos
  - `player.js` — reproductor Video.js estilo Netflix con controles propios: calidad adaptativa (HLS/MP4), progreso real calculado con la duración de la ficha y la del elemento `<video>` (también cuando Video.js devuelve `null`), barra de progreso con clic y arrastre que salta dentro del HLS o pide una nueva sesión ffmpeg en el minuto elegido, miniaturas al pasar o arrastrar la barra, ±10 s, velocidad, PiP, pantalla completa, aviso de clasificación por edad al empezar la reproducción, menú de ajustes con subtítulos en español (SRT→WebVTT, preferencia guardada), giro horizontal de respaldo en iPhone, botón «Siguiente» solo cuando hay otro episodio, modo «EN VIVO» sin barra falsa y avance guardado por perfil
  - `profiles.js` — pantalla previa de perfiles, teclado PIN y editor de perfiles
  - `tv.js` — TV en vivo: carga las categorías y canales reales de XuperTV y los abre en el reproductor personalizado de Video.js
  - `settings.js` — configuración general de la cuenta (nombre, PIN, perfiles, adultos, app y avisos; la tarjeta «App y avisos» incluye la guía de instalación paso a paso para Android, iPhone y computadora)
  - `notifications.js` — bandeja de avisos por perfil: se guarda en local y los avisos siguen ahí aunque vuelvas días después; aviso opcional del sistema
  - `pwa.js` — instalación como app (beforeinstallprompt) y registro del service worker
- `assets/posters/` — pósters de respaldo
- `assets/backdrops/` — fondos de respaldo
- `assets/logos/` — logos sin fondo de los destacados
- `assets/icons/` — iconos de la app (PWA): 192, 512, maskable y apple-touch
- `assets/avatars/` — avatares ilustrados de los perfiles (zorro, panda, oso, conejo, gato, rana, búho y panda rojo)

## Uso

Abre Dflix con el servidor del proyecto (`bun run dev` en la raíz y entra a
`http://localhost:3000`). `index.html` ya no se abre directamente: es un
esqueleto con includes que el servidor compone con `public/partials/*.html`
y le inyecta el catálogo SSR. Al abrir, Dflix muestra la pantalla de perfiles
(«¿Quién está viendo?»): crea o elige un perfil para entrar. Todo (cuenta,
perfiles, listas, avisos) se guarda solo en el navegador, en localStorage.
Para que la PWA funcione completa (instalación y modo sin conexión), sírvela
por HTTPS o localhost: el service worker `sw.js` debe quedar junto a
`index.html`. Las notificaciones push con la app cerrada necesitan además un
servidor que las envíe; la bandeja de avisos dentro de la app funciona sin
servidor.
El orden de carga importa: en `index.html` los CSS van de `base.css` a
`pwa.css` (con `rating.css` tras `videojs.css`) y los JS del partial
`scripts.html` en orden `tmdb.js`, `rating.js`, `logo.js`, `store.js`,
`app.js`, hls.js local (`vendor/hls`), Video.js local (`vendor/videojs`),
`player.js`, `profiles.js`, `tv.js`, `settings.js`, `notifications.js`,
`pwa.js`.
