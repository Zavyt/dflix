/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Desempaquetador de JavaScript ofuscado (JsUnpacker)
 * -----------------------------------------------------------
 * Traducción exacta de com/streamflixreborn/streamflix/utils/JsUnpacker.java.
 * Muchos hosts de vídeo esconden el enlace dentro de:
 *
 *   eval(function(p,a,c,k,e,d){…}('…',36,123,'a|b|c'.split('|'),0,{}))
 *
 * `unpack()` devuelve el código original o `null` si no es un packer.
 */

export class JsUnpacker {
  packedJS: string;

  constructor(packedJS: string) {
    this.packedJS = packedJS;
  }

  /** Detecta el patrón típico de Dean Edwards packer. */
  detect(): boolean {
    return /eval\(function\(p,a,c,k,e,[rd]/.test(this.packedJS.replace(/\s/g, ""));
  }

  /** Desempaqueta el script; devuelve null si no se reconoce. */
  unpack(): string | null {
    try {
      // La misma expresión regular que usa la app Android.
      const matcher = /\}\s*\('(.*)',\s*(.*?),\s*(\d+),\s*'(.*?)'\.split\('\|'\)/s.exec(this.packedJS);
      if (!matcher) return null;

      const source = matcher[1].replace(/\\'/g, "'");
      const base = Number.parseInt(matcher[2], 10) || 36;
      const count = Number.parseInt(matcher[3], 10) || 0;
      const words = matcher[4].split("|");
      if (words.length !== count) throw new Error("Unknown p.a.c.k.e.r. encoding");

      const unbase = new Unbase(base);
      // Se sustituyen los identificadores de izquierda a derecha, igual que
      // el StringBuilder del original (de ahí el desplazamiento `offset`).
      let result = source;
      let offset = 0;
      for (const match of source.matchAll(/\b\w+\b/g)) {
        const token = match[0];
        try {
          const index = unbase.unbase(token);
          const replacement = index >= 0 && index < words.length ? words[index] : null;
          if (replacement) {
            const start = (match.index ?? 0) + offset;
            result = result.slice(0, start) + replacement + result.slice(start + token.length);
            offset += replacement.length - token.length;
          }
        } catch {
          /* token no numérico: se deja igual */
        }
      }
      return result;
    } catch {
      return null;
    }
  }

  /** Atajo: extrae y desempaqueta el primer bloque `eval(function(p,a,c,k,e,d)…`. */
  static extractAndUnpack(html: string): string | null {
    const match = /(eval\(function\(p,a,c,k,e,[rd]\)[\s\S]*?)<\/script>/.exec(html);
    if (!match) return null;
    return new JsUnpacker(match[1]).unpack();
  }
}

class Unbase {
  private alphabet: string | null = null;
  private dictionary: Map<string, number> | null = null;
  private radix: number;

  private static readonly ALPHABET_62 = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
  private static readonly ALPHABET_95 = " !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~";

  constructor(radix: number) {
    this.radix = radix;
    if (radix > 36) {
      if (radix < 62) this.alphabet = Unbase.ALPHABET_62.slice(0, radix);
      else if (radix >= 63 && radix < 95) this.alphabet = Unbase.ALPHABET_95.slice(0, radix);
      else if (radix === 62) this.alphabet = Unbase.ALPHABET_62;
      else if (radix === 95) this.alphabet = Unbase.ALPHABET_95;

      if (this.alphabet) {
        this.dictionary = new Map();
        for (let i = 0; i < this.alphabet.length; i++) this.dictionary.set(this.alphabet[i], i);
      }
    }
  }

  unbase(value: string): number {
    if (!this.alphabet || !this.dictionary) {
      return Number.parseInt(value, this.radix);
    }
    const reversed = value.split("").reverse().join("");
    let result = 0;
    for (let i = 0; i < reversed.length; i++) {
      const digit = this.dictionary.get(reversed[i]);
      if (digit === undefined) throw new Error("Dígito no válido");
      result += this.radix ** i * digit;
    }
    return result;
  }
}
