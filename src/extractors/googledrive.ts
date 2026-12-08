/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Google Drive
 * -------------------------------
 * Traducción de GoogleDriveExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Extrae el id de `/file/d/<id>`.
 *   2. Consulta la API de playback de Google Workspace Video con la clave
 *      pública y `$unique=gc999` que usa el APK.
 *   3. Devuelve `mediaStreamingData.hlsManifestUrl` con las cabeceras de
 *      reproducción de Google.
 *
 * URL principal: https://drive.google.com
 */
import { Video } from "../models";
import { httpJson, withQuery } from "../core/http";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";

const API_BASE = "https://content-workspacevideo-pa.googleapis.com/";
const API_KEY = "AIzaSyDVQw45DwoYh632gvsP5vPDqEKvb-Ywnb8";

const API_HEADERS: Record<string, string> = {
  "accept": "*/*",
  "accept-language": "it-IT,it;q=0.9,en-US;q=0.8,en;q=0.7",
  "cache-control": "no-cache",
  "origin": "https://drive.google.com",
  "pragma": "no-cache",
  "priority": "u=1, i",
  "referer": "https://drive.google.com/",
  "sec-ch-ua": '"Chromium";v="142", "Google Chrome";v="142", "Not_A Brand";v="99"',
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": '"Windows"',
  "sec-fetch-dest": "empty",
  "sec-fetch-mode": "cors",
  "sec-fetch-site": "cross-site",
  "user-agent": USER_AGENT,
  "x-browser-channel": "stable",
  "x-browser-copyright": "Copyright 2025 Google LLC. All Rights reserved.",
  "x-browser-validation": "Aj9fzfu+SaGLBY9Oqr3S7RokOtM=",
  "x-browser-year": "2025",
  "x-clientdetails":
    "appVersion=5.0%20(Windows%20NT%2010.0%3B%20Win64%3B%20x64)%20AppleWebKit%2F537.36%20" +
    "(KHTML%2C%20like%20Gecko)%20Chrome%2F142.0.0.0%20Safari%2F537.36&platform=Win32&" +
    "userAgent=Mozilla%2F5.0%20(Windows%20NT%2010.0%3B%20Win64%3B%20x64)%20AppleWebKit%2F537.36%20" +
    "(KHTML%2C%20like%20Gecko)%20Chrome%2F142.0.0.0%20Safari%2F537.36",
  "x-goog-encode-response-if-executable": "base64",
  "x-javascript-user-agent": "google-api-javascript-client/1.1.0",
  "x-requested-with": "XMLHttpRequest",
};

interface GoogleDrivePlayback {
  mediaStreamingData?: {
    hlsManifestUrl?: string | null;
  } | null;
}

export class GoogleDriveExtractor extends Extractor {
  readonly name = "GoogleDrive";
  readonly mainUrl = "https://drive.google.com";

  async extract(link: string): Promise<Video> {
    const fileId = matchGroup(link, /\/file\/d\/([^/]+)/);
    if (!fileId) throw new Error("File ID not found in URL");

    const playbackUrl = withQuery(
      `${API_BASE}v1/drive/media/${fileId}/playback`,
      { key: API_KEY, "$unique": "gc999" },
    );

    const playback = await httpJson<GoogleDrivePlayback>(playbackUrl, {
      headers: API_HEADERS,
    });

    const source = playback.mediaStreamingData?.hlsManifestUrl;
    if (!source) throw new Error("HLS manifest URL not found");

    return new Video({
      source,
      type: "hls",
      headers: {
        "Accept": "*/*",
        "Accept-Language": "it-IT,it;q=0.9,en-US;q=0.8,en;q=0.7",
        "Cache-Control": "no-cache",
        "Connection": "keep-alive",
        "Origin": "https://youtube.googleapis.com",
        "Pragma": "no-cache",
        "Referer": "https://youtube.googleapis.com/",
        "Sec-Fetch-Dest": "empty",
        "Sec-Fetch-Mode": "cors",
        "Sec-Fetch-Site": "cross-site",
        "Sec-Fetch-Storage-Access": "active",
        "User-Agent": USER_AGENT,
        "X-Browser-Channel": "stable",
        "X-Browser-Copyright": "Copyright 2025 Google LLC. All Rights reserved.",
        "X-Browser-Validation": "Aj9fzfu+SaGLBY9Oqr3S7RokOtM=",
        "X-Browser-Year": "2025",
        "sec-ch-ua": '"Chromium";v="142", "Google Chrome";v="142", "Not_A Brand";v="99"',
        "sec-ch-ua-mobile": "?0",
        "sec-ch-ua-platform": '"Windows"',
        "Content-Type": "application/x-www-form-urlencoded",
      },
    });
  }
}
