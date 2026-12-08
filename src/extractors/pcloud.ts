/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Pcloud
 * -------------------------
 * Traducción de PcloudExtractor.java (v1.7.252).
 *
 * Flujo original:
 *   1. Extrae el parámetro `code` del enlace.
 *   2. Consulta `https://api.pcloud.com/getpublinkdownload?code=…`.
 *   3. Compone `https://<hosts[0]><path>` con la respuesta JSON.
 *
 * URL principal: https://u.pcloud.link
 */
import { Video } from "../models";
import { httpJson } from "../core/http";
import { matchGroup } from "../core/utils";
import { Extractor } from "./base";

interface PcloudResponse {
  path?: string | null;
  hosts?: string[] | null;
}

export class PcloudExtractor extends Extractor {
  readonly name = "Pcloud";
  readonly mainUrl = "https://u.pcloud.link";

  async extract(link: string): Promise<Video> {
    const code = matchGroup(link, /code=([^&]+)/);
    if (!code) throw new Error("Code not found in URL");

    const apiUrl = `https://api.pcloud.com/getpublinkdownload?code=${code}`;

    try {
      const data = await httpJson<PcloudResponse>(apiUrl);

      const path = data.path;
      if (!path) throw new Error("Path not found in API response");

      const hosts = data.hosts;
      if (!hosts) throw new Error("Hosts not found in API response");
      if (hosts.length === 0) throw new Error("Hosts array is empty");

      return new Video({ source: `https://${hosts[0]}${path}` });
    } catch (error) {
      throw new Error(
        `Failed to parse API response: ${(error as Error).message}`,
        { cause: error },
      );
    }
  }
}
