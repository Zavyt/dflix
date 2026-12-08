# Dflix — Bun + Elysia (server rendering)

Autor y copyright: **Antonio Mirabal** · Creado: 2026-11-24 · Migrado a Bun + Elysia: 2026-11-25

Catálogo de películas, series y anime estilo Netflix, con **server rendering**
en [Bun](https://bun.sh) + [Elysia](https://elysiajs.com), sin Next.js ni ningún
framework full-stack. La interfaz es oscura con acento coral `#ff4d3d`, cards
de pósters redondeados y detalle inmersivo.

Dflix no aloja ninguna película, serie, anime, video ni dato en sus servidores:
es una interfaz de catálogo que usa el provider activo para la home, las
fichas, la búsqueda y los servidores. TMDB solo enriquece metadatos (tráiler,
logo y clasificación) cuando hay clave configurada.

El servidor sí actúa como **proxy de streaming** para los enlaces que lo
necesitan: HLS con CORS restrictivo (Pluto TV, por ejemplo) y MP4 que exige
`Referer`/`Cookie`. No aloja el vídeo: descarga y reenvía el flujo desde el CDN
original con un token firmado y caducidad.

## Providers

- Provider activo por defecto: **XuperTV** (`DFLIX_PROVIDER`).
- Por ahora el registro solo activa **XuperTV**: no hay fallback a otros
  providers ni selector en Ajustes. Los módulos de los demás providers siguen
  en el código, pero no se instancian. Para reactivarlos hay que volver a
  añadirlos en `src/providers/index.ts`.
- La home, `/api/trending` y `/api/catalog` usan el catálogo del provider y lo
  cachean (`DFLIX_CATALOG_TTL`) para no castigar al servidor con muchos
  usuarios.
- La home solo pide al provider nombre, tipo, póster/año y URL de la ficha.
  El detalle pesado se carga solo al abrir el popup.
- El popup usa primero TMDB por título/año (sinopsis, reparto, géneros,
  temporadas, tráiler, clasificación y episodios). Si TMDB no encuentra el
  título, usa los datos raspados del provider. La ficha del provider se pide
  siempre en paralelo: si TMDB viene incompleto, se conservan su póster,
  banner, sinopsis, reparto, géneros, clasificación y tráiler.
- Los tráilers siguen esta prioridad: **TMDB → tráiler enlazado por XuperTV →
  búsqueda real en YouTube**. La última la hace el servidor
  (`/api/youtube/trailer`), que devuelve un `youtube_id` reproducible y lo
  cachea 30 minutos; si todo falla, el cliente deja el enlace de búsqueda.
- Los episodios del provider se enriquecen con nombres, sinopsis y miniaturas
  de TMDB, conservando la URL del provider para reproducir.
- La búsqueda hace una petición a la URL de búsqueda del provider activo y
  una sola llamada a TMDB completa géneros, póster, sinopsis y puntuación de
  los resultados, sin cambiar el id/URL del provider. Al estar solo XuperTV
  registrado, no se prueba ningún otro provider.
- Cada sección del home tiene un botón «Ver más». Usa la función del provider
  que corresponda: `getMovies`, `getTvShows`, `getAnimes`, `getGenre` o el
  enlace «Ver todo» de la sección, y abre el resultado con filtros de tipo,
  año y orden.
- Los filtros de tipo, año y género funcionan en catálogo y búsqueda. En
  catálogo, el género usa las secciones reales del provider
  (`/api/provider/genres` y `/api/provider/genre`); en búsqueda se usa el
  género que devuelve TMDB.
- **XuperTV es el único proveedor activo** y Ajustes ya no tiene selector de
  proveedor: la home, la búsqueda, los géneros y las listas siempre usan
  XuperTV. Los demás providers traducidos (SoloLatino, CineCalidad, MAGISTV,
  Pluto TV MX, AnimeBum, TioAnime) no se registran ni se usan como fallback.
  XuperTV es IPTV (VOD + canales en directo agrupados por categoría). El
  nombre del provider solo aparece en la ficha y en los registros, no en la
  home.
- **XuperTV** integra como provider la capa funcional del port webOS
  [XUPER-HYDRA-PORT-WEBOS](https://github.com/cristianco7/XUPER-HYDRA-PORT-WEBOS)
  (MIT, ver `src/providers/xuper/LICENSE`). Esa capa aporta la sesión cifrada
  del portal, el pool de semillas, DNS-over-HTTPS, conexión por IP fijada/SNI,
  MovieZone/TvPlus, el catálogo VOD, la TV en vivo y el proxy HLS/TS. Dflix la
  carga con `createRequire` y la envuelve con promesas; el provider traduce
  sus respuestas a `Movie`, `TvShow`, `Episode`, `VideoServer` y `Video`.
  Los ids internos (`xuper:m:`, `xuper:s:`, `xuper:e:`, `xuper:l:`) guardan la
  referencia real del portal para que catálogo, búsqueda, fichas, episodios y
  reproducción usen siempre el mismo contenido. El proxy local de Xuper escucha
  solo en `127.0.0.1` y Dflix lo publica en `/api/xuper/*`, de modo que el
  navegador recibe HLS, segmentos, claves y subtítulos same-origin sin CORS.
  Los canales en directo no se cruzan con TMDB: un nombre de canal puede
  coincidir con una serie y produciría una ficha equivocada. El código
  original es ES5/CommonJS para funcionar también en webOS antiguos.
- **Proxy de vídeo con token firmado**: cuando un CDN bloquea el HLS por CORS
  o exige `Referer`/`Cookie`, el navegador no puede poner esas cabeceras. El
  servidor genera una URL same-origin (`/api/proxy/hls?t=…`) firmada con
  HMAC-SHA256, con las cabeceras de la sesión y caducidad (`DFLIX_PROXY_TTL`,
  12 h por defecto). Sin token válido no se descarga nada: no es un proxy
  abierto. Reescribe playlists HLS (variantes, segmentos, claves AES,
  `EXT-X-MAP`, audio y subtítulos), transmite segmentos en streaming y
  respeta `Range`/`206`. Además bloquea IPs privadas, loopback, link-local y
  metadatos para evitar SSRF, validando también cada redirección.
- El reproductor usa `video.proxy` si existe; si un servidor anunciado ya
  devuelve 404, lo descarta y prueba el siguiente. Los MP4 directos sin
  cabeceras especiales siguen reproduciéndose sin pasar por el proxy.
- El VOD de XuperTV llega en H.265/HEVC. La ruta se elige por capacidades
  reales del navegador, no por el `User-Agent`:
  - **iPhone/iPad/Safari de macOS**: Apple exige HEVC en fMP4, así que el
    servidor hace un remux TS→fMP4 con `ffmpeg -c copy`, sin recodificar, y
    se reproduce con el HLS nativo del `<video>` (sin abrir el fullscreen de
    Safari) para conservar la interfaz Dflix. Es la única conversión de
    contenedor realmente necesaria en Apple.
  - **Android/Chrome/Firefox con MSE-HEVC**: si el audio español es el
    primer PID del TS, `hls.js 1.6.19` demuxa el HEVC y lo entrega al
    navegador. No hay ffmpeg, ni caché, ni H.264: se reproduce el TS virtual
    de Xuper directamente.
  - **HEVC con el español en otra pista**: `hls.js` no permite cambiar de
    audio dentro de un MPEG-TS (elige el primer PID). En ese caso el servidor
    remuxea TS→fMP4 con `-map 0:a:<índice>` para conservar el español, sin
    recodificar.
  - **Navegador sin decodificador HEVC**: recién ahí se convierte a H.264,
    con salida máxima de 720p y bitrate reducido si ya hay otra conversión.
  Cualquier fallo del modo directo cae primero al remux y después a H.264.
  El remux/conversión corre con prioridad baja, tiene un máximo de sesiones
  activas y **no acumula películas completas**: `-readrate 1` mantiene a
  ffmpeg al ritmo del espectador, una ventana HLS deslizante conserva solo
  los últimos minutos y el proceso se pausa (`SIGSTOP`) cuando el vídeo se
  pausa. La caché vive en `~/.cache/dflix-transcode` (o
  `DFLIX_TRANSCODE_DIR`), con una subcarpeta por sesión (`index.m3u8`,
  `seg*.ts`/`seg*.m4s`, `init.mp4`), límite por número de sesiones y
  presupuesto de bytes (`DFLIX_TRANSCODE_CACHE_BYTES`). El directo nunca se
  transcodifica.
- Los subtítulos de XuperTV se piden por el proxy y se convierten de SRT a
  WebVTT en el servidor (`/api/xuper/sub/<token>.vtt`). El reproductor los
  pinta en un overlay propio (`#npSubtitle`), los ofrece en el menú de ajustes
  y recuerda el idioma elegido en `localStorage` (`dflix:subtitle-lang`); por
  defecto están desactivados. Si el navegador cae al modo H.264, las pistas se
  vuelven a registrar para que no desaparezcan al cambiar de fuente.
- Cada reproducción deja un log `[dflix:play]` con la URL real del CDN, la URL
  pública de Dflix, título, tipo, códec, calidad y si fue directo, HEVC copiado
  o H.264. Se escribe también en `~/.cache/dflix/playback.log`
  (`DFLIX_PLAY_LOG` para cambiarlo o `0` para desactivar el archivo).
- MovieZone se usa como fuente H.264 **opcional** para películas: solo si el
  título normalizado y el año coinciden exactamente con la ficha de XuperTV.
  Si no hay coincidencia, se usa XuperTV normal. Las series no se cruzan con
  MovieZone.
- Los resultados repetidos del mismo título/tipo/año se unifican en una sola
  ficha (aunque el portal los entregue como «T1», «T2», «Temp.1»…), y las
  temporadas se fusionan por número. Cada episodio de XuperTV tiene su propio
  `contentId` y URL: no hace falta partir un único HLS por marcas de tiempo.
- Las fichas y temporadas se cachean por separado. El cliente también cachea
  la ficha ya abierta y las peticiones en curso, así que reabrir el mismo
  popup no vuelve a pedir nada.
- Los enlaces de vídeo resueltos se comparten entre usuarios durante
  `DFLIX_VIDEO_TTL` (3 minutos por defecto) y las resoluciones simultáneas del
  mismo servidor se agrupan en una sola petición. El player del provider se
  resuelve con los tokens `_t`, `rt` y `tk` que su propio JavaScript calcula.
- El proxy de streaming usa `DFLIX_PROXY_SECRET` para firmar los enlaces. Si
  no se define, se genera una clave aleatoria por proceso (los enlaces dejan
  de ser válidos al reiniciar). En producción conviene fijarla. La caducidad
  se controla con `DFLIX_PROXY_TTL` (segundos, 12 h por defecto).
- El popup usa una versión `w780` del fondo, con respaldo al póster y a la
  imagen del provider, y mientras está abierto deja de pintar el inicio de
  fondo. Al cerrarlo no se reconstruye la home entera: solo se actualizan las
  barras de progreso y «Seguir viendo».
- Para Cloudflare y reproductores con JavaScript se usa Chromium mediante
  Playwright, con una cola limitada (`DFLIX_BROWSER_MAX_PAGES`). Es un
  fallback: el listado y las fichas usan HTTP normal.
- **Filemoon** se resuelve con el navegador real: su página es una SPA que
  exige un click y resuelve una prueba de trabajo (`sha256-leading-zero-bits`)
  antes de pedir el HLS. El extractor espera ese flujo y devuelve el `.m3u8`
  con el `User-Agent` correcto; el proxy conserva esa cabecera. Si Filemoon
  mostrara un captcha humano, no se intenta saltar: el flujo falla con un
  error claro y hay que resolverlo manualmente o usar otro servidor.
- **Fallback genérico de embeds**: si el provider no implementa `getVideo` o
  su extractor falla, Dflix puede abrir el iframe en el navegador oculto,
  pulsar el reproductor y capturar el HLS/MP4 real. El usuario nunca ve el
  embed: Video.js recibe el enlace final a través del proxy. Se controla con
  `DFLIX_EMBED_FALLBACK` (activo por defecto) y `DFLIX_EMBED_TIMEOUT`.
- **Bloqueador de publicidad**: el navegador interno bloquea redes de anuncios
  conocidas, scripts/imágenes de rutas publicitarias y documentos de
  redirección; además cierra popups, descarta alertas y anula `window.open`.
  Es un bloqueador ligero, no un AdBlock con EasyList. Se desactiva con
  `DFLIX_ADBLOCK=0`.
- En modo visible Dflix arranca su propio **Xvfb** (pantalla virtual X11) en
  un display privado, así Chromium tiene ventana sin abrir nada en el
  escritorio. Se controla con `DFLIX_XVFB` y `DFLIX_XVFB_SCREEN`; el estado
  aparece en `/healthz` y `/api/status` dentro de `browser.xvfb`.

## Reproductor Dflix (Video.js)

- El motor Video.js y hls.js se sirven desde `public/vendor/`; los controles
  son propios (HTML/CSS en `public/ui/videojs.css`), no la barra nativa. El
  overlay ocupa la ventana completa y respeta `safe-area-inset-*`, así que el
  notch y la barra de gestos de la PWA no tapan los controles.
- En Android/Chrome se usa la Fullscreen API y se bloquea la orientación en
  horizontal cuando el navegador lo permite. En iPhone/Safari no se puede
  bloquear la orientación ni poner un `<div>` en fullscreen: el reproductor se
  gira con la clase `force-landscape` y CSS. Tampoco se llama a
  `video.webkitEnterFullscreen`, para que no aparezca el reproductor nativo de
  Safari y la interfaz siga siendo la de Dflix.
- El engranaje de ajustes agrupa la velocidad y los subtítulos. Los subtítulos
  se muestran en un overlay propio y el idioma elegido se conserva entre
  episodios mientras exista esa pista; «Desactivados» es el valor inicial.
- La barra de progreso usa la duración real de la ficha (película o capítulo)
  y la que reporta el `<video>`, no solo `player.duration()` de Video.js, que
  puede devolver `null` en HLS. Por eso avanza, muestra el tiempo restante y
  guarda el porcentaje correcto desde el primer segundo. En directo muestra
  «EN VIVO» y no permite arrastrar una barra que no existe.
- La barra es interactiva: se puede hacer clic o arrastrar hasta el minuto
  deseado. Si el punto cae dentro del tramo que el HLS ya tiene cargado, se
  salta al instante; si cae más adelante (o antes) de una conversión HEVC, el
  servidor abre una sesión ffmpeg en ese minuto, pausa el vídeo, muestra el
  progreso elegido y continúa desde allí. Así se puede buscar en cualquier
  parte de la película o del capítulo sin esperar a que se genere entera.
- Los saltos largos se encolan: si se piden varios seguidos, gana el último y
  no se lanzan conversiones en paralelo. Al cerrar el reproductor o abandonar
  la página se libera la sesión de ffmpeg; si el servidor está ocupado con la
  reproducción actual, se libera esa sesión y se reintenta el salto (también
  en equipos configurados con una sola conversión simultánea).
- **El audio se elige en el servidor**: Magis entrega la lista real de pistas
  (por ejemplo `por,spa,spa,eng`) y Dflix mapea con ffmpeg la primera pista
  española, tanto al remuxear (`copy`) como al convertir a H.264. Así «You»
  temporada 1 ya no suena en portugués. El idioma elegido se marca como `spa`
  en el HLS generado y queda en `playback.log` (`audio`, `audioIndex`).
- **Transmitir a una pantalla**: el botón de cast de la barra superior usa
  Remote Playback en Chrome/Edge (`remote.prompt()`) y el selector nativo de
  AirPlay en Safari (`webkitShowPlaybackTargetPicker`), con
  `x-webkit-airplay="allow"`. Refleja el estado conectado/desconectado y solo
  aparece cuando el navegador ofrece alguna de las dos APIs.
- «Siguiente episodio» solo aparece cuando la temporada actual tiene un
  episodio posterior. No se muestra en películas, en series de un solo
  episodio ni en el último episodio de la lista.
- Cada reproducción registra `[dflix:play]` en la consola y en
  `~/.cache/dflix/playback.log` (`DFLIX_PLAY_LOG`), con URL real, contexto,
  códec y modo (`direct`, `copy-native`, `hevc-client`, `hevc-remux` o
  `h264-transcode`).

## Panel de control (`/dashboard`)

- Es una página estática aparte (`public/dashboard.html`) que se sirve en
  **`/dashboard`** y consulta `/api/dashboard` cada pocos segundos. No carga la
  SPA ni el reproductor: se puede abrir en otra pestaña o en el móvil.
- Muestra el estado del servidor (en línea, tiempo activo, provider, TMDB,
  Bun, PID, plataforma, carga de CPU, memoria y navegador interno), las
  conversiones de ffmpeg activas/en caché y las consultas de la API con su
  media, máximo, errores y últimas lentas.
- **Espectadores en directo**: el reproductor envía un latido cada 10 s a
  `/api/presence` con título, episodio, modo (`direct`, `copy-native`,
  `hevc-client`, `hevc-remux`, `h264-transcode` o `live`), estado, posición,
  pantalla y la
  **URL directa del vídeo** que está sirviendo. El servidor lo cruza con el
  `User-Agent` para mostrar dispositivo (Móvil, Tablet, TV, Escritorio,
  Consola), navegador y sistema. Si el latido deja de llegar, el espectador
  desaparece a los 90 s (`DFLIX_PRESENCE_TTL`).
- Cada espectador tiene un botón **Detener** que marca la orden de parada y
  retira la URL del panel. El reproductor recibe `{ stop: true }` en su
  siguiente latido (≤10 s), guarda el avance, cierra la reproducción y libera
  su sesión. Las sesiones de transcodificación también se pueden detener o
  borrar individualmente desde su tabla.
- **Almacenamiento**: el panel muestra el espacio usado y libre del disco, la
  ruta y el tamaño de la caché de conversiones (`DFLIX_TRANSCODE_DIR`), y la
  ruta/tamaño del registro de reproducciones (`DFLIX_PLAY_LOG`). Permite
  vaciar la caché terminada, borrar toda la caché (detiene conversiones
  activas) o borrar el registro, con confirmación antes de cada acción.
- **Consultas que dejan de responder**: las peticiones de API se cronometran;
  las que siguen en curso, las que superan `DFLIX_DASHBOARD_SLOW_MS` (5 s por
  defecto) y los últimos errores 4xx/5xx quedan visibles en el panel. Las
  rutas dinámicas se agrupan (`/api/pelicula/550` → `/api/pelicula/:n`) y los
  segmentos de vídeo, HLS y estáticos no ensucian las métricas. Hay botones
  para limpiar el historial de métricas, errores y consultas lentas.
- **Detalle de consultas y errores**: cada error, consulta lenta o en curso y
  cada fila de la tabla de rutas tiene un botón **Detalles** que abre el
  método, la URL completa con su query, el estado HTTP, la duración, la fecha
  exacta y el mensaje de error. Desde el detalle se puede copiar la URL. En
  las rutas agrupadas se muestran además el total de peticiones, la media, el
  máximo, los errores, las lentas y la última respuesta.
- Los datos de presencia y métricas viven en memoria y se reinician con el
  servidor. Para exponerlo en un servidor público, define
  `DFLIX_DASHBOARD_TOKEN`; entonces `/api/dashboard` y las acciones exigen
  `?token=…` o la cabecera `X-Dashboard-Token`, y la página pide el token una
  vez.

## Diseño responsive y PWA

- El margen seguro (`safe-area-inset-*`) se aplica una sola vez al `<body>` y
  se refuerza en las superficies fijas (topbar, overlays, navbar, avisos). En
  modo PWA se añade un pequeño aire extra para que el contenido no quede pegado
  al notch ni a la barra de gestos.
- Probado sin desbordamiento horizontal en 280, 320, 360, 390, 414, 768, 1024,
  1280 y 1920 px, en las vistas de inicio, catálogo, series, anime, explorar,
  TV, mi lista y configuración. La TV en vivo pasa a una columna en pantallas
  muy estrechas y la topbar reduce enlaces/búsqueda en tabletas.
- El detalle reserva altura para el logo y los botones en teléfonos estrechos;
  el menú de ajustes del reproductor cabe en horizontal de 320 px de alto.
- El zoom por pellizco, el doble toque, la selección de texto y el menú de
  pulsación larga están bloqueados en toda la interfaz; los campos de texto
  siguen siendo editables y seleccionables.
- El reproductor usa acento blanco para controles, barra y botones, y azul
  (`#3b82f6`/`#2563eb`) para el aviso de clasificación por edad.

## Interfaz, avatares y detalle

- Tema oscuro con acento coral y fondos cálidos, inspirado en el diseño de
  referencia: las cards usan pósters con bordes suaves, las filas conservan
  sus datos y el héroe mantiene la estructura y el comportamiento de Dflix.
- La sección **DFLIX Original** se retiró de la home; el resto de secciones
  reales del provider siguen igual.
- Los perfiles usan las ilustraciones de `public/assets/avatars/` en lugar de
  emojis. Los perfiles viejos se migran automáticamente al avatar más cercano
  y el avatar se muestra también en la topbar, el cajón y Ajustes.
- El detalle tiene portada inmersiva, botón de reproducción, metadatos,
  actores con foto de TMDB (o iniciales), sinopsis con «Leer más»,
  temporadas/episodios, calificación, información adicional y una fila
  «Popular» con títulos del catálogo.
- Las cards usan `w342` para pósters y `w500` para las filas anchas, con
  `width`/`height`, `loading="lazy"` y una cadena de respaldo TMDB →
  XuperTV que termina en un degradado (nunca en una imagen rota). El título
  admite hasta tres líneas dentro del ancho de la tarjeta.
- La barra inferior móvil es una píldora flotante con desenfoque, márgenes
  laterales/inferiores de ~14 px y `safe-area`; el footer reserva
  `--nav-h × 1.5` para que la píldora no tape el contenido.
- El héroe reproduce el tráiler oficial de fondo (YouTube en silencio, sin
  controles y en bucle) cuando existe; si no, se queda el banner. Se retiró
  el botón «Tráiler» de las acciones del héroe.
- En el detalle, el tráiler también ocupa el fondo de la portada y se eliminó
  el bloque de tráiler que estaba debajo. Sin tráiler, se conserva el banner
  del título. Los animes que son película ahora se resuelven como película
  (no como serie), evitando fichas vacías como la de «Mi vecino Totoro».

## HTML por secciones

- `public/index.html` es un esqueleto con la cabecera, `<main>`, los popups y
  marcadores `<!-- @include partials/… -->`.
- Cada sección vive en `public/partials/`: `topbar.html`, `notifications.html`,
  `home.html`, `catalog.html`, `list.html`, `tv.html`, `settings.html`,
  `footer.html`, `navbar.html`, `detail.html`, `player.html`, `trailer.html`,
  `profile-editor.html`, `profile-drawer.html`, `profiles.html`,
  `shell-extras.html` y `scripts.html`.
- `src/partials.ts` resuelve los includes de forma recursiva, impide rutas
  fuera de `public/partials/` y detecta ciclos. El navegador recibe el HTML
  final compuesto; `/index.html` también se sirve compuesto para que el service
  worker y la instalación PWA no guarden el esqueleto.

## Qué hace esta versión (migración)

Respecto a la versión estática anterior, esta versión:

- **Sirve la página desde el servidor** con SSR usando los datos del provider:
  el HTML de `/` ya trae el catálogo del provider incrustado
  (`window.__DFLIX_SSR__`), así el héroe y las filas se pintan al instante y
  los buscadores ven el contenido (SEO). Las categorías viajan como
  `itemIds` y el cliente las resuelve contra el catálogo, de modo que cada
  ficha aparece una sola vez en el HTML. La ruta `/titulo/:type/:id` sirve la
  ficha del título, también con SSR.
- **La clave de TMDB vive solo en el servidor** (`.env`). El navegador jamás
  la ve: el cliente llama a `/api/*` en el mismo origen y el servidor añade
  la clave al pedir a `api.themoviedb.org`. Se acepta tanto la API key v3
  como el Read Access Token v4 (JWT, se envía como `Authorization: Bearer`).
  Antes la clave viajaba en el navegador y cualquiera la podía copiar del
  código.
- **La PWA ya instala de verdad**: `sw.js` y `manifest.webmanifest` se sirven
  **en la raíz** (`/sw.js`, `/manifest.webmanifest`), así el service worker
  controla toda la app. Antes el SW vivía bajo `assets/` y no podía
  controlar la página principal.
- **El reproductor ya no depende de un CDN**: Video.js 8.24.2 y hls.js
  1.6.19 se sirven desde `public/vendor/`. Así no aparece el aviso de que el
  reproductor no se pudo cargar por un CDN bloqueado o caído.
- **Panel de control en `/dashboard`**: página aparte con salud del servidor,
  espectadores activos (título, dispositivo, modo y progreso), sesiones de
  transcodificación, consultas lentas/colgadas y errores recientes. Se
  actualiza sola y, si defines `DFLIX_DASHBOARD_TOKEN`, pide token.
- Mantiene **todo** lo que ya tenía: pantalla de perfiles (hasta 5, con PIN,
  avatar, modo infantil y límite de edad), filtro por edad con la
  clasificación de TMDB, configuración de la cuenta, TV en vivo con los
  canales reales de XuperTV, reproductor Video.js estilo Netflix (calidad
  adaptativa, miniaturas al deslizar, aviso de clasificación al empezar),
  bandeja de avisos, logos oficiales sin fondo de los títulos, tráilers y
  episodios por temporada.

## Cómo correrlo

```bash
# 1. Instalar dependencias (Bun 1.x)
bun install

# 2. Configurar el entorno (la clave de TMDB es opcional pero recomendada)
cp .env.example .env
# Edita .env y pon tu TMDB_API_KEY (gratis en themoviedb.org → Ajustes → API)
# Sin clave, el catálogo del provider sigue funcionando y /api/tmdb responde 503.

# 3. Desarrollo (con recarga automática)
bun run dev

# 4. Producción
bun run start
```

Abre http://localhost:3000 (o el puerto de `PORT` en `.env`).

### Comandos útiles

```bash
bun run check   # revisa los tipos del servidor (tsc --noEmit)
```

### Navegador visible con Xvfb (recomendado para Filemoon)

Dflix puede arrancar Xvfb automáticamente cuando `DFLIX_BROWSER_HEADLESS=0`.
No hace falta envolver el servidor con `xvfb-run`.

```bash
# Void Linux
sudo xbps-install -S xorg-server-xvfb

# .env
DFLIX_BROWSER=1
DFLIX_BROWSER_HEADLESS=0
DFLIX_XVFB=auto
DFLIX_XVFB_SCREEN=1440x900x24
DFLIX_ADBLOCK=1
DFLIX_EMBED_FALLBACK=1
DFLIX_EMBED_TIMEOUT=25000
```

- `DFLIX_XVFB=auto`: crea un display libre (`:99`, `:100`…) solo cuando el
  navegador visible se necesita. Al cerrar Chromium por inactividad también
  se apaga Xvfb.
- `DFLIX_XVFB=1`: fuerza Xvfb; `0`: usa el `DISPLAY` real del sistema.
- `DFLIX_XVFB_DISPLAY=:99`: fija el display si está libre.
- `DFLIX_XVFB_TIMEOUT=8000`: espera máxima de arranque de Xvfb.
- `DFLIX_ADBLOCK=1`: bloquea anuncios/popups del navegador interno.
- `DFLIX_EMBED_FALLBACK=1`: captura el vídeo de un embed cuando el extractor
  falla o devuelve un iframe. `DFLIX_EMBED_TIMEOUT` limita esa captura.

Para resolver un captcha humano hace falta ver esa pantalla virtual: usa
`DFLIX_XVFB=0` con un escritorio real, o instala `x11vnc` y conéctate al
display de Xvfb. Dflix no incluye ni ejecuta bypass de captchas.

### Por qué la captura del embed no puede ser solo del lado del cliente

Un navegador normal no permite que la página de Dflix lea la red ni el DOM de
un iframe de otro dominio: la **Same-Origin Policy** lo bloquea. Tampoco sirve
un Service Worker, porque solo controla peticiones de su propio origen y no
puede inspeccionar el tráfico interno de un iframe ajeno. Por eso, para un
embed arbitrario, la captura fiable del HLS/MP4 se hace en el navegador oculto
del servidor (Xvfb + Playwright). El usuario sigue recibiendo el vídeo final en
su navegador y Video.js lo reproduce en el cliente.

Si en el futuro se quiere hacer todo en el cliente, haría falta una app nativa
con WebView/Electron/Capacitor o una extensión de navegador con permisos para
interceptar peticiones. No es posible con una web/PWA normal.

## Estructura de carpetas

```
dflix-bun/
├── package.json          # Bun + Elysia (sin frameworks full-stack)
├── tsconfig.json         # Solo revisa src/ (el frontend es JS clásico)
├── .env.example          # Variables de entorno de ejemplo (sin valores reales)
├── .gitignore
├── README.md             # Este archivo
├── src/                  # Servidor (TypeScript, Bun + Elysia)
│   ├── index.ts          # Servidor: estáticos, SSR, rutas /api y /titulo
│   ├── partials.ts       # Compone index.html + public/partials/*.html
│   ├── tmdb.ts           # Cliente TMDB del servidor + normalización + tráiler/logo/edad
│   ├── youtube.ts        # Búsqueda y puntuación de tráilers de respaldo en YouTube
│   ├── proxy.ts          # Proxy HLS/MP4 con token firmado y protección SSRF
│   ├── dashboard.ts      # Presencia de espectadores y métricas de consultas
│   ├── core/             # HTTP, navegador Playwright, Xvfb y utilidades
│   ├── providers/        # Providers traducidos (SoloLatino, Pluto, XuperTV…)
│   │   └── xuper/        # Capa funcional de XuperTV + su licencia MIT
│   └── ssr.ts            # Inyección de window.__DFLIX_SSR__ y etiquetas SEO/OG
└── public/               # Frontend (se sirve tal cual en la raíz /)
    ├── index.html        # Esqueleto con includes; el servidor le incrusta el SSR
    ├── partials/         # topbar, home, detalle, reproductor, footer, navbar…
    ├── manifest.webmanifest  # PWA (scope y start_url en la raíz)
    ├── sw.js             # Service worker (caché sin conexión + push)
    ├── dashboard.html    # Panel de control en /dashboard (página aparte)
    ├── README.md         # Estructura del frontend
    ├── js/               # Scripts (uno por función: app, tmdb, player, profiles, ...)
    │   ├── tmdb.js       # Enriquecido TMDB para fichas del provider (mismo origen)
    │   ├── app.js        # Aplicación principal + arranque con SSR
    │   └── ...           # store, rating, logo, player, profiles, channels,
    │                     # tv, settings, notifications, pwa
    ├── ui/               # CSS, un archivo por componente
    ├── vendor/           # Video.js y hls.js locales (sin CDN)
    └── assets/           # Pósters, fondos, logos, avatares de perfiles e iconos PWA
```

## Endpoints `/api` (mismo origen, sin CORS)

| Método y ruta | Qué hace |
|---|---|
| `GET /healthz` | Salud del servidor: provider activo y estado del navegador |
| `GET /api/status` | Estado general: provider, providers registrados, TMDB y navegador |
| `GET /api/dashboard` | Datos del panel: espectadores, consultas, transcodes, almacenamiento, memoria y navegador. Exige token si `DFLIX_DASHBOARD_TOKEN` está definido |
| `POST /api/presence` | Latido del reproductor (título, dispositivo, modo, posición y URL). `{closed:true}` borra al espectador; la respuesta incluye `{stop:true}` si el panel pidió detenerlo |
| `POST /api/dashboard/viewers/stop` | Detiene un espectador: retira su URL y le envía la orden de cierre en el siguiente latido |
| `POST /api/dashboard/transcode/stop` | Detiene y borra una sesión de transcodificación concreta |
| `POST /api/dashboard/requests/clear` | Limpia métricas, errores o consultas lentas del panel (`target=all\|errors\|slow`) |
| `POST /api/dashboard/storage/clear` | Borra caché terminada, toda la caché o el log (`target=transcode-finished\|transcode-all\|playback-log\|all`) |
| `GET /dashboard` | Página estática del panel de control |
| `GET /api/providers` | Lista de providers traducidos con idioma y capacidades (solo XuperTV registrado) |
| `GET /api/provider/default` | Provider activo y lista de providers disponibles |
| `GET /api/provider/home?provider=` | Home completo del provider (resultados + categorías) |
| `GET /api/provider/detail?provider=&kind=&id=` | Ficha de película o serie desde el provider |
| `GET /api/provider/episodes?provider=&seasonId=&tmdbId=&season=` | Episodios del provider enriquecidos con TMDB |
| `GET /api/provider/genres?provider=` | Géneros disponibles del provider |
| `GET /api/provider/genre?provider=&genre=&page=` | Títulos de un género del provider |
| `GET /api/provider/list?provider=&kind=&page=` | Películas, series o animes completos con getMovies/getTvShows/getAnimes |
| `GET /api/provider/collection?provider=&url=&page=` | Sección completa del provider («Ver más») |
| `GET /api/provider/cache/clear` | Limpia las cachés de catálogo |
| `GET /api/catalog` | Catálogo del provider activo (con fallback entre providers) |
| `GET /api/live/categories` | Categorías reales de TV en vivo del provider activo (XuperTV) |
| `GET /api/live/channels?category=&page=&pageSize=` | Canales reales de una categoría de TV en vivo |
| `GET /api/trending` | Home del provider activo, en formato web y enriquecido primero con TMDB |
| `GET /api/search?q=&type=&genre=&year=&provider=` | Búsqueda en el provider, enriquecida con TMDB |
| `GET /api/providers/:name/servers` | Servidores reales del provider para un título |
| `GET /api/providers/:name/video` | Resuelve un servidor a vídeo reproducible. Devuelve `source` (enlace real del provider), `codec` y `proxy` (URL same-origin firmada si el CDN necesita proxy) |
| `GET /api/providers/:name/transcode?id=&start=&mode=` | Prepara un VOD HEVC: `mode=copy` remuxea TS→fMP4 (barato) y `mode=transcode` convierte a H.264. Devuelve la URL HLS same-origin |
| `GET /api/proxy/hls?t=` | Proxy HLS/MP4 con token firmado: reescribe playlists, sirve segmentos/claves y respeta `Range` |
| `GET /api/xuper/*` | Proxy same-origin al servicio local de XuperTV (HLS virtual, segmentos TS, subtítulos y control del reproductor) |
| `GET /api/movie/:id` | Ficha de película normalizada (reparto, tráiler, logo, clasificación) |
| `GET /api/tv/:id` | Ficha de serie/anime normalizada (temporadas, reparto, tráiler, logo, clasificación) |
| `GET /api/tv/:id/season/:n` | Capítulos reales de la temporada `n` (nombre, sinopsis, duración, imagen) |
| `GET /api/:type/:id/videos` | Tráiler elegido del título (`movie` o `tv`) |
| `GET /api/:type/:id/images` | Logo oficial sin fondo del título (PNG transparente) |
| `GET /api/:type/:id/rating` | Clasificación por edad (MX primero, US de respaldo) |
| `GET /api/youtube/trailer?q=` | Último respaldo de tráiler: busca en YouTube y devuelve un `youtube_id` reproducible (caché 30 min) |
| `GET /api/tmdb/*` | Proxy genérico a TMDB: lo que iba tras `/api/tmdb/` se reenvía a `api.themoviedb.org/3/` con la clave del servidor. Es lo que usa la librería del cliente. Sin clave responde `503` con un error JSON claro. |

Rutas de página (SSR):

| Ruta | Qué sirve |
|---|---|
| `GET /` | Home con el catálogo incrustado (`window.__DFLIX_SSR__`) y etiquetas OG |
| `GET /titulo/:type/:id` | Ficha del título (`movie`, `tv` o `anime`) con SSR; abre el detalle al cargar |
| `GET /sw.js`, `GET /manifest.webmanifest` | PWA desde la raíz (alcance `/`) |

Sin clave de TMDB, el catálogo del provider sigue funcionando y
`/api/tmdb/*` responde `503` con un JSON claro, nunca con una clave inventada.

## Despliegue en producción (VPS)

La carpeta [`deploy/`](deploy/) contiene archivos listos para copiar:

- `deploy/dflix.service`: unidad systemd con `Restart=always`, límites de
  descriptores y directorios persistentes.
- `deploy/dflix.env.example`: entorno de producción con rutas de caché, log,
  token del panel y límites de ffmpeg.
- `deploy/Caddyfile`: TLS automático y `flush_interval -1` para streaming.
- `deploy/nginx.conf`: TLS, `proxy_buffering off`, timeouts largos y Range.
- `deploy/logrotate.d-dflix`: rotación semanal del log de reproducciones.
- `deploy/README.md`: guía paso a paso (usuario, permisos, firewall,
  comprobaciones y actualizaciones).

Resumen:

```bash
# 1. Código y dependencias
sudo useradd --system --create-home --shell /usr/sbin/nologin dflix
sudo install -d -o dflix -g dflix -m 750 /opt/dflix
cd /opt/dflix && sudo -u dflix bun install --production

# 2. Entorno (token del panel, secreto del proxy, TMDB y rutas)
sudo install -d -m 750 /etc/dflix
sudo install -m 600 deploy/dflix.env.example /etc/dflix/dflix.env
sudo editor /etc/dflix/dflix.env

# 3. Servicio persistente
sudo install -m 644 deploy/dflix.service /etc/systemd/system/dflix.service
sudo systemctl daemon-reload
sudo systemctl enable --now dflix

# 4. Proxy inverso con TLS (elige Caddy o Nginx)
sudo cp deploy/Caddyfile /etc/caddy/Caddyfile && sudo systemctl reload caddy
# o: deploy/nginx.conf + certbot --nginx
```

Notas:

1. **HTTPS obligatorio**: la PWA y el service worker solo funcionan con
   HTTPS. Caddy obtiene el certificado solo; con Nginx usa `certbot --nginx`.
2. **Dominio y raíz**: el `sw.js` debe servirse en
   `https://tu-dominio.com/sw.js` (en la raíz). No lo metas en una
   subcarpeta: su alcance es su carpeta.
3. **Push con la app cerrada**: el service worker ya sabe recibir push
   (`sw.js`, evento `push`), pero enviarlo necesita un servidor que guarde las
   suscripciones y mande los mensajes con claves VAPID (o un servicio como
   OneSignal/Firebase). La bandeja de avisos local ya funciona sin servidor.
4. **Actualizaciones del service worker**: `sw.js` se sirve con `no-cache`
   para que los cambios lleguen en cuanto despliegues. Al cambiar el código
   del SW, sube la versión de `CACHE` en `public/sw.js` (hoy
   `dflix-shell-v40`).
5. **Proxy de streaming**: define `DFLIX_PROXY_SECRET` con una cadena larga y
   aleatoria, y ajusta `DFLIX_PROXY_TTL` si quieres enlaces más cortos. El
   proxy necesita salida HTTP/HTTPS hacia los CDN de los providers y no debe
   exponerse como proxy genérico: solo acepta tokens firmados por el servidor.
6. **Xvfb y Chromium visible**: para Filemoon y sitios que detectan el modo
   headless, instala `xorg-server-xvfb`, pon `DFLIX_BROWSER_HEADLESS=0` y deja
   `DFLIX_XVFB=auto`. Dflix crea el display virtual, lo apaga al cerrar el
   navegador por inactividad y lo vuelve a crear cuando hace falta. Comprueba
   el estado en `GET /healthz` → `browser.xvfb`.
7. **Caché acotada**: con `DFLIX_TRANSCODE_READRATE=1` y
   `DFLIX_TRANSCODE_WINDOW_SEGMENTS=24`, una sesión de remux conserva unos
   minutos de vídeo, no la película completa. El panel `/dashboard` muestra
   la ruta y el tamaño, y permite borrar la caché terminada o toda la caché.
   Las sesiones pausadas se congelan y se limpian tras
   `DFLIX_TRANSCODE_PAUSED_IDLE_MS`.
8. **Límites**: `DFLIX_TRANSCODE_SESSIONS`, `DFLIX_TRANSCODE_COPY_SESSIONS`,
   `DFLIX_TRANSCODE_CACHE_BYTES`, `DFLIX_TRANSCODE_MIN_FREE`,
   `DFLIX_BROWSER_MAX_PAGES` y `LimitNOFILE=65536` evitan que un pico de
   usuarios agote CPU, disco o sockets.

## Fechas y autoría

- Autor: **Antonio Mirabal**.
- Archivos del proyecto Dflix original: creados el **2026-11-24**, migrados a
  Bun + Elysia el **2026-11-25**. Cada archivo lleva su cabecera de autor.
- Archivos nuevos de la migración (`src/`, `package.json`, `tsconfig.json`,
  `.env.example`, `.gitignore`, este README): creados el **2026-11-25**.
