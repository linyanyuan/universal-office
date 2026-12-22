/**
 * Private vault password hashing and content encryption utilities.
 *
 * Uses Web Crypto PBKDF2 (100,000 iterations, SHA-256) + AES-256-GCM when
 * `crypto.subtle` is available, with an authenticated pure-JS SHA256-CTR
 * fallback (FIPS 180-4 SHA-256 + HMAC-SHA256) for restricted/insecure contexts.
 */

export interface EncryptedPayload {
  v: 1;
  alg: "AES-GCM" | "SHA256-CTR";
  iv: string; // hex
  ciphertext: string; // base64
}

const PBKDF2_ITERATIONS = 100_000;
const FALLBACK_KDF_ROUNDS = 2_048;
const IV_LENGTH_BYTES = 12;
const MAC_LENGTH_BYTES = 32;

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const BASE64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_LOOKUP = new Int16Array(128).fill(-1);
for (let i = 0; i < BASE64_CHARS.length; i++) {
  BASE64_LOOKUP[BASE64_CHARS.charCodeAt(i)] = i;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const clean = hex.trim();
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error("Invalid hex string");
  }
  const out = new Uint8Array(new ArrayBuffer(clean.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const hasB1 = i + 1 < len;
    const hasB2 = i + 2 < len;
    const b1 = hasB1 ? bytes[i + 1] : 0;
    const b2 = hasB2 ? bytes[i + 2] : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;

    out += BASE64_CHARS[(triple >>> 18) & 0x3f];
    out += BASE64_CHARS[(triple >>> 12) & 0x3f];
    out += hasB1 ? BASE64_CHARS[(triple >>> 6) & 0x3f] : "=";
    out += hasB2 ? BASE64_CHARS[triple & 0x3f] : "=";
  }
  return out;
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const clean = base64.replace(/\s+/g, "");
  if (clean.length === 0) {
    return new Uint8Array(new ArrayBuffer(0));
  }
  if (clean.length % 4 !== 0) {
    throw new Error("Invalid base64 string");
  }

  let padding = 0;
  if (clean.endsWith("==")) padding = 2;
  else if (clean.endsWith("=")) padding = 1;

  const outLen = (clean.length / 4) * 3 - padding;
  const out = new Uint8Array(new ArrayBuffer(outLen));
  let outIdx = 0;

  for (let i = 0; i < clean.length; i += 4) {
    const c0 = clean.charCodeAt(i);
    const c1 = clean.charCodeAt(i + 1);
    const c2 = clean.charCodeAt(i + 2);
    const c3 = clean.charCodeAt(i + 3);

    const v0 = c0 < 128 ? BASE64_LOOKUP[c0] : -1;
    const v1 = c1 < 128 ? BASE64_LOOKUP[c1] : -1;
    const v2 = c2 === 61 ? 0 : c2 < 128 ? BASE64_LOOKUP[c2] : -1;
    const v3 = c3 === 61 ? 0 : c3 < 128 ? BASE64_LOOKUP[c3] : -1;

    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) {
      throw new Error("Invalid base64 character");
    }

    const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    if (outIdx < outLen) out[outIdx++] = (triple >>> 16) & 0xff;
    if (outIdx < outLen) out[outIdx++] = (triple >>> 8) & 0xff;
    if (outIdx < outLen) out[outIdx++] = triple & 0xff;
  }

  return out;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0;
  for (const chunk of chunks) {
    total += chunk.length;
  }
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(length));
  const cryptoObj = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    cryptoObj.getRandomValues(bytes);
    return bytes;
  }

  const now = Date.now();
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Math.floor(Math.random() * 256) ^ ((now >>> ((i % 4) * 8)) & 0xff);
  }
  return bytes;
}

function utf8ToBytes(input: string): Uint8Array<ArrayBuffer> {
  if (typeof TextEncoder !== "undefined") {
    const encoded = new TextEncoder().encode(input);
    const out = new Uint8Array(new ArrayBuffer(encoded.length));
    out.set(encoded);
    return out;
  }

  const bytes: number[] = [];
  for (let i = 0; i < input.length; i++) {
    let codePoint = input.charCodeAt(i);
    if (codePoint >= 0xd800 && codePoint <= 0xdbff && i + 1 < input.length) {
      const next = input.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        codePoint = ((codePoint - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i++;
      }
    }
    if (codePoint < 0x80) {
      bytes.push(codePoint);
    } else if (codePoint < 0x800) {
      bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f));
    } else if (codePoint < 0x10000) {
      bytes.push(
        0xe0 | (codePoint >> 12),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f)
      );
    } else {
      bytes.push(
        0xf0 | (codePoint >> 18),
        0x80 | ((codePoint >> 12) & 0x3f),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f)
      );
    }
  }
  const out = new Uint8Array(new ArrayBuffer(bytes.length));
  out.set(bytes);
  return out;
}

function bytesToUtf8(bytes: Uint8Array): string {
  if (typeof TextDecoder !== "undefined") {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  }

  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i++];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if ((b0 & 0xe0) === 0xc0 && i < bytes.length) {
      const b1 = bytes[i++];
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0 && i + 1 < bytes.length) {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      out += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
    } else if ((b0 & 0xf8) === 0xf0 && i + 2 < bytes.length) {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      const cp =
        (((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f)) -
        0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    } else {
      throw new Error("Invalid UTF-8 byte sequence");
    }
  }
  return out;
}

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

function sha256Bytes(data: Uint8Array): Uint8Array<ArrayBuffer> {
  const len = data.length;
  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[len] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(len / 0x20000000);
  const lowBits = (len << 3) >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(new ArrayBuffer(32));
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

function sha256Fallback(data: Uint8Array): string {
  return bytesToHex(sha256Bytes(data));
}

function hmacSha256Bytes(key: Uint8Array, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const blockSize = 64;
  const k = key.length > blockSize ? sha256Bytes(key) : key;
  const keyBlock = new Uint8Array(blockSize);
  keyBlock.set(k);

  const oKeyPad = new Uint8Array(blockSize);
  const iKeyPad = new Uint8Array(blockSize);
  for (let i = 0; i < blockSize; i++) {
    oKeyPad[i] = keyBlock[i] ^ 0x5c;
    iKeyPad[i] = keyBlock[i] ^ 0x36;
  }

  const inner = sha256Bytes(concatBytes(iKeyPad, data));
  return sha256Bytes(concatBytes(oKeyPad, inner));
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function deriveFallbackKeys(
  password: string,
  salt: string
): { encKey: Uint8Array<ArrayBuffer>; macKey: Uint8Array<ArrayBuffer> } {
  const pwBytes = utf8ToBytes(password);
  const saltBytes = utf8ToBytes(salt);
  let state = sha256Bytes(concatBytes(saltBytes, utf8ToBytes(":"), pwBytes));
  for (let i = 1; i < FALLBACK_KDF_ROUNDS; i++) {
    state = sha256Bytes(concatBytes(state, saltBytes, pwBytes));
  }
  const encKey = hmacSha256Bytes(state, utf8ToBytes("uoffice:vault:enc:v1"));
  const macKey = hmacSha256Bytes(state, utf8ToBytes("uoffice:vault:mac:v1"));
  return { encKey, macKey };
}

function sha256CtrXor(
  data: Uint8Array,
  encKey: Uint8Array,
  iv: Uint8Array
): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(data.length));
  const counterBuf = new Uint8Array(4);
  const counterView = new DataView(counterBuf.buffer);
  let counter = 0;

  for (let offset = 0; offset < data.length; offset += 32) {
    counterView.setUint32(0, counter++, false);
    const keystream = sha256Bytes(concatBytes(encKey, iv, counterBuf));
    const chunkLen = Math.min(32, data.length - offset);
    for (let i = 0; i < chunkLen; i++) {
      out[offset + i] = data[offset + i] ^ keystream[i];
    }
  }
  return out;
}

function encryptWithFallback(plaintext: string, password: string, salt: string): EncryptedPayload {
  const { encKey, macKey } = deriveFallbackKeys(password, salt);
  const iv = randomBytes(IV_LENGTH_BYTES);
  const plainBytes = utf8ToBytes(plaintext);
  const rawCipher = sha256CtrXor(plainBytes, encKey, iv);
  const tag = hmacSha256Bytes(macKey, concatBytes(iv, rawCipher));
  const combined = concatBytes(rawCipher, tag);
  return {
    v: 1,
    alg: "SHA256-CTR",
    iv: bytesToHex(iv),
    ciphertext: bytesToBase64(combined),
  };
}

function decryptWithFallback(
  payload: EncryptedPayload,
  password: string,
  salt: string
): string {
  const { encKey, macKey } = deriveFallbackKeys(password, salt);
  const iv = hexToBytes(payload.iv);
  const combined = base64ToBytes(payload.ciphertext);
  if (combined.length < MAC_LENGTH_BYTES) {
    throw new Error("Invalid encrypted payload");
  }
  const rawCipher = combined.subarray(0, combined.length - MAC_LENGTH_BYTES);
  const tag = combined.subarray(combined.length - MAC_LENGTH_BYTES);
  const expectedTag = hmacSha256Bytes(macKey, concatBytes(iv, rawCipher));
  if (!timingSafeEqualBytes(tag, expectedTag)) {
    throw new Error("Decryption failed: invalid password or corrupted ciphertext");
  }
  const plainBytes = sha256CtrXor(rawCipher, encKey, iv);
  return bytesToUtf8(plainBytes);
}

function getSubtleCrypto(): SubtleCrypto | null {
  const subtle =
    typeof globalThis !== "undefined" ? globalThis.crypto?.subtle : undefined;
  if (
    subtle &&
    typeof subtle.importKey === "function" &&
    typeof subtle.deriveKey === "function" &&
    typeof subtle.encrypt === "function" &&
    typeof subtle.decrypt === "function"
  ) {
    return subtle;
  }
  return null;
}

async function deriveAesGcmKey(
  subtle: SubtleCrypto,
  password: string,
  salt: string,
  usages: KeyUsage[]
): Promise<CryptoKey> {
  const keyMaterial = await subtle.importKey(
    "raw",
    utf8ToBytes(password),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: utf8ToBytes(salt),
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    usages
  );
}

export function isEncryptedPayload(value: unknown): value is EncryptedPayload {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<EncryptedPayload>;
  return (
    candidate.v === 1 &&
    (candidate.alg === "AES-GCM" || candidate.alg === "SHA256-CTR") &&
    typeof candidate.iv === "string" &&
    candidate.iv.length > 0 &&
    typeof candidate.ciphertext === "string"
  );
}

export function generateSalt(): string {
  return bytesToHex(randomBytes(16));
}

const PBKDF2_HASH_PREFIX = "pbkdf2-v1:";
const FALLBACK_HASH_PREFIX = "pbkdf2-fb-v1:";
const FALLBACK_PASSWORD_HASH_ROUNDS = 16_384;

function hashPasswordFallback(password: string, salt: string): string {
  const pwBytes = utf8ToBytes(password);
  const saltBytes = utf8ToBytes(salt);
  let state = hmacSha256Bytes(pwBytes, concatBytes(saltBytes, utf8ToBytes(":uoffice:auth:v1")));
  for (let i = 1; i < FALLBACK_PASSWORD_HASH_ROUNDS; i++) {
    state = hmacSha256Bytes(pwBytes, concatBytes(state, saltBytes));
  }
  return `${FALLBACK_HASH_PREFIX}${bytesToHex(state)}`;
}

async function hashPasswordLegacySha256(password: string, salt: string): Promise<string> {
  const bytes = utf8ToBytes(`${salt}:${password}`);
  const subtle =
    typeof globalThis !== "undefined" ? globalThis.crypto?.subtle : undefined;
  if (subtle && typeof subtle.digest === "function") {
    try {
      const digest = await subtle.digest("SHA-256", bytes);
      return bytesToHex(new Uint8Array(digest));
    } catch {
      // Fall back to pure-JS SHA-256
    }
  }
  return sha256Fallback(bytes);
}

export function isLegacyPasswordHash(hash: string): boolean {
  return (
    Boolean(hash) &&
    !hash.startsWith(PBKDF2_HASH_PREFIX) &&
    !hash.startsWith(FALLBACK_HASH_PREFIX)
  );
}

export async function hashPassword(password: string, salt: string): Promise<string> {
  const subtle = getSubtleCrypto();
  if (subtle && typeof subtle.deriveBits === "function") {
    try {
      const keyMaterial = await subtle.importKey(
        "raw",
        utf8ToBytes(password),
        "PBKDF2",
        false,
        ["deriveBits"]
      );
      const bits = await subtle.deriveBits(
        {
          name: "PBKDF2",
          salt: utf8ToBytes(`${salt}:uoffice:auth:v1`),
          iterations: PBKDF2_ITERATIONS,
          hash: "SHA-256",
        },
        keyMaterial,
        256
      );
      return `${PBKDF2_HASH_PREFIX}${bytesToHex(new Uint8Array(bits))}`;
    } catch {
      // Fall through to hardened pure-JS HMAC-SHA256 KDF
    }
  }
  return hashPasswordFallback(password, salt);
}

export async function verifyPassword(
  password: string,
  salt: string,
  expectedHash: string
): Promise<boolean> {
  if (!expectedHash) return false;
  if (expectedHash.startsWith(PBKDF2_HASH_PREFIX)) {
    const computed = await hashPassword(password, salt);
    if (computed.startsWith(PBKDF2_HASH_PREFIX)) {
      return timingSafeEqual(computed.toLowerCase(), expectedHash.toLowerCase());
    }
    return false;
  }
  if (expectedHash.startsWith(FALLBACK_HASH_PREFIX)) {
    const computed = hashPasswordFallback(password, salt);
    return timingSafeEqual(computed.toLowerCase(), expectedHash.toLowerCase());
  }
  // Backward compatibility for legacy single-round SHA-256 vault password hashes
  const legacyComputed = await hashPasswordLegacySha256(password, salt);
  return timingSafeEqual(legacyComputed.toLowerCase(), expectedHash.toLowerCase());
}

export async function encryptText(
  plaintext: string,
  password: string,
  salt: string
): Promise<EncryptedPayload> {
  const subtle = getSubtleCrypto();
  if (subtle) {
    try {
      const key = await deriveAesGcmKey(subtle, password, salt, ["encrypt"]);
      const iv = randomBytes(IV_LENGTH_BYTES);
      const encrypted = await subtle.encrypt(
        { name: "AES-GCM", iv },
        key,
        utf8ToBytes(plaintext)
      );
      return {
        v: 1,
        alg: "AES-GCM",
        iv: bytesToHex(iv),
        ciphertext: bytesToBase64(new Uint8Array(encrypted)),
      };
    } catch {
      // Fall back to deterministic pure-JS SHA256-CTR if Web Crypto fails
    }
  }

  return encryptWithFallback(plaintext, password, salt);
}

export async function decryptText(
  payload: EncryptedPayload,
  password: string,
  salt: string
): Promise<string> {
  if (!isEncryptedPayload(payload)) {
    throw new Error("Unsupported encrypted payload format");
  }

  if (payload.alg === "SHA256-CTR") {
    return decryptWithFallback(payload, password, salt);
  }

  const subtle = getSubtleCrypto();
  if (!subtle) {
    throw new Error("Web Crypto API is unavailable to decrypt AES-GCM payload");
  }

  const key = await deriveAesGcmKey(subtle, password, salt, ["decrypt"]);
  const iv = hexToBytes(payload.iv);
  const cipherBytes = base64ToBytes(payload.ciphertext);
  const plainBuffer = await subtle.decrypt({ name: "AES-GCM", iv }, key, cipherBytes);
  return bytesToUtf8(new Uint8Array(plainBuffer));
}
