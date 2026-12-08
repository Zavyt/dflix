/**
 * Autor: Antonio Mirabal · 2026-12-08
 * Dflix · Entrada de la función en Vercel.
 * ----------------------------------------
 * Vercel solo empaqueta archivos extra (includeFiles) en funciones
 * dentro de `api/`, y la app sirve sus estáticos (CSS, JS, imágenes)
 * desde `public/`. Por eso la función vive aquí y reexporta la app
 * de `src/`; con el rewrite de `vercel.json` todo el tráfico pasa
 * por esta función, que sí lleva `public/` dentro del paquete.
 */
import app from "../src/index";

export default app;
