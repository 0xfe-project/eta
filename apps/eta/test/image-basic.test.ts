/**
 * Minimal image test for xmas runtime - tests that xmas:image alias works and Image operations function.
 */
import { Image } from "xmas:image";
import { describe, expect, it } from "xmas:test";

// A 1x1 PNG, the same literal xmas's own runtime/tests/image.rs uses.
const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

describe("xmas:image basic", () => {
  it("decodes PNG metadata", async () => {
    const img = new Image(PNG_BYTES);
    const meta = await img.metadata();
    expect(meta.width).toBe(1);
    expect(meta.height).toBe(1);
  });

  it("handles resize", async () => {
    const img = new Image(PNG_BYTES);
    const resized = img.resize(2, 2);
    const meta = await resized.metadata();
    expect(meta.width).toBe(2);
    expect(meta.height).toBe(2);
  });

  it("encodes to PNG", async () => {
    const img = new Image(PNG_BYTES);
    const encoded = await img.png().buffer();
    expect(encoded).toBeInstanceOf(Uint8Array);
    expect(encoded.length).toBeGreaterThan(0);
    // PNG starts with magic bytes
    expect(encoded[0]).toBe(0x89);
    expect(encoded[1]).toBe(0x50); // 'P'
    expect(encoded[2]).toBe(0x4e); // 'N'
    expect(encoded[3]).toBe(0x47); // 'G'
  });
});
