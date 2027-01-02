/**
 * RFC 2104 HMAC-SHA256 and origin-bound challenge-response proof helpers for
 * mDNS host relocation. Backed by `@noble/hashes` (pure JS, no WebCrypto
 * requirement) so it runs identically on the Bun host, QuickJS native client,
 * and plaintext HTTP web contexts (where `crypto.subtle` is unavailable).
 */

import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

export const HOST_RELOCATE_DOMAIN = "eta-host-relocate-v1";
export const HOST_RELOCATE_NONCE_BYTES = 32;

const HOST_ID_PATTERN = /^[\w-]{1,128}$/;
const NONCE_HEX_PATTERN = /^[\da-f]{64}$/i;
const PROOF_HEX_PATTERN = /^[\da-f]{64}$/;

function toBytes(input: string | Uint8Array): Uint8Array {
  return typeof input === "string" ? utf8ToBytes(input) : input;
}

/** RFC 2104 HMAC-SHA256 returning 64 lowercase hex characters. */
export function hmacSha256Hex(
  key: string | Uint8Array,
  message: string | Uint8Array,
): string {
  return bytesToHex(hmac(sha256, toBytes(key), toBytes(message)));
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
