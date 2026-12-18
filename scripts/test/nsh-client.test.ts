import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  assertUniqueHarmonyosCargoCrates,
  cargoLockVersionsOf,
  defaultClientTestJobs,
  defaultSccacheDir,
  detectLinuxLlvmAr,
  extractClientTestShardArgs,
  HARMONYOS_RUNNER_LOCK_FILE,
  isCiEnvironment,
  listClientTestFiles,
  parseClientTestShard,
  partitionClientTestFiles,
  resolveNshClientArgs,
  resolveNshClientEnv,
  seedHarmonyosRunnerCargoLock,
  stageShardedClientWorkspace,
} from "../nsh-client-args";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function stripJsonComments(text: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
      if (i < text.length) out += "\n";
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) {
        i += 1;
      }
      i += 1;
      continue;
    }
    out += ch;
  }
  return out;
}

describe("nsh-client argument resolution", () => {
  it("treats unset, empty, 0, and false CI values as local", () => {
    for (const env of [
      {},
      { CI: "" },
      { CI: "   " },
      { CI: "0" },
      { CI: "false" },
      { CI: "FALSE" },
    ]) {
      expect(isCiEnvironment(env)).toBe(false);
      expect(defaultClientTestJobs(env)).toBe(2);
      expect(resolveNshClientArgs(["test"], env)).toEqual(["test", "-j", "2"]);
    }
  });

  it("defaults to -j 1 on CI runners with fewer than 4 cores and -j 2 on 4+ cores", () => {
    for (const env of [{ CI: "1" }, { CI: "true" }, { CI: "TRUE" }]) {
      expect(isCiEnvironment(env)).toBe(true);
      expect(defaultClientTestJobs(env, 2)).toBe(1);
      expect(defaultClientTestJobs(env, 3)).toBe(1);
      expect(defaultClientTestJobs(env, 4)).toBe(2);
      const expected = String(defaultClientTestJobs(env));
      expect(resolveNshClientArgs(["test"], env)).toEqual([
        "test",
        "-j",
        expected,
      ]);
    }
  });

  it("places the default -j flag immediately after test, before paths and --", () => {
    const ciJobs = String(defaultClientTestJobs({ CI: "1" }));
    expect(
      resolveNshClientArgs(["test", "test/add-source.test.tsx"], { CI: "1" }),
    ).toEqual(["test", "-j", ciJobs, "test/add-source.test.tsx"]);

    expect(
      resolveNshClientArgs(["test", "--", "test/add-source.test.tsx"], {
        CI: "1",
      }),
    ).toEqual(["test", "-j", ciJobs, "--", "test/add-source.test.tsx"]);
  });

  it("respects explicit -j and --jobs flags in both CI and local environments", () => {
    for (const args of [
      ["test", "-j", "4"],
      ["test", "-j4"],
      ["test", "--jobs", "3"],
      ["test", "--jobs=3"],
    ]) {
      expect(resolveNshClientArgs(args, { CI: "1" })).toEqual(args);
      expect(resolveNshClientArgs(args, {})).toEqual(args);
    }

    expect(resolveNshClientArgs(["test", "-j", "2"], { CI: "1" })).toEqual([
      "test",
      "-j",
      "2",
    ]);
    expect(resolveNshClientArgs(["test", "-j", "1"], {})).toEqual([
      "test",
      "-j",
      "1",
    ]);
  });

  it("does not inject -j for test help invocations", () => {
    for (const args of [
      ["test", "--help"],
      ["test", "-h"],
    ]) {
      expect(resolveNshClientArgs(args, { CI: "1" })).toEqual(args);
      expect(resolveNshClientArgs(args, {})).toEqual(args);
    }
  });

  it("passes non-test subcommands through unchanged in both local and CI environments", () => {
    for (const args of [
      ["check"],
      ["package", "App.tsx", "--target", "web"],
      ["run", "App.tsx"],
      ["update-manifest"],
    ]) {
      expect(resolveNshClientArgs(args, { CI: "1" })).toEqual(args);
      expect(resolveNshClientArgs(args, {})).toEqual(args);
    }
  });

  it("wires CI passthrough and sharding config in apps/client/turbo.json", () => {
    const turbo = JSON.parse(
      stripJsonComments(
        readFileSync(join(root, "apps", "client", "turbo.json"), "utf8"),
      ),
    ) as {
      tasks: {
        typecheck: {
          env?: string[];
          inputs?: string[];
          passThroughEnv?: string[];
        };
        test: {
          dependsOn?: string[];
          env?: string[];
          inputs?: string[];
          passThroughEnv?: string[];
        };
      };
    };

    for (const envKey of [
      "CI",
      "NSH_HOME",
      "RUSTC_WRAPPER",
      "SCCACHE_*",
      "AR_wasm32_unknown_unknown",
      "TEMP",
      "TMP",
    ]) {
      expect(turbo.tasks.typecheck.passThroughEnv).toContain(envKey);
      expect(turbo.tasks.test.passThroughEnv).toContain(envKey);
    }
    expect(turbo.tasks.test.env).toContain("ETA_CLIENT_TEST_SHARD");
    expect(turbo.tasks.test.passThroughEnv).not.toContain(
      "ETA_CLIENT_TEST_SHARD",
    );
    expect(turbo.tasks.test.dependsOn).toEqual(["$TURBO_EXTENDS$"]);
    expect(turbo.tasks.typecheck.inputs).toContain("$TURBO_ROOT$/.nsh_version");
    expect(turbo.tasks.typecheck.inputs).toContain(
      "$TURBO_ROOT$/scripts/nsh-client-args.ts",
    );
    expect(turbo.tasks.test.inputs).toContain("$TURBO_ROOT$/.nsh_version");
    expect(turbo.tasks.test.inputs).toContain(
      "$TURBO_ROOT$/scripts/nsh-client-args.ts",
    );
  });
});

describe("nsh-client test sharding and workspace staging", () => {
  it("parses valid <index>/<total> shard specs and rejects invalid ones", () => {
    expect(parseClientTestShard(undefined)).toBeUndefined();
    expect(parseClientTestShard("")).toBeUndefined();
    expect(parseClientTestShard("   ")).toBeUndefined();

    expect(parseClientTestShard("1/2")).toEqual({ index: 1, total: 2 });
    expect(parseClientTestShard(" 2/2 ")).toEqual({ index: 2, total: 2 });
    expect(parseClientTestShard("1/1")).toEqual({ index: 1, total: 1 });

    for (const bad of [
      "0/2",
      "3/2",
      "1/0",
      "1/-2",
      "-1/2",
      "abc",
      "1",
      "1/2/3",
    ]) {
      expect(() => parseClientTestShard(bad)).toThrow();
    }
  });

  it("extracts --shard and ETA_CLIENT_TEST_SHARD without breaking explicit paths or flags", () => {
    expect(
      extractClientTestShardArgs(["check"], { ETA_CLIENT_TEST_SHARD: "1/2" }),
    ).toEqual({
      args: ["check"],
      shard: undefined,
    });

    expect(extractClientTestShardArgs(["test", "--shard", "1/2"], {})).toEqual({
      args: ["test"],
      shard: { index: 1, total: 2 },
    });

    expect(
      extractClientTestShardArgs(["test", "--shard=2/2", "-j", "1"], {
        ETA_CLIENT_TEST_SHARD: "1/2",
      }),
    ).toEqual({
      args: ["test", "-j", "1"],
      shard: { index: 2, total: 2 },
    });

    expect(
      extractClientTestShardArgs(["test", "--filter", "composer"], {
        ETA_CLIENT_TEST_SHARD: "2/2",
      }),
    ).toEqual({
      args: ["test", "--filter", "composer"],
      shard: { index: 2, total: 2 },
    });

    expect(
      extractClientTestShardArgs(["test", "--shard", "1/2", "--help"], {}),
    ).toEqual({
      args: ["test", "--help"],
      shard: undefined,
    });

    expect(
      extractClientTestShardArgs(["test", "test/add-source.test.tsx"], {
        ETA_CLIENT_TEST_SHARD: "1/2",
      }),
    ).toEqual({
      args: ["test", "test/add-source.test.tsx"],
      shard: undefined,
    });

    expect(
      extractClientTestShardArgs(["test", "--", "test/add-source.test.tsx"], {
        ETA_CLIENT_TEST_SHARD: "1/2",
      }),
    ).toEqual({
      args: ["test", "--", "test/add-source.test.tsx"],
      shard: undefined,
    });

    expect(() => extractClientTestShardArgs(["test", "--shard"], {})).toThrow(
      /Missing value/,
    );
    expect(() =>
      extractClientTestShardArgs(
        ["test", "--shard", "--", "test/a.test.ts"],
        {},
      ),
    ).toThrow(/Missing value/);
    expect(() => extractClientTestShardArgs(["test", "--shard="], {})).toThrow(
      /Missing value/,
    );
    expect(() =>
      extractClientTestShardArgs(
        ["test", "--shard", "1/2", "test/add-source.test.tsx"],
        {},
      ),
    ).toThrow(/Cannot combine --shard/);
    expect(() =>
      extractClientTestShardArgs(
        ["test", "--shard=1/2", "--", "test/add-source.test.tsx"],
        {},
      ),
    ).toThrow(/Cannot combine --shard/);
  });

  it("deterministically partitions 100% of apps/client/test files across 2 shards with zero overlap", () => {
    const allFiles = listClientTestFiles(join(root, "apps", "client", "test"));
    expect(allFiles.length).toBeGreaterThanOrEqual(200);

    const shard1 = partitionClientTestFiles(allFiles, { index: 1, total: 2 });
    const shard2 = partitionClientTestFiles(allFiles, { index: 2, total: 2 });

    expect(shard1.length + shard2.length).toBe(allFiles.length);
    expect(Math.abs(shard1.length - shard2.length)).toBeLessThanOrEqual(1);

    const shard2Set = new Set(shard2);
    expect(shard1.filter((file) => shard2Set.has(file))).toEqual([]);
    expect(
      [...shard1, ...shard2].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    ).toEqual(allFiles);
  });

  it("stages sharded apps/client workspaces preserving relative fixture and monorepo links", () => {
    const tempRoot = mkdtempSync(join(tmpdir(), "eta-shard-stage-test-"));
    try {
      const shard1 = stageShardedClientWorkspace({
        repoRoot: root,
        shard: { index: 1, total: 2 },
        tempRoot,
      });
      const shard2 = stageShardedClientWorkspace({
        repoRoot: root,
        shard: { index: 2, total: 2 },
        tempRoot,
      });

      expect(shard1.stagedClientDir.replaceAll("\\", "/")).toMatch(
        /\/apps\/client$/,
      );
      expect(shard2.stagedClientDir.replaceAll("\\", "/")).toMatch(
        /\/apps\/client$/,
      );

      const stagedFiles1 = listClientTestFiles(
        join(shard1.stagedClientDir, "test"),
      );
      const stagedFiles2 = listClientTestFiles(
        join(shard2.stagedClientDir, "test"),
      );
      expect(stagedFiles1).toEqual(shard1.selectedFiles);
      expect(stagedFiles2).toEqual(shard2.selectedFiles);
      expect(stagedFiles1.length + stagedFiles2.length).toBe(shard1.totalFiles);

      for (const staged of [shard1, shard2]) {
        expect(existsSync(join(staged.stagedClientDir, "App.tsx"))).toBe(true);
        expect(existsSync(join(staged.stagedClientDir, "nsh.json"))).toBe(true);
        expect(existsSync(join(staged.stagedClientDir, "src"))).toBe(true);
        expect(existsSync(join(staged.stagedClientDir, "scripts"))).toBe(true);
        expect(
          existsSync(
            join(staged.stagedClientDir, "test", "composer-fixture.tsx"),
          ),
        ).toBe(true);
        expect(
          existsSync(join(staged.stagedClientDir, "test", "paste-pixel.bmp")),
        ).toBe(true);
        expect(
          existsSync(
            join(staged.stagedClientDir, "test", "fixtures", "pixel.png"),
          ),
        ).toBe(true);
        expect(
          existsSync(
            join(staged.stagingRoot, "test", "fixtures", "member-context.ts"),
          ),
        ).toBe(true);
        expect(existsSync(join(staged.stagingRoot, "packages"))).toBe(true);
      }
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});

describe("nsh-client environment resolution", () => {
  it("auto-wires local sccache and default SCCACHE_DIR when CI is unset", () => {
    const env = resolveNshClientEnv({
      env: {},
      platform: "darwin",
      homeDir: "/home/tester",
      which: (bin) => (bin === "sccache" ? "/usr/local/bin/sccache" : null),
    });
    expect(env.RUSTC_WRAPPER).toBe("sccache");
    expect(env.SCCACHE_DIR).toBe(defaultSccacheDir("/home/tester"));
  });

  it("preserves explicit SCCACHE_DIR, RUSTC_WRAPPER custom/opt-out, and missing sccache", () => {
    const explicitDir = resolveNshClientEnv({
      env: { SCCACHE_DIR: "/custom/sccache" },
      platform: "darwin",
      which: (bin) => (bin === "sccache" ? "/usr/local/bin/sccache" : null),
    });
    expect(explicitDir.RUSTC_WRAPPER).toBe("sccache");
    expect(explicitDir.SCCACHE_DIR).toBe("/custom/sccache");

    const optOut = resolveNshClientEnv({
      env: { RUSTC_WRAPPER: "" },
      platform: "darwin",
      which: (bin) => (bin === "sccache" ? "/usr/local/bin/sccache" : null),
    });
    expect(optOut.RUSTC_WRAPPER).toBe("");
    expect(optOut.SCCACHE_DIR).toBeUndefined();

    const customWrapper = resolveNshClientEnv({
      env: { RUSTC_WRAPPER: "/opt/bin/custom-wrapper" },
      platform: "darwin",
      which: (bin) => (bin === "sccache" ? "/usr/local/bin/sccache" : null),
    });
    expect(customWrapper.RUSTC_WRAPPER).toBe("/opt/bin/custom-wrapper");
    expect(customWrapper.SCCACHE_DIR).toBeUndefined();

    const missing = resolveNshClientEnv({
      env: {},
      platform: "darwin",
      which: () => null,
    });
    expect(missing.RUSTC_WRAPPER).toBeUndefined();
    expect(missing.SCCACHE_DIR).toBeUndefined();
  });

  it("leaves RUSTC_WRAPPER and SCCACHE_DIR untouched in CI", () => {
    for (const env of [{ CI: "1" }, { CI: "true" }]) {
      const resolved = resolveNshClientEnv({
        env,
        platform: "linux",
        which: (bin) => (bin === "sccache" ? "/usr/bin/sccache" : null),
      });
      expect(resolved.RUSTC_WRAPPER).toBeUndefined();
      expect(resolved.SCCACHE_DIR).toBeUndefined();
    }
  });

  it("detects llvm-ar on PATH first, then highest versioned /usr/lib or /usr/bin candidate", () => {
    expect(
      detectLinuxLlvmAr({
        which: (bin) => (bin === "llvm-ar" ? "/usr/local/bin/llvm-ar" : null),
        listDir: () => ["llvm-20"],
        isExecutable: () => true,
      }),
    ).toBe("/usr/local/bin/llvm-ar");

    expect(
      detectLinuxLlvmAr({
        which: () => null,
        listDir: (dir) =>
          dir === "/usr/lib" ? ["llvm-14", "llvm-20", "llvm-18"] : [],
        isExecutable: (path) =>
          path === "/usr/lib/llvm-18/bin/llvm-ar" ||
          path === "/usr/lib/llvm-20/bin/llvm-ar",
      }),
    ).toBe("/usr/lib/llvm-20/bin/llvm-ar");

    expect(
      detectLinuxLlvmAr({
        which: () => null,
        listDir: (dir) =>
          dir === "/usr/bin" ? ["llvm-ar-15", "llvm-ar-19", "other"] : [],
        isExecutable: (path) => path === "/usr/bin/llvm-ar-19",
      }),
    ).toBe("/usr/bin/llvm-ar-19");

    expect(
      detectLinuxLlvmAr({
        which: () => null,
        listDir: () => [],
        isExecutable: () => false,
      }),
    ).toBeUndefined();
  });

  it("wires AR_wasm32_unknown_unknown only for Linux web builds when unset", () => {
    const linuxWeb = resolveNshClientEnv({
      env: {},
      platform: "linux",
      target: "web",
      which: (bin) => (bin === "llvm-ar" ? "/usr/bin/llvm-ar" : null),
    });
    expect(linuxWeb.AR_wasm32_unknown_unknown).toBe("/usr/bin/llvm-ar");

    const explicitAr = resolveNshClientEnv({
      env: { AR_wasm32_unknown_unknown: "/custom/llvm-ar" },
      platform: "linux",
      target: "web",
      which: (bin) => (bin === "llvm-ar" ? "/usr/bin/llvm-ar" : null),
    });
    expect(explicitAr.AR_wasm32_unknown_unknown).toBe("/custom/llvm-ar");

    const linuxDesktop = resolveNshClientEnv({
      env: {},
      platform: "linux",
      target: "linux",
      which: (bin) => (bin === "llvm-ar" ? "/usr/bin/llvm-ar" : null),
    });
    expect(linuxDesktop.AR_wasm32_unknown_unknown).toBeUndefined();

    const macWeb = resolveNshClientEnv({
      env: {},
      platform: "darwin",
      target: "web",
      which: (bin) => (bin === "llvm-ar" ? "/usr/bin/llvm-ar" : null),
    });
    expect(macWeb.AR_wasm32_unknown_unknown).toBeUndefined();
  });
});

describe("nsh-client HarmonyOS Cargo.lock seeding and guard", () => {
  it("pins compatible ohos-arkui-binding and ohos-xcomponent-binding in apps/client", () => {
    const lockPath = join(root, "apps", "client", HARMONYOS_RUNNER_LOCK_FILE);
    expect(existsSync(lockPath)).toBe(true);
    const lockText = readFileSync(lockPath, "utf8");
    expect(cargoLockVersionsOf(lockText, "nsh-platform-harmonyos")).toEqual([
      "0.9.0",
    ]);
    expect(cargoLockVersionsOf(lockText, "ohos-arkui-binding")).toEqual([
      "0.6.8",
    ]);
    expect(cargoLockVersionsOf(lockText, "ohos-xcomponent-binding")).toEqual([
      "0.7.0",
    ]);
    expect(() => assertUniqueHarmonyosCargoCrates(lockText)).not.toThrow();
  });

  it("seeds .nsh/harmonyos/runner/Cargo.lock when the tracked lockfile exists", () => {
    const dir = mkdtempSync(join(tmpdir(), "eta-hm-lock-test-"));
    try {
      expect(seedHarmonyosRunnerCargoLock(dir)).toBeUndefined();
      const source = join(dir, HARMONYOS_RUNNER_LOCK_FILE);
      writeFileSync(
        source,
        'version = 4\n\n[[package]]\nname = "demo"\nversion = "1.0.0"\n',
      );
      const seeded = seedHarmonyosRunnerCargoLock(dir);
      expect(seeded).toBe(
        join(dir, ".nsh", "harmonyos", "runner", "Cargo.lock"),
      );
      expect(readFileSync(seeded!, "utf8")).toContain('name = "demo"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("throws when Cargo.lock resolves multiple versions of a guarded crate", () => {
    const duplicate = `
version = 4

[[package]]
name = "ohos-xcomponent-binding"
version = "0.6.3"

[[package]]
name = "ohos-xcomponent-binding"
version = "0.7.0"
`;
    expect(cargoLockVersionsOf(duplicate, "ohos-xcomponent-binding")).toEqual([
      "0.6.3",
      "0.7.0",
    ]);
    expect(() => assertUniqueHarmonyosCargoCrates(duplicate)).toThrow(
      /ohos-xcomponent-binding: 0\.6\.3, 0\.7\.0/,
    );
  });
});
