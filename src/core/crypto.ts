/**
 * Autor: Antonio Mirabal · Creado: 2026-11-25
 * Dflix · Utilidades de descifrado y ofuscación
 * ---------------------------------------------
 * Traducción de las ayudas que usan providers/extractores:
 *
 *   - AesHelper  → `cryptoAesHandler`, `generateKeyAndIv` (MD5, AES-CBC).
 *   - CryptoAES  → `decryptCryptoAes` (AES-CBC con clave/IV en base64).
 *   - DecryptHelper → `findEncodedRegex`, `decryptF7` (sitios con JSON
 *     ofuscado en <script type="application/json">).
 *   - AADecoder  → decodificador del ofuscado AAEncode.
 */
import { createCipheriv, createDecipheriv, createHash } from "node:crypto";

const ALNUM = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

/* ------------------------------- AES ------------------------------- */

export interface AesPacked {
  ct: string;
  iv: string;
  s: string;
}

/** Deriva clave + IV con el KDF de AesHelper (MD5 iterado). */
export function generateKeyAndIv(
  password: Uint8Array,
  salt: Uint8Array,
  hashAlgorithm = "md5",
  keyLength = 32,
  ivLength = 16,
  saltLength = 8,
  iterations = 1,
): { key: Buffer; iv: Buffer } {
  const digestLength = createHash(hashAlgorithm).digest().length;
  const total = ivLength + keyLength;
  const buffer = Buffer.alloc(Math.ceil(total / digestLength) * digestLength);
  for (let offset = 0; offset < total; offset += digestLength) {
    let digest: Buffer;
    if (offset > 0) {
      digest = createHash(hashAlgorithm)
        .update(buffer.subarray(offset - digestLength, offset))
        .update(password)
        .update(salt.subarray(0, saltLength))
        .digest();
    } else {
      digest = createHash(hashAlgorithm)
        .update(password)
        .update(salt.subarray(0, saltLength))
        .digest();
    }
    digest.copy(buffer, offset);
    for (let i = 1; i < iterations; i++) {
      const next = createHash(hashAlgorithm).update(buffer.subarray(offset, offset + digestLength)).digest();
      next.copy(buffer, offset);
    }
  }
  return { key: buffer.subarray(0, keyLength), iv: buffer.subarray(keyLength, total) };
}

export function hexToBytes(hex: string): Buffer {
  if (hex.length % 2 !== 0) throw new Error("La cadena hexadecimal debe tener longitud par");
  return Buffer.from(hex, "hex");
}

/**
 * Equivalente a `AesHelper.cryptoAESHandler`.
 * @param data JSON con `{ ct, iv, s }` (texto cifrado, IV y salt en hex).
 * @param pass Contraseña en bytes.
 */
export function cryptoAesHandler(
  data: string,
  pass: Uint8Array,
  encrypt = false,
  padding: "aes-256-cbc" | "aes-128-cbc" = "aes-256-cbc",
): string | null {
  try {
    const packed = JSON.parse(data) as AesPacked;
    const salt = hexToBytes(packed.s);
    const { key, iv } = generateKeyAndIv(
      Buffer.from(pass),
      salt,
      "md5",
      padding === "aes-256-cbc" ? 32 : 16,
      packed.iv.length / 2,
      packed.s.length / 2,
    );
    if (encrypt) {
      const cipher = createCipheriv(padding, key, iv);
      return Buffer.concat([cipher.update(Buffer.from(packed.ct, "utf8")), cipher.final()]).toString("base64");
    }
    const decipher = createDecipheriv(padding, key, iv);
    return Buffer.concat([decipher.update(Buffer.from(packed.ct, "base64")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/**
 * Equivalente a `CryptoAES.decrypt(encryptedData, key)` del APK.
 * La clave se interpreta como base64 y el payload como base64 de AES-CBC
 * con IV = primeros 16 bytes y el resto como texto cifrado.
 */
export function decryptCryptoAes(encryptedData: string, key: string): string | null {
  try {
    const rawKey = Buffer.from(key, "base64");
    const raw = Buffer.from(encryptedData, "base64");
    const keyBytes = rawKey.length === 16 || rawKey.length === 24 || rawKey.length === 32
      ? rawKey
      : createHash("md5").update(key).digest();
    const iv = raw.subarray(0, 16);
    const ciphertext = raw.subarray(16);
    const algorithm = keyBytes.length === 16 ? "aes-128-cbc" : keyBytes.length === 24 ? "aes-192-cbc" : "aes-256-cbc";
    const decipher = createDecipheriv(algorithm, keyBytes, iv);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/* --------------------------- DecryptHelper -------------------------- */

const ENCODED_REGEX = /<script\s+type="application\/json">([\s\S]*?)<\/script>/i;

export function findEncodedRegex(source: string): string | null {
  const match = ENCODED_REGEX.exec(source);
  return match ? match[1] : null;
}

export function rot13(input: string): string {
  return input.replace(/[a-zA-Z]/g, (char) => {
    const base = char <= "Z" ? 65 : 97;
    return String.fromCharCode(((char.charCodeAt(0) - base + 13) % 26) + base);
  });
}

/** Traducción de `DecryptHelper.decryptF7`. */
export function decryptF7(encoded: string): Record<string, any> {
  try {
    const patterns = ["@$", "^^", "~@", "%?", "*~", "!!", "#&"];
    let value = rot13(encoded);
    for (const pattern of patterns) value = value.split(pattern).join("_");
    value = value.replace(/_/g, "");
    const first = Buffer.from(value, "base64").toString("utf8");
    const shifted = [...first].map((char) => String.fromCharCode(char.charCodeAt(0) - 3)).join("");
    const second = Buffer.from(shifted, "base64").toString("utf8");
    return JSON.parse(second);
  } catch {
    return {};
  }
}

/* ------------------------------ AADecoder --------------------------- */

/**
 * Decodificador AAEncode. La versión Java evalúa expresiones con Rhino;
 * aquí se usa una pequeña calculadora segura para las mismas expresiones
 * (`!+[]+!![]`, `(1+2)`, `1+[]`, etc.).
 */
export function aaDecode(text: string, alt = false): string {
  const clean = text.replace(/\s+/g, "").replace(/\/\*.*?\*\//g, "");
  let chunks: string[];
  let zero: string;
  let c: string;
  try {
    if (alt) {
      chunks = clean.split(/\+\(ﾟɆﾟ\)\[ﾟoﾟ]/)[1].split(/\+\(ﾟɆﾟ\)\[ﾟεﾟ\]\+/);
      zero = "ღ";
      c = "(ﾟɆﾟ)[ﾟΘﾟ]";
    } else {
      chunks = clean.split(/\+\(ﾟДﾟ\)\[ﾟoﾟ]/)[1].split(/\+\(ﾟДﾟ\)\[ﾟεﾟ\]\+/);
      c = "(ﾟДﾟ)['0']";
      zero = "c";
    }
  } catch {
    return "";
  }

  const values: string[] = [];
  for (let i = 1; i < chunks.length; i++) {
    let expr = chunks[i]
      .replace(/\(oﾟｰﾟo\)/g, "u")
      .replace(new RegExp(escapeRegExp(zero), "g"), "0")
      .replace(new RegExp(escapeRegExp(c), "g"), "c")
      .replace(/ﾟΘﾟ/g, "1")
      .replace(/!\+\[\]/g, "1")
      .replace(/-~/g, "1+")
      .replace(/o/g, "3")
      .replace(/_/g, "3")
      .replace(/ﾟｰﾟ/g, "4")
      .replace(/\(\+/g, "(")
      .replace(/\((\d)\)/g, "$1");

    let output = "";
    let partial = "";
    for (const char of expr) {
      partial += char;
      try {
        output += String(safeEval(partial));
        partial = "";
      } catch {
        /* todavía no es una expresión válida */
      }
    }
    if (output.length) values.push(output);
  }

  try {
    return values
      .join("|")
      .replace(/\+/g, "")
      .split("|")
      .map((octal) => String.fromCharCode(Number.parseInt(octal, 8)))
      .join("");
  } catch {
    return "";
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Calculadora de expresiones numéricas de AAEncode (sin eval de JS completo). */
function safeEval(expression: string): number {
  const normalized = expression
    .replace(/\[\]/g, "0")
    .replace(/\+/g, "+")
    .replace(/!0/g, "1")
    .replace(/!!/g, "")
    .replace(/[^\d+\-*/()% ]/g, "");
  if (!normalized.trim()) throw new Error("vacío");
  if (!/^[\d+\-*/()% ]+$/.test(normalized)) throw new Error("expresión no numérica");
  // eslint-disable-next-line no-new-func
  const value = Function(`"use strict"; return (${normalized});`)();
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("no numérico");
  return value;
}
