/**
 * The pictures a model is given: as stored when they are small enough, scaled down when they are
 * not, and refused with a reason when they cannot be read.
 */
import type { AttachmentRecord } from "../src/conversations/attachments";
import { Buffer } from "node:buffer";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { deflateSync } from "node:zlib";
import { DEFAULT_IMAGE_LIMITS } from "@eta/harness";
import { Image } from "xmas:image";
import { Database } from "xmas:sqlite";
import { describe, expect, it } from "xmas:test";
import { AttachmentStore } from "../src/conversations/attachments";
import { tempDir } from "./support/host";

const LIMIT = DEFAULT_IMAGE_LIMITS.maxBytes;

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint32(0, data.length, false);
  out.set(Buffer.from(type, "ascii"), 4);
  out.set(data, 8);
  let crc = 0xffffffff;
  for (const byte of out.subarray(4, 8 + data.length))
    crc = CRC_TABLE[(crc ^ byte) & 255]! ^ (crc >>> 8);
  view.setUint32(8 + data.length, (crc ^ 0xffffffff) >>> 0, false);
  return out;
}

/** A square RGB png of noise: it does not compress, so its size is about three bytes a pixel. */
function noisePng(side: number): Buffer {
  const row = 1 + side * 3;
  const raw = Buffer.alloc(row * side);
  crypto.getRandomValues(raw);
  for (let y = 0; y < side; y += 1) raw[y * row] = 0;
  const header = Buffer.alloc(13);
  const headerView = new DataView(
    header.buffer,
    header.byteOffset,
    header.byteLength,
  );
  headerView.setUint32(0, side, false);
  headerView.setUint32(4, side, false);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 1 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

async function store() {
  const db = new Database(":memory:");
  db.run(`CREATE TABLE attachment (
    id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, name TEXT NOT NULL,
    content_type TEXT NOT NULL, size INTEGER NOT NULL, message_id TEXT, created_at INTEGER NOT NULL
  )`);
  const attachments = new AttachmentStore(db, await tempDir("eta-images-"));
  /** Put `bytes` where the store keeps a file, as a record of the given type. */
  const put = async (
    bytes: Buffer,
    contentType: string,
    name = "pic",
  ): Promise<AttachmentRecord> => {
    const record: AttachmentRecord = {
      id: crypto.randomUUID(),
      conversationId: crypto.randomUUID(),
      name,
      contentType,
      size: bytes.byteLength,
      messageId: null,
    };
    const path = attachments.pathOf(record);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
    return record;
  };
  return { attachments, put };
}

const sizeOf = (dataBase64: string) => Buffer.from(dataBase64, "base64");

describe("an image over the limit", () => {
  it("is handed over as it is when it fits", async () => {
    const { attachments, put } = await store();
    const small = noisePng(64);
    const record = await put(small, "image/png");
    const image = await attachments.image(record);
    expect(image.mime).toBe("image/png");
    expect(sizeOf(image.dataBase64).equals(small)).toBe(true);
    const listed = await attachments.images([record]);
    expect(listed.images).toEqual([image]);
    expect(listed.omitted.size).toBe(0);
  });

  it("is scaled down to fit, and the stored file is left alone", async () => {
    const { attachments, put } = await store();
    const big = noisePng(1450);
    expect(big.byteLength).toBeGreaterThan(LIMIT);
    const record = await put(big, "image/png", "big.png");
    const image = await attachments.image(record);
    const bytes = sizeOf(image.dataBase64);
    expect(image.mime).toBe("image/png");
    expect(bytes.byteLength).toBeLessThanOrEqual(LIMIT);
    const shown = await new Image(bytes).metadata();
    expect(shown.width).toBeLessThan(1450);
    expect(bytes.subarray(0, 8)).toEqual(
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    );
    expect((await readFile(attachments.pathOf(record))).equals(big)).toBe(true);
  });

  it("stays a jpeg when it was one", async () => {
    const { attachments, put } = await store();
    const jpeg = Buffer.from(
      await new Image(noisePng(2200)).jpeg({ quality: 100 }).buffer(),
    );
    expect(jpeg.byteLength).toBeGreaterThan(LIMIT);
    const record = await put(jpeg, "image/jpeg", "photo.jpg");
    const image = await attachments.image(record);
    expect(image.mime).toBe("image/jpeg");
    expect(sizeOf(image.dataBase64).byteLength).toBeLessThanOrEqual(LIMIT);
  });

  it("scales each image in a multi-image turn against the per-image model limit", async () => {
    const { attachments, put } = await store();
    const first = await put(noisePng(1250), "image/png", "one.png");
    const second = await put(noisePng(1450), "image/png", "two.png");
    const listed = await attachments.images([first, second]);
    expect(listed.images).toHaveLength(2);
    expect(listed.omitted.size).toBe(0);
    for (const image of listed.images) {
      expect(sizeOf(image.dataBase64).byteLength).toBeLessThanOrEqual(LIMIT);
    }
  });

  it("scales down an image whose dimensions exceed maxSide", async () => {
    const { attachments, put } = await store();
    const wide = Buffer.from(
      await new Image(noisePng(16)).resize(9000, 16).png().buffer(),
    );
    const record = await put(wide, "image/png", "wide.png");
    const image = await attachments.image(record);
    const shown = await new Image(sizeOf(image.dataBase64)).metadata();
    expect(Math.max(shown.width, shown.height)).toBeLessThanOrEqual(
      DEFAULT_IMAGE_LIMITS.maxSide,
    );
  });

  it("records a reason in omitted instead of silently dropping un-fittable, unsupported, or extra images", async () => {
    const { attachments, put } = await store();
    const junk = Buffer.alloc(LIMIT + 1024);
    crypto.getRandomValues(junk);
    const broken = await put(junk, "image/png", "broken.png");
    await expect(attachments.image(broken)).rejects.toThrow(
      /broken\.png is 5\.\d MB, over the 5\.0 MB an image may be, and it could not be decoded/,
    );
    const brokenList = await attachments.images([broken]);
    expect(brokenList.images).toEqual([]);
    expect(brokenList.omitted.get(broken.id)).toMatch(/could not be decoded/);

    const bmp = await put(Buffer.from("BM"), "image/bmp", "bad.bmp");
    const bmpList = await attachments.images([bmp]);
    expect(bmpList.images).toEqual([]);
    expect(bmpList.omitted.get(bmp.id)).toMatch(/not a format the model takes/);

    const five = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        put(noisePng(16), "image/png", `p${i}.png`),
      ),
    );
    const capped = await attachments.images(five);
    expect(capped.images).toHaveLength(4);
    expect(capped.omitted.get(five[4]!.id)).toMatch(/read_image/);
  });

  it("keeps the formats a model takes", async () => {
    const { attachments, put } = await store();
    const record = await put(Buffer.from("BM"), "image/bmp");
    await expect(attachments.image(record)).rejects.toThrow(
      /not an image a model takes/,
    );
  });
});
