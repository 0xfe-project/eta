/**
 * A directory a daemon hands over, put back together on the primary: by the primary's own limits,
 * whatever the daemon read by, and counted in the bytes the files hold, not in their base64.
 */
import type { DirectoryParameter, UploadPiece } from "@eta/client-contracts";
import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import { UploadRefused, Uploads } from "../src/machines/uploads";

const LIMITS: DirectoryParameter = {
  name: "path",
  files: 2,
  bytes: 8,
  label: "a site",
};

const piece = (
  file: string,
  content: string,
  size = content.length,
  offset = 0,
): UploadPiece => ({
  file,
  size,
  offset,
  data: Buffer.from(content).toString("base64"),
});

describe("an upload", () => {
  it("puts a file cut in pieces back together, and is taken once", () => {
    const uploads = new Uploads();
    uploads.begin("s", "u", LIMITS, "group");
    uploads.add("s", "u", [piece("a.txt", "abc", 6)]);
    uploads.add("s", "u", [piece("a.txt", "def", 6, 3), piece("e", "")]);
    const { files, conversationId } = uploads.take("s", "u", "path");
    expect(conversationId).toBe("group");
    expect(files.map((f) => [f.name, Buffer.from(f.bytes).toString()])).toEqual(
      [
        ["a.txt", "abcdef"],
        ["e", ""],
      ],
    );
    expect(() => uploads.take("s", "u", "path")).toThrow(UploadRefused);
  });

  it("counts the bytes the files hold: 8 bytes pass a limit of 8, though their base64 is 12", () => {
    const uploads = new Uploads();
    uploads.begin("s", "u", LIMITS, null);
    uploads.add("s", "u", [piece("a", "12345678")]);
    expect(uploads.take("s", "u", "path").files[0]!.bytes.byteLength).toBe(8);
  });

  it("refuses more than the limits, keeps the refusal and drops the bytes", () => {
    const uploads = new Uploads();
    uploads.begin("s", "u", LIMITS, null);
    expect(() =>
      uploads.add("s", "u", [piece("a", "12345"), piece("b", "6789")]),
    ).toThrow("a site may be at most 0 MiB in all");
    expect(() => uploads.add("s", "u", [])).toThrow("at most");
    expect(() => uploads.take("s", "u", "path")).toThrow("at most");
    uploads.begin("s", "v", LIMITS, null);
    expect(() =>
      uploads.add("s", "v", [piece("a", ""), piece("b", ""), piece("c", "")]),
    ).toThrow("a site may have at most 2 files");
  });

  it("refuses a file that did not arrive whole or came out of order", () => {
    const uploads = new Uploads();
    for (const id of ["u", "v", "w"]) uploads.begin("s", id, LIMITS, null);
    uploads.add("s", "u", [piece("a", "abc", 6)]);
    expect(() => uploads.take("s", "u", "path")).toThrow(
      "did not arrive whole",
    );
    expect(() => uploads.add("s", "v", [piece("a", "abc", 6, 3)])).toThrow(
      "out of order",
    );
    expect(() =>
      uploads.add("s", "w", [piece("a", "abc", 6), piece("a", "def", 7, 3)]),
    ).toThrow("changed size");
  });

  it("is kept per session, and forgotten when dropped or left idle", () => {
    let now = 0;
    const uploads = new Uploads(() => now);
    uploads.begin("s", "u", LIMITS, "unrelated group");
    uploads.begin("t", "u", LIMITS, null);
    expect(uploads.take("t", "u", "path")).toEqual({
      files: [],
      conversationId: null,
    });
    uploads.drop("s", "u");
    expect(() => uploads.take("s", "u", "path")).toThrow("did not arrive");
    uploads.begin("s", "u", LIMITS, null);
    now += 11 * 60 * 1000;
    uploads.begin("s", "v", LIMITS, "current group");
    expect(() => uploads.take("s", "u", "path")).toThrow("did not arrive");
    expect(uploads.take("s", "v", "path")).toEqual({
      files: [],
      conversationId: "current group",
    });
  });
});
