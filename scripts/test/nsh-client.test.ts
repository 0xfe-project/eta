import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  assertUniqueHarmonyosCargoCrates,
  buildHarmonyosDependencies,
  cargoLockVersionsOf,
  defaultClientTestJobs,
  defaultSccacheDir,
  detectLinuxLlvmAr,
  HARMONYOS_RUNNER_LOCK_FILE,
  HARMONYOS_STUBBED_MODULES,
  HARMONYOS_SYSTEM_SHARE_STUB,
  isCiEnvironment,
  resolveDesktopUpdateArchiveName,
  resolveNshClientArgs,
  resolveNshClientEnv,
  seedHarmonyosRunnerCargoLock,
  verifyHarmonyosRunnerCargoLock,
} from "../nsh-client-args";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const nshVersion = readFileSync(join(root, ".nsh_version"), "utf8").trim();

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

  it("wires CI passthrough and nsh-client-args.ts inputs in apps/client/turbo.json", () => {
    const turbo = JSON.parse(
      stripJsonComments(
        readFileSync(join(root, "apps", "client", "turbo.json"), "utf8"),
      ),
    ) as {
      tasks: {
        typecheck: { inputs?: string[]; passThroughEnv?: string[] };
        test: { inputs?: string[]; passThroughEnv?: string[] };
      };
    };

    for (const envKey of [
      "CI",
      "RUSTC_WRAPPER",
      "SCCACHE_*",
      "AR_wasm32_unknown_unknown",
    ]) {
      expect(turbo.tasks.typecheck.passThroughEnv).toContain(envKey);
      expect(turbo.tasks.test.passThroughEnv).toContain(envKey);
    }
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

describe("nsh-client toolchain pins", () => {
  it("uses the CLI matching the web modules in CI and Docker", () => {
    const version = "0.2.132";
    for (const name of [
      "release",
      "nightly",
      "host-upgrade-e2e",
      "client-package",
    ]) {
      const workflow = join(root, ".github", "workflows", `${name}.yml`);
      expect(readFileSync(workflow, "utf8")).toContain(
        `wasm-bindgen: ${version}`,
      );
    }
    expect(readFileSync(join(root, "deploy", "Dockerfile"), "utf8")).toContain(
      `cargo install wasm-bindgen-cli --version ${version} --locked`,
    );
  });

  it("pins the share module to the CLI and keeps native mDNS off the web", () => {
    const dir = join(root, "apps", "client");
    const meta = JSON.parse(readFileSync(join(dir, "nsh.json"), "utf8"));
    expect(meta.dependencies["nsh-extra"]).toEqual({
      version: `=${nshVersion}`,
      features: ["share"],
    });
    expect(meta.dependencies["nsh-mdns"].targets).toEqual([
      "macos",
      "windows",
      "linux",
      "ios",
      "android",
    ]);
    const lock = JSON.parse(readFileSync(join(dir, "nsh.lock"), "utf8"));
    expect(lock.packages).toContainEqual(
      expect.objectContaining({
        name: "nsh-extra",
        version: nshVersion,
        source: "crates.io",
        checksum: expect.stringMatching(/^sha256-[a-f0-9]{64}$/),
      }),
    );
  });
});

describe("nsh-client HarmonyOS Cargo.lock seeding and guard", () => {
  it("pins one NSH runtime and compatible OHOS bindings in apps/client", () => {
    const lockPath = join(root, "apps", "client", HARMONYOS_RUNNER_LOCK_FILE);
    expect(existsSync(lockPath)).toBe(true);
    const lockText = readFileSync(lockPath, "utf8");
    for (const name of [
      "nsh-platform-harmonyos",
      "nsh-core",
      "nsh-base",
      "nsh-engine",
      "nsh-js",
    ]) {
      expect(cargoLockVersionsOf(lockText, name), name).toEqual([nshVersion]);
    }
    expect(cargoLockVersionsOf(lockText, "ohos-arkui-binding")).toEqual([
      "0.6.8",
    ]);
    expect(cargoLockVersionsOf(lockText, "ohos-xcomponent-binding")).toEqual([
      "0.7.0",
    ]);
    expect(() => assertUniqueHarmonyosCargoCrates(lockText)).not.toThrow();
  });

  it("seeds a real staged runner directory and only shares its Cargo target cache", () => {
    const dir = mkdtempSync(join(tmpdir(), "eta-hm-lock-test-"));
    try {
      const staging = join(dir, "stage");
      expect(seedHarmonyosRunnerCargoLock(dir, staging)).toBeUndefined();
      const source = join(dir, HARMONYOS_RUNNER_LOCK_FILE);
      writeFileSync(
        source,
        'version = 4\n\n[[package]]\nname = "demo"\nversion = "1.0.0"\n',
      );
      const seeded = seedHarmonyosRunnerCargoLock(dir, staging);
      const output = join(staging, ".nsh", "harmonyos");
      const runner = join(output, "runner");
      expect(seeded).toBe(join(runner, "Cargo.lock"));
      expect(lstatSync(output).isDirectory()).toBe(true);
      expect(lstatSync(runner).isDirectory()).toBe(true);
      expect(realpathSync(join(runner, "target"))).toBe(
        realpathSync(join(dir, ".nsh", "harmonyos", "runner", "target")),
      );
      expect(readFileSync(seeded!, "utf8")).toContain('name = "demo"');
      verifyHarmonyosRunnerCargoLock(dir, seeded!);
      const updated = readFileSync(source, "utf8").replace("1.0.0", "1.1.0");
      writeFileSync(seeded!, updated);
      expect(() => verifyHarmonyosRunnerCargoLock(dir, seeded!)).toThrow(
        /runner dependencies changed/,
      );
      expect(
        readFileSync(
          join(dir, ".nsh", "harmonyos", "runner", "Cargo.lock"),
          "utf8",
        ),
      ).toBe(updated);
      expect(readFileSync(source, "utf8")).toContain("1.0.0");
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
    const mixedCore = duplicate.replaceAll(
      "ohos-xcomponent-binding",
      "nsh-core",
    );
    expect(() => assertUniqueHarmonyosCargoCrates(mixedCore)).toThrow(
      /nsh-core/,
    );
  });
});

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkTsFiles(full));
    } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      out.push(full);
    }
  }
  return out;
}

describe("nsh-client HarmonyOS staging dependencies and stubbed imports", () => {
  it("locks the same module sources and versions across platforms except the HarmonyOS backend and share stub", () => {
    const clientDir = join(root, "apps", "client");
    const meta = JSON.parse(
      readFileSync(join(clientDir, "nsh.json"), "utf8"),
    ) as {
      dependencies: Record<string, unknown>;
    };
    const harmonyDeps = buildHarmonyosDependencies(meta.dependencies);
    expect(harmonyDeps["nsh-platform-harmonyos"]).toBeDefined();
    expect(harmonyDeps["nsh-ui-sdk"]).toEqual(meta.dependencies["nsh-ui-sdk"]);
    expect(harmonyDeps["nsh-file-dialogs"]).toEqual(
      meta.dependencies["nsh-file-dialogs"],
    );
    expect(HARMONYOS_STUBBED_MODULES["nsh-extra"]).toBe(
      "src/shared/system-share.ts",
    );
    expect(Object.keys(HARMONYOS_STUBBED_MODULES)).toEqual(["nsh-extra"]);
    for (const stubbed of Object.keys(HARMONYOS_STUBBED_MODULES)) {
      expect(harmonyDeps[stubbed]).toBeUndefined();
    }

    const lock = JSON.parse(
      readFileSync(join(clientDir, "harmonyos.nsh.lock"), "utf8"),
    ) as {
      packages: {
        name: string;
        version?: string;
        commit?: string;
        exports?: Record<string, string>;
      }[];
    };
    const uiSdk = lock.packages.find((pkg) => pkg.name === "nsh-ui-sdk");
    expect(uiSdk?.exports?.["nsh-ui-sdk"]).toBeDefined();
    expect(uiSdk?.exports?.["nsh-ui-sdk/primitives"]).toBeDefined();
    const regular = JSON.parse(
      readFileSync(join(clientDir, "nsh.lock"), "utf8"),
    ) as typeof lock;
    expect(
      lock.packages.filter((pkg) => pkg.name !== "nsh-platform-harmonyos"),
    ).toEqual(regular.packages.filter((pkg) => pkg.name !== "nsh-extra"));
    expect(lock.packages.map((pkg) => pkg.name).sort()).toEqual(
      Object.keys(harmonyDeps).sort(),
    );
    for (const pkg of lock.packages) {
      const spec = harmonyDeps[pkg.name] as {
        github: string;
        version: string;
        rev?: string;
        tag?: string;
      };
      expect(spec.version, pkg.name).toBe(`=${pkg.version}`);
      expect(pkg.commit, pkg.name).toMatch(/^[a-f0-9]{40}$/);
      if (spec.rev) expect(pkg.commit, pkg.name).toBe(spec.rev);
      else expect(spec.tag, pkg.name).toBe(`v${pkg.version}`);
      const ref = spec.rev ? `rev=${spec.rev}` : `tag=${spec.tag}`;
      expect(pkg).toMatchObject({
        source: `git+https://github.com/${spec.github}?${ref}`,
      });
    }
    expect(lock.packages).toContainEqual(
      expect.objectContaining({
        name: "nsh-file-dialogs",
        version: "0.3.0",
        commit: "914a6829bb9872ca163539b4e8755a85cabed1d2",
      }),
    );
  });

  it("isolates HarmonyOS-stubbed modules (nsh-extra) to their stubbed files", () => {
    const clientDir = join(root, "apps", "client");
    const srcDir = join(clientDir, "src");
    const stubbedEntries = Object.entries(HARMONYOS_STUBBED_MODULES);
    const importRe = (mod: string) =>
      new RegExp(`from\\s+["']${mod}(?:/[^"']*)?["']`);

    for (const file of walkTsFiles(srcDir)) {
      const rel = file.slice(clientDir.length + 1).replaceAll("\\", "/");
      const content = readFileSync(file, "utf8");
      for (const [mod, allowedRel] of stubbedEntries) {
        if (rel === allowedRel) continue;
        expect(
          importRe(mod).test(content),
          `${rel} must not statically import ${mod} (only ${allowedRel} is stubbed for HarmonyOS)`,
        ).toBe(false);
      }
    }

    const shareSource = readFileSync(
      join(clientDir, HARMONYOS_STUBBED_MODULES["nsh-extra"]),
      "utf8",
    );
    const exportedFns = [
      ...shareSource.matchAll(/export\s+(?:async\s+)?function\s+(\w+)/g),
    ].map((match) => match[1]!);
    expect(exportedFns).toEqual([
      "shareAvailable",
      "useShareAvailable",
      "showShare",
    ]);
    for (const fnName of exportedFns) {
      expect(HARMONYOS_SYSTEM_SHARE_STUB).toMatch(
        new RegExp(`export\\s+(?:async\\s+)?function\\s+${fnName}\\b`),
      );
    }
  });
});

describe("nsh-client desktop update archive resolution", () => {
  it("reuses the archive emitted by NSH when present", () => {
    expect(
      resolveDesktopUpdateArchiveName({
        name: "Eta",
        version: "0.2.0-rc.28",
        target: "macos",
        files: ["Eta.app", "Eta-0.2.0-rc.28-macos-aarch64.tar.gz"],
        nodeArch: "arm64",
      }),
    ).toBe("Eta-0.2.0-rc.28-macos-aarch64.tar.gz");

    expect(
      resolveDesktopUpdateArchiveName({
        name: "Eta",
        version: "0.2.0-rc.28",
        target: "windows",
        files: ["Eta.zip", "Eta-0.2.0-rc.28-windows-x86_64.zip"],
        nodeArch: "x64",
      }),
    ).toBe("Eta-0.2.0-rc.28-windows-x86_64.zip");
  });

  it("derives the expected macOS archive name when NSH 0.10.0 skips unsigned bundles", () => {
    expect(
      resolveDesktopUpdateArchiveName({
        name: "Eta",
        version: "0.2.0-rc.28",
        target: "macos",
        files: ["Eta.app", "Eta.zip"],
        nodeArch: "arm64",
      }),
    ).toBe("Eta-0.2.0-rc.28-macos-aarch64.tar.gz");

    expect(
      resolveDesktopUpdateArchiveName({
        name: "Eta",
        version: "0.2.0-rc.28",
        target: "macos",
        files: ["Eta.app"],
        nodeArch: "x64",
      }),
    ).toBe("Eta-0.2.0-rc.28-macos-x86_64.tar.gz");

    expect(
      resolveDesktopUpdateArchiveName({
        name: "Eta",
        version: "0.2.0-rc.28",
        target: "macos",
        files: ["Eta.app"],
        arch: "aarch64",
        nodeArch: "x64",
      }),
    ).toBe("Eta-0.2.0-rc.28-macos-aarch64.tar.gz");
  });

  it("still throws when non-macOS targets do not emit an update archive", () => {
    expect(() =>
      resolveDesktopUpdateArchiveName({
        name: "Eta",
        version: "0.2.0-rc.28",
        target: "linux",
        files: ["Eta.tar.gz"],
        nodeArch: "x64",
      }),
    ).toThrow("NSH did not emit a desktop update archive.");

    expect(() =>
      resolveDesktopUpdateArchiveName({
        name: "Eta",
        version: "0.2.0-rc.28",
        target: "windows",
        files: ["Eta.zip"],
        nodeArch: "x64",
      }),
    ).toThrow("NSH did not emit a desktop update archive.");
  });
});
