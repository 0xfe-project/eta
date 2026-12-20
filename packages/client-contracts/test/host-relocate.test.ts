import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createHostRelocateProof,
  hmacSha256Hex,
  HOST_RELOCATE_DOMAIN,
  isValidHostRelocateNonce,
  timingSafeEqualHex,
  verifyHostRelocateProof,
} from "../src/host-relocate";

const NONCE =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

function nodeHmac(key: string | Uint8Array, message: string | Uint8Array) {
  return createHmac("sha256", key).update(message).digest("hex");
}

describe("host-relocate pure-TS HMAC-SHA256 helper", () => {
  it("matches RFC 4231 HMAC-SHA256 test vectors", () => {
    // Test Case 1
    expect(hmacSha256Hex(new Uint8Array(20).fill(0x0b), "Hi There")).toBe(
      "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7",
    );

    // Test Case 2 (key = "Jefe")
    expect(hmacSha256Hex("Jefe", "what do ya want for nothing?")).toBe(
      "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
    );

    // Test Case 3 (binary 0xaa key and 50-byte 0xdd data)
    expect(
      hmacSha256Hex(
        new Uint8Array(20).fill(0xaa),
        new Uint8Array(50).fill(0xdd),
      ),
    ).toBe("773ea91e36800e46854db8ebd09181a72959098b3ef8c122d9635514ced565fe");

    // Test Case 6 (131-byte key > 64-byte block size)
    expect(
      hmacSha256Hex(
        new Uint8Array(131).fill(0xaa),
        "Test Using Larger Than Block-Size Key - Hash Key First",
      ),
    ).toBe("60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54");

    // Test Case 7 (131-byte key + multi-block message)
    expect(
      hmacSha256Hex(
        new Uint8Array(131).fill(0xaa),
        "This is a test using a larger than block-size key and a larger than block-size data. The key needs to be hashed before being used by the HMAC algorithm.",
      ),
    ).toBe("9b09ffa71b942fcb27635fbcd5b0e944bfdc63644f0713938a7f51535c3a35e2");
  });

  it("matches node:crypto for 64-byte keys, multi-block messages, and UTF-8 / lone surrogates", () => {
    const exactBlockKey = "k".repeat(64);
    const longKey = "K".repeat(90);
    const utf8Message = "héllo 🌍 日本語 — \uD83D\uDE00";
    const multiBlock = "abc123".repeat(40);
    const loneSurrogate = "a\uD800b\uDC00c";

    for (const [key, message] of [
      [exactBlockKey, multiBlock],
      [longKey, utf8Message],
      ["tok", utf8Message],
      ["tok", loneSurrogate],
      ["tok", ""],
    ] as const) {
      expect(hmacSha256Hex(key, message)).toBe(nodeHmac(key, message));
    }
  });

  it("builds the exact domain-separated origin-bound proof and verifies in constant time", () => {
    const token = "s3cr3t-token-with-192-bit-entropy";
    const hostId = "studio-host-1";
    const origin = "http://192.168.1.7:8787";
    const expected = nodeHmac(
      token,
      `${HOST_RELOCATE_DOMAIN}\n${hostId}\n${origin}\n${NONCE}`,
    );

    const proof = createHostRelocateProof({
      token,
      hostId,
      origin,
      nonce: NONCE,
    });
    expect(proof).toBe(expected);
    expect(
      verifyHostRelocateProof({ token, hostId, origin, nonce: NONCE, proof }),
    ).toBe(true);

    // Reject mismatches across every bound field.
    expect(
      verifyHostRelocateProof({
        token: "other-token",
        hostId,
        origin,
        nonce: NONCE,
        proof,
      }),
    ).toBe(false);
    expect(
      verifyHostRelocateProof({
        token,
        hostId: "other-host",
        origin,
        nonce: NONCE,
        proof,
      }),
    ).toBe(false);
    expect(
      verifyHostRelocateProof({
        token,
        hostId,
        origin: "http://192.168.1.99:8787",
        nonce: NONCE,
        proof,
      }),
    ).toBe(false);
    expect(
      verifyHostRelocateProof({
        token,
        hostId,
        origin,
        nonce: "f".repeat(64),
        proof,
      }),
    ).toBe(false);

    // Reject uppercase, malformed, or truncated proofs.
    expect(
      verifyHostRelocateProof({
        token,
        hostId,
        origin,
        nonce: NONCE,
        proof: proof!.toUpperCase(),
      }),
    ).toBe(false);
    expect(
      verifyHostRelocateProof({
        token,
        hostId,
        origin,
        nonce: NONCE,
        proof: proof!.slice(0, 63),
      }),
    ).toBe(false);
    expect(
      verifyHostRelocateProof({
        token,
        hostId,
        origin,
        nonce: NONCE,
        proof: undefined,
      }),
    ).toBe(false);
  });

  it("validates nonces, origins, hostIds, and hex equality strictly", () => {
    expect(isValidHostRelocateNonce(NONCE)).toBe(true);
    expect(isValidHostRelocateNonce(NONCE.toUpperCase())).toBe(true);
    expect(isValidHostRelocateNonce(NONCE.slice(0, 63))).toBe(false);
    expect(isValidHostRelocateNonce(`${NONCE}00`)).toBe(false);
    expect(isValidHostRelocateNonce(`${"g".repeat(64)}`)).toBe(false);
    expect(isValidHostRelocateNonce(123)).toBe(false);

    expect(
      createHostRelocateProof({
        token: "",
        hostId: "h1",
        origin: "http://192.168.1.7:8787",
        nonce: NONCE,
      }),
    ).toBeUndefined();
    expect(
      createHostRelocateProof({
        token: "tok",
        hostId: "bad/id",
        origin: "http://192.168.1.7:8787",
        nonce: NONCE,
      }),
    ).toBeUndefined();
    expect(
      createHostRelocateProof({
        token: "tok",
        hostId: "h1",
        origin: "http://192.168.1.7:8787/",
        nonce: NONCE,
      }),
    ).toBeUndefined();
    expect(
      createHostRelocateProof({
        token: "tok",
        hostId: "h1",
        origin: "ws://192.168.1.7:8787",
        nonce: NONCE,
      }),
    ).toBeUndefined();
    expect(
      createHostRelocateProof({
        token: "tok",
        hostId: "h1",
        origin: "http://192.168.1.7:8787\n",
        nonce: NONCE,
      }),
    ).toBeUndefined();

    expect(timingSafeEqualHex("abcd", "abcd")).toBe(true);
    expect(timingSafeEqualHex("abcd", "abce")).toBe(false);
    expect(timingSafeEqualHex("abcd", "abc")).toBe(false);
    expect(timingSafeEqualHex("", "")).toBe(false);
  });
});
