/**
 * Image resize test - check if resize actually changes dimensions.
 */
import { Image } from "xmas:image";
import { describe, expect, it } from "xmas:test";

const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

describe("xmas:image resize", () => {
  it("resize returns a new image that encodes at new dimensions", async () => {
    const original = new Image(PNG_BYTES);
    const resized = original.resize(4, 4);
    
    // The resized image should encode successfully (encodes from pixel buffer)
    const encoded = await resized.png().buffer();
    expect(encoded).toBeInstanceOf(Uint8Array);
    expect(encoded.length).toBeGreaterThan(0);
    
    // Decode the encoded result to check its dimensions
    const decoded = new Image(encoded);
    const meta = await decoded.metadata();
    expect(meta.width).toBe(4);
    expect(meta.height).toBe(4);
  });
});
