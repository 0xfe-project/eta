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
  HARMONYOS_RUNNER_LOCK_FILE,
  isCiEnvironment,
  resolveNshClientArgs,
  seedHarmonyosRunnerCargoLock,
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

  it("defaults to -j 1 when CI is truthy", () => {
    for (const env of [{ CI: "1" }, { CI: "true" }, { CI: "TRUE" }]) {
      expect(isCiEnvironment(env)).toBe(true);
      expect(defaultClientTestJobs(env)).toBe(1);
      expect(resolveNshClientArgs(["test"], env)).toEqual(["test", "-j", "1"]);
    }
  });

  it("places the default -j flag immediately after test, before paths and --", () => {
    expect(
      resolveNshClientArgs(["test", "test/add-source.test.tsx"], { CI: "1" }),
    ).toEqual(["test", "-j", "1", "test/add-source.test.tsx"]);

    expect(
      resolveNshClientArgs(["test", "--", "test/add-source.test.tsx"], {
        CI: "1",
      }),
    ).toEqual(["test", "-j", "1", "--", "test/add-source.test.tsx"]);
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

  it("wires CI passthrough and nsh-client-args.ts inputs in apps/client/turbo.json", () => {
    const turbo = readClientTurboConfig();

    expect(turbo.tasks.test.passThroughEnv).toContain("CI");
    expect(turbo.tasks.typecheck.inputs).toContain(
      "$TURBO_ROOT$/scripts/nsh-client-args.ts",
    );
    expect(turbo.tasks.test.inputs).toContain(
      "$TURBO_ROOT$/scripts/nsh-client-args.ts",
    );
  });

  it("forwards sccache and GHA cache env vars through apps/client/turbo.json", () => {
    const turbo = readClientTurboConfig();
    for (const envVar of [
      "RUSTC_WRAPPER",
      "CARGO_INCREMENTAL",
      "SCCACHE_*",
      "ACTIONS_CACHE_SERVICE_V2",
      "ACTIONS_CACHE_URL",
      "ACTIONS_RESULTS_URL",
      "ACTIONS_RUNTIME_TOKEN",
    ]) {
      expect(turbo.tasks.typecheck.passThroughEnv).toContain(envVar);
      expect(turbo.tasks.test.passThroughEnv).toContain(envVar);
    }
  });
});

function readClientTurboConfig(): {
  tasks: {
    typecheck: { inputs?: string[]; passThroughEnv?: string[] };
    test: { inputs?: string[]; passThroughEnv?: string[] };
  };
} {
  return JSON.parse(
    stripJsonComments(
      readFileSync(join(root, "apps", "client", "turbo.json"), "utf8"),
    ),
  ) as {
    tasks: {
      typecheck: { inputs?: string[]; passThroughEnv?: string[] };
      test: { inputs?: string[]; passThroughEnv?: string[] };
    };
  };
}

describe("nsh-client HarmonyOS Cargo.lock seeding and guard", () => {
  it("pins compatible ohos-arkui-binding and ohos-xcomponent-binding in apps/client", () => {
    const lockPath = join(root, "apps", "client", HARMONYOS_RUNNER_LOCK_FILE);
    expect(existsSync(lockPath)).toBe(true);
    const lockText = readFileSync(lockPath, "utf8");
    expect(cargoLockVersionsOf(lockText, "nsh-platform-harmonyos")).toEqual([
      "0.8.1",
    ]);
    expect(cargoLockVersionsOf(lockText, "ohos-arkui-binding")).toEqual([
      "0.6.7",
    ]);
    expect(cargoLockVersionsOf(lockText, "ohos-xcomponent-binding")).toEqual([
      "0.6.3",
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
