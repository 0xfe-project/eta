import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultDataDir } from "../../daemon/src/identity";
import { resolveDataDir } from "../src/data-dir";

describe("resolveDataDir", () => {
  it("prefers --data-dir over ETA_DATA_DIR and default", () => {
    expect(
      resolveDataDir("custom/cli-dir", { ETA_DATA_DIR: "/tmp/env-dir" }),
    ).toBe(resolve("custom/cli-dir"));
  });

  it("uses ETA_DATA_DIR when --data-dir is absent or blank", () => {
    expect(resolveDataDir(undefined, { ETA_DATA_DIR: "relative/env" })).toBe(
      resolve("relative/env"),
    );
    expect(resolveDataDir("  ", { ETA_DATA_DIR: "/tmp/env-dir" })).toBe(
      resolve("/tmp/env-dir"),
    );
  });

  it("falls back to ~/.eta when neither --data-dir nor ETA_DATA_DIR is set", () => {
    expect(resolveDataDir(undefined, {})).toBe(join(homedir(), ".eta"));
    expect(resolveDataDir("", { ETA_DATA_DIR: "   " })).toBe(
      join(homedir(), ".eta"),
    );
  });
});

describe("daemon defaultDataDir", () => {
  it("uses ETA_DATA_DIR/daemon when set and ~/.eta/daemon otherwise", () => {
    expect(defaultDataDir({ ETA_DATA_DIR: "relative/daemon-root" })).toBe(
      join(resolve("relative/daemon-root"), "daemon"),
    );
    expect(defaultDataDir({})).toBe(join(homedir(), ".eta", "daemon"));
  });
});
