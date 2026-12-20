/**
 * Zero-dependency RFC 2104 HMAC-SHA256 and origin-bound challenge-response proof
 * helpers for mDNS host relocation. Pure ES2022 so it runs identically on the
 * Bun host, QuickJS native client, and plaintext HTTP web contexts (where
 * `crypto.subtle` is unavailable).
 */

export const HOST_RELOCATE_DOMAIN = "eta-host-relocate-v1";
export const HOST_RELOCATE_NONCE_BYTES = 32;

const HOST_ID_PATTERN = /^[\w-]{1,128}$/;
const NONCE_HEX_PATTERN = /^[\da-f]{64}$/i;
const PROOF_HEX_PATTERN = /^[\da-f]{64}$/;
const SHA256_BLOCK_BYTES = 64;

const SHA256_INIT = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
  0x1f83d9ab, 0x5be0cd19,
]);

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function utf8Bytes(input: string | Uint8Array): Uint8Array {
  if (input instanceof Uint8Array) return input;
  const out: number[] = [];
  for (let i = 0; i < input.length; i += 1) {
    let code = input.charCodeAt(i);
    if (code < 0x80) {
      out.push(code);
    } else if (code < 0x800) {
      out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < input.length ? input.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i += 1;
        out.push(
          0xf0 | (code >> 18),
          0x80 | ((code >> 12) & 0x3f),
          0x80 | ((code >> 6) & 0x3f),
          0x80 | (code & 0x3f),
        );
      } else {
        out.push(0xef, 0xbf, 0xbd);
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      out.push(0xef, 0xbf, 0xbd);
    } else {
      out.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return Uint8Array.from(out);
}

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

function sha256Bytes(data: Uint8Array): Uint8Array {
  const paddedLength = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(data);
  padded[data.length] = 0x80;

  const bitLength = data.length * 8;
  const highBits = Math.floor(bitLength / 0x1_0000_0000);
  const lowBits = bitLength >>> 0;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLength - 8, highBits, false);
  view.setUint32(paddedLength - 4, lowBits, false);

  let h0 = SHA256_INIT[0]!;
  let h1 = SHA256_INIT[1]!;
  let h2 = SHA256_INIT[2]!;
  let h3 = SHA256_INIT[3]!;
  let h4 = SHA256_INIT[4]!;
  let h5 = SHA256_INIT[5]!;
  let h6 = SHA256_INIT[6]!;
  let h7 = SHA256_INIT[7]!;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = w[i - 15]!;
      const w2 = w[i - 2]!;
      const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
      const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;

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

  const digest = new Uint8Array(32);
  const digestView = new DataView(digest.buffer);
  digestView.setUint32(0, h0, false);
  digestView.setUint32(4, h1, false);
  digestView.setUint32(8, h2, false);
  digestView.setUint32(12, h3, false);
  digestView.setUint32(16, h4, false);
  digestView.setUint32(20, h5, false);
  digestView.setUint32(24, h6, false);
  digestView.setUint32(28, h7, false);
  return digest;
}

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

/** RFC 2104 HMAC-SHA256 returning 64 lowercase hex characters. */
export function hmacSha256Hex(
  key: string | Uint8Array,
  message: string | Uint8Array,
): string {
  let keyBytes = utf8Bytes(key);
  if (keyBytes.length > SHA256_BLOCK_BYTES) {
    keyBytes = sha256Bytes(keyBytes);
  }
  const ipad = new Uint8Array(SHA256_BLOCK_BYTES);
  const opad = new Uint8Array(SHA256_BLOCK_BYTES);
  ipad.fill(0x36);
  opad.fill(0x5c);
  for (let i = 0; i < keyBytes.length; i += 1) {
    ipad[i] = ipad[i]! ^ keyBytes[i]!;
    opad[i] = opad[i]! ^ keyBytes[i]!;
  }
  const inner = sha256Bytes(concatBytes(ipad, utf8Bytes(message)));
  const outer = sha256Bytes(concatBytes(opad, inner));
  return bytesToHex(outer);
}

/** Validates that a relocation challenge nonce encodes exactly 32 random bytes as hex. */
export function isValidHostRelocateNonce(nonce: unknown): nonce is string {
  return (
    typeof nonce === "string" &&
    nonce.length === HOST_RELOCATE_NONCE_BYTES * 2 &&
    NONCE_HEX_PATTERN.test(nonce)
  );
}

function isNormalizedHttpOrigin(origin: string): boolean {
  if (origin.includes("\r") || origin.includes("\n")) return false;
  try {
    const parsed = new URL(origin);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      parsed.origin === origin
    );
  } catch {
    return false;
  }
}

/**
 * Computes the domain-separated, origin-bound HMAC-SHA256 relocation proof:
 * `HMAC-SHA256(token, "eta-host-relocate-v1\n" + hostId + "\n" + origin + "\n" + nonce)`.
 */
export function createHostRelocateProof(input: {
  token: string;
  hostId: string;
  origin: string;
  nonce: string;
}): string | undefined {
  if (
    typeof input.token !== "string" ||
    input.token.length === 0 ||
    typeof input.hostId !== "string" ||
    !HOST_ID_PATTERN.test(input.hostId) ||
    !isValidHostRelocateNonce(input.nonce) ||
    !isNormalizedHttpOrigin(input.origin)
  ) {
    return undefined;
  }
  return hmacSha256Hex(
    input.token,
    `${HOST_RELOCATE_DOMAIN}\n${input.hostId}\n${input.origin}\n${input.nonce}`,
  );
}

/** Constant-time equality comparison for non-empty equal-length hex strings. */
export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/** Verifies a lowercase 64-hex-character relocation proof in constant time. */
export function verifyHostRelocateProof(input: {
  token: string;
  hostId: string;
  origin: string;
  nonce: string;
  proof: unknown;
}): boolean {
  if (
    typeof input.proof !== "string" ||
    input.proof.length !== 64 ||
    !PROOF_HEX_PATTERN.test(input.proof)
  ) {
    return false;
  }
  const expected = createHostRelocateProof(input);
  if (expected === undefined) return false;
  return timingSafeEqualHex(expected, input.proof);
}
