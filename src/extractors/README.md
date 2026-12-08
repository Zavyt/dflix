# Extractores traducidos (`src/extractors`)

Traducción de `streamflix/extractors/*.java`
(StreamFlix Reborn v1.7.252, código descompilado con jadx).

## Contrato

Cada extractor extiende `Extractor` (`src/extractors/base.ts`):

```ts
export class MiExtractor extends Extractor {
  readonly name = "MiHost";
  readonly mainUrl = "https://mihost.com";
  readonly aliasUrls = ["https://www.mihost.com"];
  readonly rotatingDomain = [/^mh\d+\.[a-z]+$/i];

  async extract(link: string): Promise<Video> { ... }
}
```

- `extract(link, server?)` resuelve la URL del reproductor a un `Video` con
  `source` directa, `headers` y `type` (`"mp4"`, `"hls"`, `"iframe"`…).
- Si un host usa un iframe que no se puede resolver, devuelve
  `new Video({ source: link, type: "iframe", headers })` solo si el Java lo
  hacía; si no, lanza un error explicativo.
- Java `new Video(source, null, headers, null, …)` →
  `new Video({ source, headers })`.

## Utilidades disponibles

- `httpDoc`, `httpText`, `httpJson`, `httpOk`, `httpBytes`, `httpPostForm`,
  `absoluteUrl`, `withQuery` (`src/core/http.ts`).
- `JsUnpacker` (`src/core/js-unpacker.ts`): `new JsUnpacker(code).unpack()`.
- `generateKeyAndIv`, `cryptoAesHandler`, `decryptCryptoAes`,
  `decryptF7`, `aaDecode` (`src/core/crypto.ts`).
- `base64Decode`, `base64Encode`, `base64UrlDecode`, `parseNumber`,
  `parseDate`, `substringAfter`, `substringBefore`, `matchGroup`, etc.
  (`src/core/utils.ts`).
- `GenericPackedSourceExtractor` para hosts que esconden el enlace en
  `eval(function(p,a,c,k,e,d)…)` y/o redirecciones JS.

## Cheerio

- No existe `doc.select()`: usa `doc("selector")`.
- `doc.selectFirst("x")` → `doc("x").first()`.
- En callbacks `.each((_, el) => …)`: `doc(el).find("a")`,
  `el.attribs["href"]`, `doc(el).text()`, `doc(el).html()`.
- Las pseudoclases `:contains`, `:has`, `:not` funcionan.

## Reglas de fidelidad

1. **No inventar hosts, URLs, claves ni algoritmos.** Se conserva la lógica
   del Java, incluidas las cabeceras (`User-Agent`, `Referer`, `Origin`).
2. Si el método es un stub `Method not decompiled`, lanza un `Error` con el
   nombre del extractor y el motivo; no devuelvas enlaces falsos. Si hay
   partes auxiliares que permiten reconstruirlo, impleméntalo y coméntalo.
3. Los extractores que solo cambian nombre/URLs pueden extender
   `GenericPackedSourceExtractor` (ejemplo: `src/extractors/mp4upload.ts`).
4. No edites archivos compartidos (`src/extractors/index.ts`, `src/api.ts`,
   `src/index.ts`) salvo que la tarea lo pida.
5. Comenta en español, indicando el archivo Java de origen.
6. Verifica con `bun run check` y corrige solo tus archivos.

## Ejemplos canónicos

- `src/extractors/mixdrop.ts` — ofuscación, normalización de dominios y
  cabeceras.
- `src/extractors/generic-packed-source.ts` — base compartida.
- `src/extractors/mp4upload.ts` y `src/extractors/streamlare.ts` — subclases
  mínimas.

## Estado

Se han creado módulos TypeScript para las 98 clases de extractor de
`streamflix/extractors` (además de las variantes anidadas DoodLi/Dood,
Chillx Jean/Moviesapi, StreamWish Uqloads/Swish/Hlswish/Playerwish/SwiftPlayer,
VidMoLy ToDomain y Rabbitstream Megacloud/Dokicloud/PremiumEmbeding).

- Traducción funcional completa: MixDrop, Mp4Upload, Streamlare, MailRu,
  NinjaStream, PDrain, StreamSB, Uch, Vidoza, Zilla, Fastream, Ridoo,
  ShareCloudy, YourUpload, Pcloud, Oneupload, GoogleDrive, Goodstream,
  BigWarp, Videoapp, Dropload, Einschalten, USTR, MagaSavor, Streamruby,
  Vidsonic, SaveFiles, VideoSibNet, Vidora, UpZur, GxPlayer, LuluVdo,
  Dailymotion, JKPlayer, Streamix, Streamhub, Okru, Vidsrc.Ru (fallback
  HTTP), VidMoLy, Hxfile, MStreamDay, VidHide, Vidnest, Hexload, StreamUp,
  Lamovie, VidLink (fallback HTTP), VidPly, Fsvid, LoadX, Vidzy, Gupload,
  DeltaBit, Vidara, Uqload, Chillx, TurboVid, TurboVio, Firestream,
  PrimeSrc, Veev, MovieMaster, Vidrock, Vidzee, Upzone, Nuupload, Vtube,
  Moviesapi, 2Embed, Videm, Vidlove, VidxGo, Vidflix, Vidsrc.to y
  Filemoon (vía navegador/Playwright).
- Clases con error explícito (sin fuente inventada): las que dependen de
  `Method not decompiled` (Supervideo, AmazonDrive, Streamtape, VidGuard,
  PlusPomla, VOE, MyFileStorage, Rpmvid, Maxstream, Moflix), WebView
  (Vixcloud, VixSrc) o descifradores externos (Vidsrc.net, Nekostream,
  Frembed, Rabbitstream).

El catálogo completo está en `known.ts`; `/api/extractors/status` informa
del estado de cada host.
