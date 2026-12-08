/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Extractor VOE
 * ----------------------
 * Traducción de VoeExtractor.java (v1.7.252). El método `extract` quedó
 * como stub `Method not decompiled` (484 unidades), por lo que se expone
 * un error explícito.
 *
 * URL principal: https://voe.sx/
 */
import { Video } from "../models";
import { Extractor } from "./base";

export class VoeExtractor extends Extractor {
  readonly name = "VOE";
  readonly mainUrl = "https://voe.sx/";
  readonly aliasUrls = [
    "https://jilliandescribecompany.com",
    "https://mikaylaarealike.com",
    "https://christopheruntilpoint.com",
    "https://walterprettytheir.com",
    "https://crystaltreatmenteast.com",
    "https://lauradaydo.com",
    "https://lancewhosedifficult.com",
    "https://dianaavoidthey.com",
    "https://jefferycontrolmodel.com",
    "https://charlestoughrace.com",
    "https://richardquestionbuilding.com",
    "https://jessicayeahcatch.com",
    "https://juliewomanwish.com",
    "https://rebeccapracticeloss.com",
    "https://johnbeyondnation.com",
    "https://jamesbornmain.com",
    "https://goofy-banana.com",
  ];

  async extract(): Promise<Video> {
    throw new Error("VOE: jadx no pudo descompilar extract() (Method not decompiled)");
  }
}
