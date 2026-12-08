/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor MyFileStorage
 * --------------------------------
 * Traducción de MyFileStorageExtractor.java (v1.7.252). El método `extract`
 * quedó como stub `Method not decompiled` (256 unidades), por lo que se
 * expone un error explícito. `nowTvServer` sí se conserva.
 *
 * URL principal: https://myfilestorage.xyz
 */
import { Video, VideoServer, type VideoType } from "../models";
import { Extractor } from "./base";

export class MyFileStorageExtractor extends Extractor {
  readonly name = "MyFileStorage";
  readonly mainUrl = "https://myfilestorage.xyz";

  nowTvServer(type: VideoType): VideoServer {
    let src: string;
    if (type.kind === "episode") {
      const episode = String(type.number ?? 0).padStart(2, "0");
      src = `${this.mainUrl}/tv/${type.id}/s${type.season ?? 0}e${episode}.mp4`;
    } else {
      src = `${this.mainUrl}/${type.id}.mp4`;
    }
    return new VideoServer({ id: this.name, name: this.name, src });
  }

  async extract(): Promise<Video> {
    throw new Error(
      "MyFileStorage: jadx no pudo descompilar extract() (Method not decompiled)",
    );
  }
}
