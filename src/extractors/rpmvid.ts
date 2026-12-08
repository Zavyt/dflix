/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor Rpmvid
 * -------------------------
 * Traducción de RpmvidExtractor.java (v1.7.252). El método `extract` quedó
 * como stub `Method not decompiled` (1564 unidades), por lo que se expone
 * un error explícito. Se conservan las claves y helpers del APK.
 *
 * URL principal: https://rpmvid.com
 */
import { createDecipheriv } from "node:crypto";
import { Video } from "../models";
import { substringBefore } from "../core/utils";
import { Extractor } from "./base";

const KEY = Buffer.from("kiemtienmua911ca", "utf8");
const IV = Buffer.from("1234567890oiuytr", "utf8");

export class RpmvidExtractor extends Extractor {
  readonly name = "Rpmvid";
  readonly mainUrl = "https://rpmvid.com";
  readonly aliasUrls = [
    "https://cubeembed.rpmvid.com",
    "https://bummi.upns.xyz",
    "https://loadm.cam",
    "https://anibum.playerp2p.online",
    "https://pelisplus.upns.pro",
    "https://pelisplus.rpmstream.live",
    "https://pelisplus.strp2p.com",
    "https://flemmix.upns.pro",
    "https://moflix.rpmplay.xyz",
    "https://moflix.upns.xyz",
    "https://flix2day.xyz",
    "https://primevid.click",
    "https://totocoutouno.rpmlive.online",
    "https://dismoiceline.uns.bio",
    "https://doremifasol.ezplayer.me",
    "https://marcus.p2pstream.vip",
    "https://animeav1.uns.bio",
  ];

  async extract(_link?: string): Promise<Video> {
    throw new Error("Rpmvid: jadx no pudo descompilar extract() (Method not decompiled)");
  }

  /** Equivale a RpmvidExtractor.extractId. */
  private extractId(link: string): string | null {
    const hash = link.indexOf("#");
    if (hash >= 0 && hash < link.length - 1) {
      return substringBefore(link.slice(hash + 1), "&");
    }
    const id = link.replace(/\/+$/, "").split("/").pop()?.trim();
    return id ? id : null;
  }

  /** Equivale a RpmvidExtractor.decryptHexPayload. */
  private decryptHexPayload(hex: string): string {
    const clean = hex.toLowerCase().replace(/[^0-9a-f]/g, "");
    const padded = clean.length % 2 === 0 ? clean : "0" + clean;
    const decipher = createDecipheriv("aes-128-cbc", KEY, IV);
    return Buffer.concat([
      decipher.update(Buffer.from(padded, "hex")),
      decipher.final(),
    ]).toString("utf8");
  }
}
