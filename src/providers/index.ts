/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Registro de providers traducidos
 * ----------------------------------------
 * Solo se registran clases realmente traducidas. El catálogo
 * `known.ts` contiene además los providers del APK que todavía no
 * tienen traducción, para que la API informe de su estado sin fingir
 * que funcionan.
 */
import { ProviderRegistry } from "./base";
import { XuperTvProvider } from "./xuper";

export * from "./base";
export * from "./known";
export * from "./animebum";
export * from "./cinecalidad";
export * from "./cinecity";
export * from "./plutotv";
export * from "./sololatino";
export * from "./tioanime";
export * from "./xuper";

/**
 * Instancia compartida por la API y los extractores que la necesiten.
 *
 * Por ahora solo está activo XuperTV: es el único que aparece en el
 * selector de Ajustes y el único que se usa como fallback. Los demás
 * providers siguen en el código (y exportados arriba); para reactivarlos
 * basta con volver a importar sus clases y añadirlas a esta lista.
 */
export const providers = new ProviderRegistry([
  new XuperTvProvider(),
]);
