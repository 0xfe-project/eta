import { Buffer } from "node:buffer";

/**
 * An .ico cut down to the pictures that fit in `limit` bytes, as an .ico. Bun.Image cannot decode
 * an ico, so nothing is re-encoded: the pictures are taken as they are, largest first, while they
 * fit, and the directory is written again around them. Null when the bytes are not a well-formed
 * ico, or when not even one picture fits.
 */
export function fitIco(bytes: Uint8Array, limit: number): Buffer | null {
  const source = Buffer.from(bytes);
  const view = new DataView(
    source.buffer,
    source.byteOffset,
    source.byteLength,
  );
  if (source.length < 6 || view.getUint16(0, true) !== 0) return null;
  if (view.getUint16(2, true) !== 1) return null;
  const count = view.getUint16(4, true);
  if (count === 0 || 6 + 16 * count > source.length) return null;
  const pictures: { entry: Buffer; payload: Buffer; side: number }[] = [];
  for (let index = 0; index < count; index++) {
    const at = 6 + 16 * index;
    const size = view.getUint32(at + 8, true);
    const offset = view.getUint32(at + 12, true);
    if (size === 0 || offset + size > source.length) return null;
    pictures.push({
      entry: source.subarray(at, at + 16),
      payload: source.subarray(offset, offset + size),
      side: source[at] || 256,
    });
  }
  let room = limit - 6;
  const kept = new Set<(typeof pictures)[number]>();
  const largestFirst = [...pictures].sort(
    (a, b) => b.side - a.side || a.payload.length - b.payload.length,
  );
  for (const picture of largestFirst) {
    const cost = 16 + picture.payload.length;
    if (cost > room) continue;
    kept.add(picture);
    room -= cost;
  }
  if (kept.size === 0) return null;
  const inOrder = pictures.filter((picture) => kept.has(picture));
  const head = Buffer.alloc(6 + 16 * inOrder.length);
  const headView = new DataView(head.buffer, head.byteOffset, head.byteLength);
  headView.setUint16(2, 1, true);
  headView.setUint16(4, inOrder.length, true);
  let offset = head.length;
  inOrder.forEach((picture, index) => {
    const at = 6 + 16 * index;
    head.set(picture.entry, at);
    headView.setUint32(at + 12, offset, true);
    offset += picture.payload.length;
  });
  return Buffer.concat([head, ...inOrder.map((picture) => picture.payload)]);
}
