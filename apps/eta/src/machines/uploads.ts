/**
 * Directories a daemon hands over for a tool call (`ToolSpec.directories`): the pieces it sends
 * ahead of the call (`tool.upload`), put back together here, and given to the tool with the call.
 *
 * The limits are the tool's own (`DirectoryTool`), counted in raw bytes as the pieces arrive, so
 * what passes is what would have passed had the directory been on this machine, and base64 on
 * the link costs nothing against them. A directory over them is refused at the piece that crosses
 * the line, and nothing more of it is kept.
 */
import type { DirectoryParameter, UploadPiece } from "@eta/client-contracts";
import type { KernelTool } from "@eta/core";
import { Buffer } from "node:buffer";
import { mib } from "@eta/places";

/** A tool that takes a directory: the daemon reads it on its machine and sends the files. */
export type DirectoryTool = KernelTool & {
  directories?: readonly DirectoryParameter[];
};

/** A file handed over, whole. */
export interface ReceivedFile {
  name: string;
  bytes: Uint8Array;
}

/**
 * What a call's directory parameters held, by parameter name: the `toolContext` of a call from a
 * daemon that sent them. A tool that finds it reads no disk.
 */
export class ReceivedDirectories {
  readonly #byParameter: ReadonlyMap<string, ReceivedFile[]>;

  constructor(byParameter: ReadonlyMap<string, ReceivedFile[]>) {
    this.#byParameter = byParameter;
  }

  get(parameter: string): ReceivedFile[] | undefined {
    return this.#byParameter.get(parameter);
  }
}

/** A refusal for the daemon to pass on to the model as the tool's answer. */
export class UploadRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UploadRefused";
  }
}

interface Upload {
  limits: DirectoryParameter;
  files: Map<string, { bytes: Uint8Array; received: number }>;
  total: number;
  touched: number;
  /** Refused: later pieces are dropped, and the call says why. */
  refused?: string;
}

const keyOf = (session: string, upload: string) => `${session}\0${upload}`;

/** An upload nobody called the tool with for this long is forgotten. */
const IDLE_MS = 10 * 60 * 1000;

export class Uploads {
  readonly #uploads = new Map<string, Upload>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** Take pieces of an upload. Throws `UploadRefused` once it is over its limits. */
  add(
    session: string,
    upload: string,
    limits: DirectoryParameter,
    pieces: readonly UploadPiece[],
  ): void {
    this.#sweep();
    const key = keyOf(session, upload);
    let open = this.#uploads.get(key);
    if (open === undefined) {
      open = { limits, files: new Map(), total: 0, touched: this.#now() };
      this.#uploads.set(key, open);
    }
    open.touched = this.#now();
    if (open.refused !== undefined) throw new UploadRefused(open.refused);
    try {
      for (const piece of pieces) addPiece(open, piece);
    } catch (error) {
      if (!(error instanceof UploadRefused)) throw error;
      // Keep the refusal, not the bytes.
      open.refused = error.message;
      open.files.clear();
      throw error;
    }
  }

  drop(session: string, upload: string): void {
    this.#uploads.delete(keyOf(session, upload));
  }

  /** The files of a finished upload, once: it is forgotten here. */
  take(session: string, upload: string): ReceivedFile[] {
    const key = keyOf(session, upload);
    const open = this.#uploads.get(key);
    this.#uploads.delete(key);
    if (open === undefined)
      throw new UploadRefused(
        "the directory did not arrive from your machine; try again",
      );
    if (open.refused !== undefined) throw new UploadRefused(open.refused);
    const files: ReceivedFile[] = [];
    for (const [name, file] of open.files) {
      if (file.received !== file.bytes.byteLength)
        throw new UploadRefused(
          `${name} did not arrive whole from your machine; try again`,
        );
      files.push({ name, bytes: file.bytes });
    }
    return files;
  }

  #sweep(): void {
    const now = this.#now();
    for (const [key, open] of this.#uploads)
      if (now - open.touched > IDLE_MS) this.#uploads.delete(key);
  }
}

function addPiece(open: Upload, piece: UploadPiece): void {
  const { limits } = open;
  if (
    typeof piece.file !== "string" ||
    !Number.isSafeInteger(piece.size) ||
    piece.size < 0 ||
    !Number.isSafeInteger(piece.offset) ||
    piece.offset < 0 ||
    typeof piece.data !== "string"
  )
    throw new UploadRefused("a piece of the directory came malformed");
  let file = open.files.get(piece.file);
  if (file === undefined) {
    if (open.files.size >= limits.files)
      throw new UploadRefused(
        `${limits.label} may have at most ${limits.files} files`,
      );
    // Counted by the size the file says it has, before its bytes are kept.
    if (open.total + piece.size > limits.bytes)
      throw new UploadRefused(
        `${limits.label} may be at most ${mib(limits.bytes)} in all`,
      );
    open.total += piece.size;
    file = { bytes: new Uint8Array(piece.size), received: 0 };
    open.files.set(piece.file, file);
  } else if (file.bytes.byteLength !== piece.size) {
    throw new UploadRefused(`${piece.file} changed size while it was sent`);
  }
  const bytes = Buffer.from(piece.data, "base64");
  if (
    piece.offset !== file.received ||
    piece.offset + bytes.byteLength > piece.size
  )
    throw new UploadRefused(`${piece.file} came out of order`);
  file.bytes.set(bytes, piece.offset);
  file.received += bytes.byteLength;
}
