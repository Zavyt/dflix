/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Registro de extractores
 * -------------------------------
 * Equivale a `Extractor.Companion.extractors` del APK. El orden importa:
 * algunos hosts comparten dominio y el primero que coincide resuelve.
 *
 * Cada extractor traducido se registra aquí. Los hosts que dependen de
 * stubs `Method not decompiled` o de WebView quedan traducidos como clases
 * con error explícito, nunca con enlaces inventados.
 */
import { ExtractorRegistry } from "./base";
import { AfterDarkExtractor } from "./afterdark";
import { AmazonDriveExtractor } from "./amazondrive";
import { ApiVoirFilmExtractor } from "./apivoirfilm";
import { BigWarpExtractor } from "./bigwarp";
import { ChillxExtractor, ChillxMoviesapiExtractor, JeanExtractor } from "./chillx";
import { CloseloadExtractor } from "./closeload";
import { DailymotionExtractor } from "./dailymotion";
import { DeltaBitExtractor } from "./deltabit";
import { DoodExtractor, DoodLaExtractor, DoodLiExtractor } from "./doodla";
import { DroploadExtractor } from "./dropload";
import { EinschaltenExtractor } from "./einschalten";
import { FastreamExtractor } from "./fastream";
import { FilemoonExtractor } from "./filemoon";
import { FirestreamExtractor } from "./firestream";
import { FrembedExtractor } from "./frembed";
import { FsvidExtractor } from "./fsvid";
import { GoodstreamExtractor } from "./goodstream";
import { GoogleDriveExtractor } from "./googledrive";
import { GuploadExtractor } from "./gupload";
import { GxPlayerExtractor } from "./gxplayer";
import { HexloadExtractor } from "./hexload";
import { HxfileExtractor } from "./hxfile";
import { JKPlayerExtractor } from "./jkplayer";
import { LamovieExtractor } from "./lamovie";
import { LoadXExtractor } from "./loadx";
import { LuluVdoExtractor } from "./luluvdo";
import { MagaSavorExtractor } from "./magasavor";
import { MailRuExtractor } from "./mailru";
import { MaxstreamExtractor } from "./maxstream";
import { MixDropExtractor } from "./mixdrop";
import { MoflixExtractor } from "./moflix";
import { MovieMasterExtractor } from "./moviemaster";
import { MoviesapiExtractor } from "./moviesapi";
import { Mp4UploadExtractor } from "./mp4upload";
import { MStreamDayExtractor } from "./mstreamday";
import { MyFileStorageExtractor } from "./myfilestorage";
import { NekostreamExtractor } from "./nekostream";
import { NinjaStreamExtractor } from "./ninjastream";
import { NuuploadExtractor } from "./nuupload";
import { OkruExtractor } from "./okru";
import { OneuploadExtractor } from "./oneupload";
import { OnRegardeOuExtractor } from "./onregardeou";
import { PcloudExtractor } from "./pcloud";
import { PDrainExtractor } from "./pdrain";
import { PlusPomlaExtractor } from "./pluspomla";
import { PrimeSrcExtractor } from "./primesrc";
import {
  DokicloudExtractor,
  MegacloudExtractor,
  PremiumEmbedingExtractor,
  RabbitstreamExtractor,
} from "./rabbitstream";
import { RidooExtractor } from "./ridoo";
import { RpmvidExtractor } from "./rpmvid";
import { SaveFilesExtractor } from "./savefiles";
import { ShareCloudyExtractor } from "./sharecloudy";
import { StreamhubExtractor } from "./streamhub";
import { StreamixExtractor } from "./streamix";
import { StreamlareExtractor } from "./streamlare";
import { StreamrubyExtractor } from "./streamruby";
import { StreamSBExtractor } from "./streamsb";
import { StreamtapeExtractor } from "./streamtape";
import { StreamUpExtractor } from "./streamup";
import {
  HlswishExtractor,
  PlayerwishExtractor,
  StreamWishExtractor,
  SwiftPlayersExtractor,
  SwishExtractor,
  UqloadsXyz,
} from "./streamwish";
import { SupervideoExtractor } from "./supervideo";
import { TurbovidExtractor } from "./turbovid";
import { TurbovioExtractor } from "./turbovio";
import { TwoEmbedExtractor } from "./twoembed";
import { UchExtractor } from "./uch";
import { UpZurExtractor } from "./upzur";
import { UqloadExtractor } from "./uqload";
import { UpzoneExtractor } from "./upzone";
import { USTRExtractor } from "./ustr";
import { VeevExtractor } from "./veev";
import { VidaraExtractor } from "./vidara";
import { VidemExtractor } from "./videm";
import { VideoappExtractor } from "./videoapp";
import { VideoSibNetExtractor } from "./videosibnet";
import { VidflixExtractor } from "./vidflix";
import { VidGuardExtractor } from "./vidguard";
import { VidHideExtractor } from "./vidhide";
import { VidLinkExtractor } from "./vidlink";
import { VidloveExtractor } from "./vidlove";
import { VidMoLyExtractor, VidMoLyToDomainExtractor } from "./vidmoly";
import { VidnestExtractor } from "./vidnest";
import { VidoraExtractor } from "./vidora";
import { VidozaExtractor } from "./vidoza";
import { VidplayExtractor } from "./vidplay";
import { VidPlyExtractor } from "./vidply";
import { VidrockExtractor } from "./vidrock";
import { VidsrcNetExtractor } from "./vidsrcnet";
import { VidsrcRuExtractor } from "./vidsrcru";
import { VidsrcToExtractor } from "./vidsrcto";
import { VidsonicExtractor } from "./vidsonic";
import { VidxGoExtractor } from "./vidxgo";
import { VidzeeExtractor } from "./vidzee";
import { VidzyExtractor } from "./vidzy";
import { VixcloudExtractor } from "./vixcloud";
import { VixSrcExtractor } from "./vixsrc";
import { VoeExtractor } from "./voe";
import { VtubeExtractor } from "./vtube";
import { YourUploadExtractor } from "./yourupload";
import { ZillaExtractor } from "./zilla";

export * from "./base";
export * from "./known";
export * from "./generic-packed-source";
export * from "./afterdark";
export * from "./amazondrive";
export * from "./apivoirfilm";
export * from "./bigwarp";
export * from "./chillx";
export * from "./closeload";
export * from "./dailymotion";
export * from "./deltabit";
export * from "./doodla";
export * from "./dropload";
export * from "./einschalten";
export * from "./fastream";
export * from "./filemoon";
export * from "./firestream";
export * from "./frembed";
export * from "./fsvid";
export * from "./goodstream";
export * from "./googledrive";
export * from "./gupload";
export * from "./gxplayer";
export * from "./hexload";
export * from "./hxfile";
export * from "./jkplayer";
export * from "./lamovie";
export * from "./loadx";
export * from "./luluvdo";
export * from "./magasavor";
export * from "./mailru";
export * from "./maxstream";
export * from "./mixdrop";
export * from "./moflix";
export * from "./moviemaster";
export * from "./moviesapi";
export * from "./mp4upload";
export * from "./mstreamday";
export * from "./myfilestorage";
export * from "./nekostream";
export * from "./ninjastream";
export * from "./nuupload";
export * from "./okru";
export * from "./oneupload";
export * from "./onregardeou";
export * from "./pcloud";
export * from "./pdrain";
export * from "./pluspomla";
export * from "./primesrc";
export * from "./rabbitstream";
export * from "./ridoo";
export * from "./rpmvid";
export * from "./savefiles";
export * from "./sharecloudy";
export * from "./streamhub";
export * from "./streamix";
export * from "./streamlare";
export * from "./streamruby";
export * from "./streamsb";
export * from "./streamtape";
export * from "./streamup";
export * from "./streamwish";
export * from "./supervideo";
export * from "./turbovid";
export * from "./turbovio";
export * from "./twoembed";
export * from "./uch";
export * from "./upzur";
export * from "./uqload";
export * from "./upzone";
export * from "./ustr";
export * from "./veev";
export * from "./vidara";
export * from "./videm";
export * from "./videoapp";
export * from "./videosibnet";
export * from "./vidflix";
export * from "./vidguard";
export * from "./vidhide";
export * from "./vidlink";
export * from "./vidlove";
export * from "./vidmoly";
export * from "./vidnest";
export * from "./vidora";
export * from "./vidoza";
export * from "./vidplay";
export * from "./vidply";
export * from "./vidrock";
export * from "./vidsrcnet";
export * from "./vidsrcru";
export * from "./vidsrcto";
export * from "./vidsonic";
export * from "./vidxgo";
export * from "./vidzee";
export * from "./vidzy";
export * from "./vixcloud";
export * from "./vixsrc";
export * from "./voe";
export * from "./vtube";
export * from "./yourupload";
export * from "./zilla";

/** Instancia compartida por providers y API. */
export const extractors = new ExtractorRegistry([
  new MixDropExtractor(),
  new Mp4UploadExtractor(),
  new StreamlareExtractor(),
  new AfterDarkExtractor(),
  new AmazonDriveExtractor(),
  new ApiVoirFilmExtractor(),
  new BigWarpExtractor(),
  new ChillxExtractor(),
  new ChillxMoviesapiExtractor(),
  new JeanExtractor(),
  new CloseloadExtractor(),
  new DailymotionExtractor(),
  new DeltaBitExtractor(),
  new DoodLaExtractor(),
  new DoodLiExtractor(),
  new DoodExtractor(),
  new DroploadExtractor(),
  new EinschaltenExtractor(),
  new FastreamExtractor(),
  new FilemoonExtractor(),
  new FirestreamExtractor(),
  new FrembedExtractor(),
  new FsvidExtractor(),
  new GoodstreamExtractor(),
  new GoogleDriveExtractor(),
  new GuploadExtractor(),
  new GxPlayerExtractor(),
  new HexloadExtractor(),
  new HxfileExtractor(),
  new JKPlayerExtractor(),
  new LamovieExtractor(),
  new LoadXExtractor(),
  new LuluVdoExtractor(),
  new MagaSavorExtractor(),
  new MailRuExtractor(),
  new MaxstreamExtractor(),
  new MoflixExtractor(),
  new MovieMasterExtractor(),
  new MoviesapiExtractor(),
  new MStreamDayExtractor(),
  new MyFileStorageExtractor(),
  new NekostreamExtractor(),
  new NinjaStreamExtractor(),
  new NuuploadExtractor(),
  new OkruExtractor(),
  new OneuploadExtractor(),
  new OnRegardeOuExtractor(),
  new PcloudExtractor(),
  new PDrainExtractor(),
  new PlusPomlaExtractor(),
  new PrimeSrcExtractor(),
  new RabbitstreamExtractor(),
  new MegacloudExtractor(),
  new DokicloudExtractor(),
  new PremiumEmbedingExtractor(),
  new RidooExtractor(),
  new RpmvidExtractor(),
  new SaveFilesExtractor(),
  new ShareCloudyExtractor(),
  new StreamhubExtractor(),
  new StreamixExtractor(),
  new StreamrubyExtractor(),
  new StreamSBExtractor(),
  new StreamtapeExtractor(),
  new StreamUpExtractor(),
  new StreamWishExtractor(),
  new UqloadsXyz(),
  new SwishExtractor(),
  new HlswishExtractor(),
  new PlayerwishExtractor(),
  new SwiftPlayersExtractor(),
  new SupervideoExtractor(),
  new TurbovidExtractor(),
  new TurbovioExtractor(),
  new TwoEmbedExtractor(),
  new UchExtractor(),
  new UpZurExtractor(),
  new UqloadExtractor(),
  new UpzoneExtractor(),
  new USTRExtractor(),
  new VeevExtractor(),
  new VidaraExtractor(),
  new VidemExtractor(),
  new VideoappExtractor(),
  new VideoSibNetExtractor(),
  new VidflixExtractor(),
  new VidGuardExtractor(),
  new VidHideExtractor(),
  new VidLinkExtractor(),
  new VidloveExtractor(),
  new VidMoLyExtractor(),
  new VidMoLyToDomainExtractor(),
  new VidnestExtractor(),
  new VidoraExtractor(),
  new VidozaExtractor(),
  new VidplayExtractor(),
  new VidPlyExtractor(),
  new VidrockExtractor(),
  new VidsrcNetExtractor(),
  new VidsrcRuExtractor(),
  new VidsrcToExtractor(),
  new VidsonicExtractor(),
  new VidxGoExtractor(),
  new VidzeeExtractor(),
  new VidzyExtractor(),
  new VixcloudExtractor(),
  new VixSrcExtractor(),
  new VoeExtractor(),
  new VtubeExtractor(),
  new YourUploadExtractor(),
  new ZillaExtractor(),
]);
