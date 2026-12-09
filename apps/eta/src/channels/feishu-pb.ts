/**
 * Zero-dependency protobuf wire codec for Feishu/Lark WebSocket `pbbp2.Frame`.
 *
 * Schema (Feishu Open Platform long-connection protocol):
 *   message Header { string key = 1; string value = 2; }
 *   message Frame {
 *     uint64 SeqID = 1;
 *     uint64 LogID = 2;
 *     int32 service = 3;
 *     int32 method = 4;             // 0 = control (ping/pong), 1 = data (event/card)
 *     repeated Header headers = 5;
 *     string payload_encoding = 6;
 *     string payload_type = 7;
 *     bytes payload = 8;
 *     string LogIDNew = 9;
 *   }
 */

export interface FeishuHeader {
  key: string;
  value: string;
}

export interface FeishuFrame {
  seqId: bigint;
  logId: bigint;
  service: number;
  method: number;
  headers: FeishuHeader[];
  payloadEncoding?: string | undefined;
  payloadType?: string | undefined;
  payload?: Uint8Array | undefined;
  logIdNew?: string | undefined;
}

const WIRE_VARINT = 0;
const WIRE_FIXED64 = 1;
const WIRE_BYTES = 2;
const WIRE_FIXED32 = 5;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function varintSize(raw: bigint): number {
  let value = BigInt.asUintN(64, raw);
  let size = 1;
  while (value >= 0x80n) {
    value >>= 7n;
    size += 1;
  }
  return size;
}

function u32VarintSize(value: number): number {
  let v = value >>> 0;
  let size = 1;
  while (v >= 0x80) {
    v >>>= 7;
    size += 1;
  }
  return size;
}

function bytesFieldSize(field: number, len: number): number {
  return u32VarintSize((field << 3) | WIRE_BYTES) + u32VarintSize(len) + len;
}

function writeVarint(buf: Uint8Array, offset: number, raw: bigint): number {
  let value = BigInt.asUintN(64, raw);
  while (value >= 0x80n) {
    buf[offset++] = Number((value & 0x7fn) | 0x80n);
    value >>= 7n;
  }
  buf[offset++] = Number(value);
  return offset;
}

function writeU32Varint(
  buf: Uint8Array,
  offset: number,
  value: number,
): number {
  let v = value >>> 0;
  while (v >= 0x80) {
    buf[offset++] = (v & 0x7f) | 0x80;
    v >>>= 7;
  }
  buf[offset++] = v;
  return offset;
}

function writeTag(
  buf: Uint8Array,
  offset: number,
  field: number,
  wireType: number,
): number {
  return writeU32Varint(buf, offset, (field << 3) | wireType);
}

function writeBytesField(
  buf: Uint8Array,
  offset: number,
  field: number,
  bytes: Uint8Array,
): number {
  offset = writeTag(buf, offset, field, WIRE_BYTES);
  offset = writeU32Varint(buf, offset, bytes.length);
  buf.set(bytes, offset);
  return offset + bytes.length;
}

export function encodeFrame(frame: FeishuFrame): Uint8Array {
  const encodedHeaders = frame.headers.map((header) => {
    const key = header.key === "" ? undefined : encoder.encode(header.key);
    const value =
      header.value === "" ? undefined : encoder.encode(header.value);
    const size =
      (key !== undefined ? bytesFieldSize(1, key.length) : 0) +
      (value !== undefined ? bytesFieldSize(2, value.length) : 0);
    return { key, value, size };
  });
  const payloadEncoding = frame.payloadEncoding
    ? encoder.encode(frame.payloadEncoding)
    : undefined;
  const payloadType = frame.payloadType
    ? encoder.encode(frame.payloadType)
    : undefined;
  const payload =
    frame.payload !== undefined && frame.payload.length > 0
      ? frame.payload
      : undefined;
  const logIdNew = frame.logIdNew ? encoder.encode(frame.logIdNew) : undefined;

  let total = 0;
  if (frame.seqId !== 0n) total += 1 + varintSize(frame.seqId);
  if (frame.logId !== 0n) total += 1 + varintSize(frame.logId);
  if (frame.service !== 0) total += 1 + varintSize(BigInt(frame.service));
  if (frame.method !== 0) total += 1 + varintSize(BigInt(frame.method));
  for (const h of encodedHeaders) total += bytesFieldSize(5, h.size);
  if (payloadEncoding !== undefined)
    total += bytesFieldSize(6, payloadEncoding.length);
  if (payloadType !== undefined) total += bytesFieldSize(7, payloadType.length);
  if (payload !== undefined) total += bytesFieldSize(8, payload.length);
  if (logIdNew !== undefined) total += bytesFieldSize(9, logIdNew.length);

  const out = new Uint8Array(total);
  let offset = 0;
  if (frame.seqId !== 0n) {
    offset = writeTag(out, offset, 1, WIRE_VARINT);
    offset = writeVarint(out, offset, frame.seqId);
  }
  if (frame.logId !== 0n) {
    offset = writeTag(out, offset, 2, WIRE_VARINT);
    offset = writeVarint(out, offset, frame.logId);
  }
  if (frame.service !== 0) {
    offset = writeTag(out, offset, 3, WIRE_VARINT);
    offset = writeVarint(out, offset, BigInt(frame.service));
  }
  if (frame.method !== 0) {
    offset = writeTag(out, offset, 4, WIRE_VARINT);
    offset = writeVarint(out, offset, BigInt(frame.method));
  }
  for (const h of encodedHeaders) {
    offset = writeTag(out, offset, 5, WIRE_BYTES);
    offset = writeU32Varint(out, offset, h.size);
    if (h.key !== undefined) offset = writeBytesField(out, offset, 1, h.key);
    if (h.value !== undefined)
      offset = writeBytesField(out, offset, 2, h.value);
  }
  if (payloadEncoding !== undefined)
    offset = writeBytesField(out, offset, 6, payloadEncoding);
  if (payloadType !== undefined)
    offset = writeBytesField(out, offset, 7, payloadType);
  if (payload !== undefined) offset = writeBytesField(out, offset, 8, payload);
  if (logIdNew !== undefined)
    offset = writeBytesField(out, offset, 9, logIdNew);
  return out;
}

interface Reader {
  bytes: Uint8Array;
  offset: number;
  end: number;
}

function readVarint(reader: Reader): bigint {
  let result = 0n;
  let shift = 0n;
  while (reader.offset < reader.end) {
    const byte = reader.bytes[reader.offset++]!;
    if (shift === 63n && byte > 1)
      throw new Error("Feishu protobuf varint overflow");
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return result;
    shift += 7n;
    if (shift >= 70n) throw new Error("Feishu protobuf varint overflow");
  }
  throw new Error("Feishu protobuf truncated varint");
}

function readBytes(reader: Reader): Uint8Array {
  const raw = readVarint(reader);
  if (raw > BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error("Feishu protobuf length overflow");
  const length = Number(raw);
  if (length < 0 || reader.offset + length > reader.end)
    throw new Error("Feishu protobuf truncated length-delimited field");
  const slice = reader.bytes.subarray(reader.offset, reader.offset + length);
  reader.offset += length;
  return slice;
}

function skipField(reader: Reader, wireType: number): void {
  if (wireType === WIRE_VARINT) {
    readVarint(reader);
  } else if (wireType === WIRE_FIXED64) {
    if (reader.offset + 8 > reader.end)
      throw new Error("Feishu protobuf truncated fixed64");
    reader.offset += 8;
  } else if (wireType === WIRE_BYTES) {
    readBytes(reader);
  } else if (wireType === WIRE_FIXED32) {
    if (reader.offset + 4 > reader.end)
      throw new Error("Feishu protobuf truncated fixed32");
    reader.offset += 4;
  } else {
    throw new Error(`Feishu protobuf unsupported wire type ${wireType}`);
  }
}

function decodeHeader(bytes: Uint8Array): FeishuHeader {
  const reader: Reader = { bytes, offset: 0, end: bytes.length };
  let key = "";
  let value = "";
  while (reader.offset < reader.end) {
    const tag = readVarint(reader);
    const field = Number(tag >> 3n);
    const wireType = Number(tag & 7n);
    if (field <= 0) throw new Error("Feishu protobuf invalid field number");
    if (field === 1 && wireType === WIRE_BYTES)
      key = decoder.decode(readBytes(reader));
    else if (field === 2 && wireType === WIRE_BYTES)
      value = decoder.decode(readBytes(reader));
    else skipField(reader, wireType);
  }
  return { key, value };
}

export function decodeFrame(input: Uint8Array | ArrayBuffer): FeishuFrame {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const reader: Reader = { bytes, offset: 0, end: bytes.length };
  const frame: FeishuFrame = {
    seqId: 0n,
    logId: 0n,
    service: 0,
    method: 0,
    headers: [],
  };
  while (reader.offset < reader.end) {
    const tag = readVarint(reader);
    const field = Number(tag >> 3n);
    const wireType = Number(tag & 7n);
    if (field <= 0) throw new Error("Feishu protobuf invalid field number");
    if (field === 1 && wireType === WIRE_VARINT)
      frame.seqId = readVarint(reader);
    else if (field === 2 && wireType === WIRE_VARINT)
      frame.logId = readVarint(reader);
    else if (field === 3 && wireType === WIRE_VARINT)
      frame.service = Number(BigInt.asIntN(32, readVarint(reader)));
    else if (field === 4 && wireType === WIRE_VARINT)
      frame.method = Number(BigInt.asIntN(32, readVarint(reader)));
    else if (field === 5 && wireType === WIRE_BYTES)
      frame.headers.push(decodeHeader(readBytes(reader)));
    else if (field === 6 && wireType === WIRE_BYTES)
      frame.payloadEncoding = decoder.decode(readBytes(reader));
    else if (field === 7 && wireType === WIRE_BYTES)
      frame.payloadType = decoder.decode(readBytes(reader));
    else if (field === 8 && wireType === WIRE_BYTES)
      frame.payload = readBytes(reader).slice();
    else if (field === 9 && wireType === WIRE_BYTES)
      frame.logIdNew = decoder.decode(readBytes(reader));
    else skipField(reader, wireType);
  }
  return frame;
}
