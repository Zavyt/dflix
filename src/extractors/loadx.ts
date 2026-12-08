/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor LoadX
 * ------------------------
 * Traducción de LoadXExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Pide el enlace con User-Agent de Firefox 139 y captura la cookie
 *      `fireplayer_player` de `Set-Cookie`.
 *   2. POST a `/player/index.php?data=<code>&do=getVideo` con la cookie.
 *   3. Devuelve `videoSource` como HLS con las cabeceras del APK.
 *
 * URL principal: https://loadx.ws/
 */
import { Video } from "../models";
import { httpText } from "../core/http";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:139.0) Gecko/20100101 Firefox/139.0";

function setCookies(headers: Headers): string[] {
  const withGetter = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof withGetter.getSetCookie === "function") return withGetter.getSetCookie();
  const single = headers.get("set-cookie");
  return single ? [single] : [];
}

export class LoadXExtractor extends Extractor {
  readonly name = "LoadX";
  readonly mainUrl = "https://loadx.ws/";

  async extract(link: string): Promise<Video> {
    const code = link.substring(link.lastIndexOf("/") + 1);

    const page = await httpText(link, {
      headers: { "User-Agent": USER_AGENT },
    });

    const cookieLine = setCookies(page.headers).find((cookie) =>
      cookie.startsWith("fireplayer_player="),
    );
    if (!cookieLine) throw new Error("fireplayer_player cookie not found");
    const cookie = cookieLine.split(";")[0];

    const target =
      `${this.mainUrl.replace(/\/+$/, "")}/player/index.php` +
      `?data=${encodeURIComponent(code)}&do=getVideo`;

    const response = await httpText(target, {
      method: "POST",
      body: "",
      headers: {
        "User-Agent": USER_AGENT,
        "Referer": "https://loadx.ws",
        "Cookie": cookie,
        "Accept": "*/*",
        "Accept-Language": "de,en-US;q=0.7,en;q=0.3",
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "X-Requested-With": "XMLHttpRequest",
        "Origin": "https://loadx.ws",
        "Sec-GPC": "1",
        "Connection": "keep-alive",
        "Sec-Fetch-Dest": "empty",
        "Sec-Fetch-Mode": "cors",
        "Sec-Fetch-Site": "same-origin",
      },
    });

    let source = "";
    try {
      const data = JSON.parse(response.body) as { videoSource?: string };
      source = data.videoSource ?? "";
    } catch (error) {
      throw new Error(`Failed to parse LoadX response: ${(error as Error).message}`, {
        cause: error,
      });
    }
    if (!source) throw new Error("videoSource not found in response");

    return new Video({
      source,
      type: "hls",
      headers: {
        "User-Agent": USER_AGENT,
        "Referer": this.mainUrl,
        "Origin": this.mainUrl,
        "Accept": "*/*",
        "Accept-Language": "en-US,en;q=0.5",
        "Connection": "keep-alive",
        "Cookie": cookie,
      },
    });
  }
}
