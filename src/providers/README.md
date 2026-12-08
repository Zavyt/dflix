# Providers traducidos (`src/providers`)

Traducción de `providers-extractores/com/streamflixreborn/streamflix/providers/*.java`
(StreamFlix Reborn v1.7.252, código descompilado con jadx).

## Contrato

Cada provider extiende `BaseProvider` (`src/providers/base.ts`) y declara:

```ts
export class MiProvider extends BaseProvider {
  readonly name = "MiProvider";
  readonly baseUrl = "https://...";
  readonly logo = "https://...";
  readonly language = "es";
  readonly support = { movies: true, tvShows: true }; // iptv: true para IPTV

  async getHome(): Promise<Category[]> { ... }
  async search(query: string, page = 1): Promise<SearchResult[]> { ... }
  async getMovies(page = 1): Promise<Movie[]> { ... }
  async getTvShows(page = 1): Promise<TvShow[]> { ... }
  async getMovie(id: string): Promise<Movie> { ... }
  async getTvShow(id: string): Promise<TvShow> { ... }
  async getEpisodesBySeason(id: string, season?: number): Promise<Episode[]> { ... }
  async getServers(id: string, type: VideoType): Promise<VideoServer[]> { ... }
  async getVideo(server: VideoServer): Promise<Video> { ... }
}
```

- Java `getHome(Continuation)` → `getHome()`.
- Java `search(str, i)` → `search(query, page)` (página 1-based, como el APK).
- Java `getEpisodesBySeason(str)` normalmente recibe `"id|temporada"`. Acepta también
  `season` separado: si llega, usa `id` tal cual; si no, separa por `|`.
- Java `getServers(str, Video.Type)` → `getServers(id, type)`.
- Java `getVideo(Video.Server)` → `getVideo(server)`.
- Java `Video.Server` → `VideoServer` (`id`, `name`, `src`, `video`).
- Java `new Video(source, null, headers, null, false, false, false, …)` →
  `new Video({ source, headers })`.
- `getVideo` suele delegar en `extractors.extract(server.id, server)`.

## Modelos

`Movie`, `TvShow`, `Episode`, `Season`, `Category`, `Genre`, `People`,
`Video`, `VideoServer` y `Subtitle` están en `src/models/index.ts`. Usa
objetos de inicialización; no traduzcas los constructores posicionales de
Kotlin:

```ts
new Movie({ id, title, poster, rating, genres, cast });
new TvShow({ id, title, poster, seasons, genres, cast });
new Episode({ id, number, title, poster });
new Season({ id: `${id}|${n}`, number: n, title: `Temporada ${n}` });
new Category({ name: "Últimos Estrenos", list: shows });
new VideoServer({ id: dataOption, name: `${texto} [LAT]` });
```

## HTTP y HTML (Cheerio)

- `httpDoc(url, opts)` descarga y parsea HTML (Jsoup).
- `httpText`, `httpJson`, `httpOk`, `httpBytes`, `httpPostForm` para lo demás.
- **Cheerio no tiene `doc.select()`**: usa `doc("selector")`.
  - `doc.selectFirst("x")` → `doc("x").first()`.
  - `.first().text()`, `.first().attr("href")`, `.toArray()`.
  - En un `Element` de un `.each((_, el) => …)`: `doc(el).find("a")`,
    `el.attribs["href"]`, `doc(el).text()`.
- Las pseudoclases `:contains(...)`, `:has(...)` y `:not(...)` funcionan.
- Para scripts: `doc("script").each((_, el) => doc(el).text())`.

## Reglas de fidelidad

1. **No inventar URLs, endpoints ni selectores.** Si el Java los tiene, se
   conservan tal cual (incluidos dominios antiguos).
2. Si un método es `UnsupportedOperationException("Method not decompiled")`,
   lanza `new ProviderUnsupportedError(this.name, "metodo")`; no devuelvas
   datos falsos. Si el flujo se puede reconstruir con las funciones auxiliares
   que sí se conservaron, impleméntalo y deja un comentario.
3. No añadas dependencias nuevas; usa `src/core/*` y `src/models`.
4. No edites archivos compartidos (`src/providers/index.ts`, `src/api.ts`,
   `src/index.ts`) salvo que la tarea lo pida: cada traducción va en su archivo.
5. Comenta en español, con el nombre del archivo Java original y las
   limitaciones conocidas.
6. Comprueba tipos con `bun run check` y corrige solo tus archivos.

## Ejemplos canónicos

- `src/providers/cinecalidad.ts` — HTML, búsqueda, detalle, episodios,
  servidores y delegación al extractor.
- `src/providers/cinecity.ts` — IPTV/M3U, ids base64, caché y validación de
  streams.

## Estado

- Traducidos: CineCalidad, CineCity/MAGISTV.
- El catálogo completo del APK está en `known.ts`; la API compara ambos y
  reporta los pendientes en `/api/providers/status`.
