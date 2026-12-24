import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  attachScreenshotsToPr,
  checkWebBundleFreshness,
  computeClientBuildFingerprint,
  DEFAULT_PR_REPO,
  DEFAULT_PR_SECTION_TITLE,
  formatShotAltText,
  parseNshVersionOutput,
  readPinnedNshVersion,
  renderScreenshotsMarkdownSection,
  resolvePinnedNshBinary,
  resolveUiSnapBuildEnv,
  upsertMarkdownSection,
  writeWebBundleStamp,
} from "../ui-snap";

const tempDirs: string[] = [];

function makeTempDir(prefix = "eta-ui-snap-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeRel(root: string, rel: string, content: string): string {
  const abs = join(root, rel);
  mkdirSync(join(abs, ".."), { recursive: true });
  writeFileSync(abs, content);
  return abs;
}

function makeFakeRepo(version = "0.10.0"): {
  repoRoot: string;
  webDir: string;
} {
  const repoRoot = makeTempDir("eta-ui-snap-repo-");
  writeRel(repoRoot, ".nsh_version", `${version}\n`);
  writeRel(repoRoot, "apps/client/App.tsx", "export const App = () => null;\n");
  writeRel(repoRoot, "apps/client/src/index.ts", "export const view = 1;\n");
  writeRel(repoRoot, "apps/client/assets/Eta-Logo.svg", "<svg />\n");
  writeRel(
    repoRoot,
    "packages/client-contracts/src/index.ts",
    "export const contract = 1;\n",
  );
  const webDir = join(repoRoot, "apps/client/dist/Eta");
  return { repoRoot, webDir };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("ui-snap nshvm and build env resolution", () => {
  it("reads and normalizes .nsh_version and parses nsh --version output", () => {
    const repoRoot = makeTempDir();
    writeRel(repoRoot, ".nsh_version", "  v0.10.0\n");
    expect(readPinnedNshVersion(repoRoot)).toBe("0.10.0");
    expect(parseNshVersionOutput("nsh 0.10.0 (138a434)\n")).toBe("0.10.0");
    expect(parseNshVersionOutput("nsh 0.10.0-rc.2")).toBe("0.10.0-rc.2");
    expect(parseNshVersionOutput("unknown")).toBeUndefined();
  });

  it("honors ETA_NSH override when executable", () => {
    const { repoRoot } = makeFakeRepo("0.10.0");
    const customBin = join(repoRoot, "custom-nsh");
    writeFileSync(customBin, "#!/bin/sh\n");
    chmodSync(customBin, 0o755);

    const resolved = resolvePinnedNshBinary({
      repoRoot,
      env: { ETA_NSH: customBin },
      probeVersion: () => "0.10.0",
    });
    expect(resolved).toEqual({
      binary: customBin,
      version: "0.10.0",
      source: "env",
    });
  });

  it("skips a mismatched PATH nsh and selects the pinned nshvm binary", () => {
    const { repoRoot } = makeFakeRepo("0.10.0");
    const homeDir = makeTempDir("eta-ui-snap-home-");
    const nshvmBin = join(
      homeDir,
      ".local",
      "share",
      "nshvm",
      "versions",
      "0.10.0",
      "bin",
      "nsh",
    );
    mkdirSync(join(nshvmBin, ".."), { recursive: true });
    writeFileSync(nshvmBin, "#!/bin/sh\n");
    chmodSync(nshvmBin, 0o755);

    const resolved = resolvePinnedNshBinary({
      repoRoot,
      env: {},
      homeDir,
      platform: "linux",
      which: (bin) => (bin === "nsh" ? "/usr/local/bin/nsh" : null),
      probeVersion: (bin) =>
        bin === "/usr/local/bin/nsh" ? "0.9.0" : "0.10.0",
    });
    expect(resolved).toEqual({
      binary: nshvmBin,
      version: "0.10.0",
      source: "nshvm",
    });
  });

  it("fails fast with an install hint when pinned nsh is missing", () => {
    const { repoRoot } = makeFakeRepo("0.10.0");
    const homeDir = makeTempDir("eta-ui-snap-empty-home-");

    expect(() =>
      resolvePinnedNshBinary({
        repoRoot,
        env: {},
        homeDir,
        platform: "linux",
        which: (bin) => (bin === "nsh" ? "/usr/local/bin/nsh" : null),
        probeVersion: () => "0.9.0",
      }),
    ).toThrow(/nshvm install 0\.10\.0/);
  });

  it("configures ETA_NSH, PATH, NSH_HOME, sccache, and Linux llvm-ar", () => {
    const nshBinary = "/opt/nshvm/versions/0.10.0/bin/nsh";
    const env = resolveUiSnapBuildEnv({
      nshBinary,
      env: { PATH: "/usr/bin:/bin" },
      homeDir: "/home/tester",
      platform: "linux",
      which: (bin) => (bin === "sccache" ? "/usr/bin/sccache" : null),
      listDir: (dir) => (dir === "/usr/lib" ? ["llvm-19"] : []),
      isExecutable: (path) => path === "/usr/lib/llvm-19/bin/llvm-ar",
    });

    expect(env.ETA_NSH).toBe(nshBinary);
    expect(env.PATH).toBe(
      `/opt/nshvm/versions/0.10.0/bin${delimiter}/usr/bin:/bin`,
    );
    expect(env.NSH_HOME).toBe(join("/home/tester", ".nsh"));
    expect(env.RUSTC_WRAPPER).toBe("sccache");
    expect(env.SCCACHE_DIR).toBe(join("/home/tester", ".cache", "eta-sccache"));
    expect(env.AR_wasm32_unknown_unknown).toBe("/usr/lib/llvm-19/bin/llvm-ar");

    const preserved = resolveUiSnapBuildEnv({
      nshBinary,
      env: {
        PATH: "/usr/bin",
        NSH_HOME: "/custom/nsh-home",
        RUSTC_WRAPPER: "/custom/wrapper",
        AR_wasm32_unknown_unknown: "/custom/ar",
      },
      homeDir: "/home/tester",
      platform: "linux",
      which: () => "/usr/bin/sccache",
    });
    expect(preserved.NSH_HOME).toBe("/custom/nsh-home");
    expect(preserved.RUSTC_WRAPPER).toBe("/custom/wrapper");
    expect(preserved.AR_wasm32_unknown_unknown).toBe("/custom/ar");
  });
});

describe("ui-snap incremental web bundle freshness", () => {
  it("reports missing-bundle and forced-rebuild appropriately", () => {
    const { repoRoot, webDir } = makeFakeRepo("0.10.0");

    const missing = checkWebBundleFreshness({
      repoRoot,
      webDir,
      nshVersion: "0.10.0",
    });
    expect(missing.fresh).toBe(false);
    expect(missing.reason).toBe("missing-bundle");

    writeRel(webDir, "index.html", "<html></html>\n");
    writeWebBundleStamp(webDir, {
      nshVersion: "0.10.0",
      fingerprint: missing.fingerprint,
    });

    const forced = checkWebBundleFreshness({
      repoRoot,
      webDir,
      nshVersion: "0.10.0",
      forceRebuild: true,
    });
    expect(forced.fresh).toBe(false);
    expect(forced.reason).toBe("forced-rebuild");
  });

  it("stays fresh on unchanged inputs and ignores generated vendor asset copies", () => {
    const { repoRoot, webDir } = makeFakeRepo("0.10.0");
    writeRel(webDir, "index.html", "<html></html>\n");
    const fp = computeClientBuildFingerprint(repoRoot);
    writeWebBundleStamp(webDir, {
      nshVersion: "0.10.0",
      fingerprint: fp.fingerprint,
    });

    writeRel(repoRoot, "apps/client/assets/qr-decoder.txt", "vendor-copy\n");
    writeRel(
      repoRoot,
      "apps/client/assets/artifact-pdf-renderer.txt",
      "vendor-copy\n",
    );
    writeRel(
      repoRoot,
      "apps/client/assets/artifact-pdf-module-lexer.txt",
      "vendor-copy\n",
    );

    const fresh = checkWebBundleFreshness({
      repoRoot,
      webDir,
      nshVersion: "0.10.0",
    });
    expect(fresh.fresh).toBe(true);
    expect(fresh.reason).toBe("up-to-date");
  });

  it("invalidates freshness when client sources, contracts, assets, or .nsh_version change", () => {
    const { repoRoot, webDir } = makeFakeRepo("0.10.0");
    writeRel(webDir, "index.html", "<html></html>\n");
    const baseFp = computeClientBuildFingerprint(repoRoot);
    writeWebBundleStamp(webDir, {
      nshVersion: "0.10.0",
      fingerprint: baseFp.fingerprint,
    });

    // Version change
    const versionChanged = checkWebBundleFreshness({
      repoRoot,
      webDir,
      nshVersion: "0.11.0",
    });
    expect(versionChanged.fresh).toBe(false);
    expect(versionChanged.reason).toBe("nsh-version-changed");

    // Client src change
    writeRel(repoRoot, "apps/client/src/index.ts", "export const view = 2;\n");
    const clientChanged = checkWebBundleFreshness({
      repoRoot,
      webDir,
      nshVersion: "0.10.0",
    });
    expect(clientChanged.fresh).toBe(false);
    expect(clientChanged.reason).toBe("sources-changed");

    // Re-stamp and test packages/client-contracts/src change
    writeWebBundleStamp(webDir, {
      nshVersion: "0.10.0",
      fingerprint: clientChanged.fingerprint,
    });
    writeRel(
      repoRoot,
      "packages/client-contracts/src/index.ts",
      "export const contract = 2;\n",
    );
    const contractsChanged = checkWebBundleFreshness({
      repoRoot,
      webDir,
      nshVersion: "0.10.0",
    });
    expect(contractsChanged.fresh).toBe(false);
    expect(contractsChanged.reason).toBe("sources-changed");

    // Re-stamp and test tracked asset change
    writeWebBundleStamp(webDir, {
      nshVersion: "0.10.0",
      fingerprint: contractsChanged.fingerprint,
    });
    writeRel(repoRoot, "apps/client/assets/Eta-Logo.svg", "<svg id='v2' />\n");
    const assetChanged = checkWebBundleFreshness({
      repoRoot,
      webDir,
      nshVersion: "0.10.0",
    });
    expect(assetChanged.fresh).toBe(false);
    expect(assetChanged.reason).toBe("sources-changed");
  });

  it("falls back to mtime comparison when no stamp file exists", () => {
    const { repoRoot, webDir } = makeFakeRepo("0.10.0");
    const indexPath = writeRel(webDir, "index.html", "<html></html>\n");
    const srcPath = join(repoRoot, "apps/client/src/index.ts");
    const watchedPaths = [
      join(repoRoot, ".nsh_version"),
      join(repoRoot, "apps/client/App.tsx"),
      srcPath,
      join(repoRoot, "apps/client/assets/Eta-Logo.svg"),
      join(repoRoot, "packages/client-contracts/src/index.ts"),
    ];

    const nowSec = Math.floor(Date.now() / 1000);
    for (const filePath of watchedPaths) {
      utimesSync(filePath, nowSec - 60, nowSec - 60);
    }
    utimesSync(indexPath, nowSec - 10, nowSec - 10);

    const fresh = checkWebBundleFreshness({
      repoRoot,
      webDir,
      nshVersion: "0.10.0",
    });
    expect(fresh.fresh).toBe(true);

    utimesSync(srcPath, nowSec + 60, nowSec + 60);
    const stale = checkWebBundleFreshness({
      repoRoot,
      webDir,
      nshVersion: "0.10.0",
    });
    expect(stale.fresh).toBe(false);
    expect(stale.reason).toBe("stale-mtime");
  });
});

describe("ui-snap PR screenshots Markdown merge and attach", () => {
  const sampleShots = [
    {
      file: "01-chat-1280x800-light.png",
      name: "chat-1280x800-light",
      route: "/",
      width: 1280,
      height: 800,
      theme: "light" as const,
      ui: "legacy" as const,
    },
    {
      file: "02-tasks-390x844-dark.png",
      name: "tasks#1 [dark|mobile]",
      route: "/tasks",
      width: 390,
      height: 844,
      theme: "dark" as const,
      ui: "next" as const,
    },
  ];

  it("renders a clean GFM table with sanitized alt text and relative paths", () => {
    expect(formatShotAltText(sampleShots[1]!)).toBe(
      "tasks1 (dark/mobile) — /tasks (390x844, dark, next)",
    );
    const section = renderScreenshotsMarkdownSection(sampleShots);
    expect(section).toContain(`## ${DEFAULT_PR_SECTION_TITLE}`);
    expect(section).toContain("| Capture | Viewport | Theme | UI | Preview |");
    expect(section).toContain(
      "![chat-1280x800-light — / (1280x800, light, legacy)](./01-chat-1280x800-light.png)",
    );
    expect(section).toContain(
      "![tasks1 (dark/mobile) — /tasks (390x844, dark, next)](./02-tasks-390x844-dark.png)",
    );

    const custom = renderScreenshotsMarkdownSection(
      sampleShots.slice(0, 1),
      "Visual Proof",
    );
    expect(custom.startsWith("## Visual Proof\n")).toBe(true);
  });

  it("appends cleanly when missing and replaces existing section without clobbering neighbors", () => {
    const section = renderScreenshotsMarkdownSection(sampleShots.slice(0, 1));

    expect(upsertMarkdownSection("", section)).toBe(`${section}\n`);

    const appended = upsertMarkdownSection(
      "## Summary\n\nDid a thing.\n\n## Verification\n\n- tests passed",
      section,
    );
    expect(appended).toContain("## Summary\n\nDid a thing.");
    expect(appended).toContain("## Verification\n\n- tests passed");
    expect(appended.endsWith(`${section}\n`)).toBe(true);

    const existing = [
      "## Summary",
      "",
      "Keep me.",
      "",
      "## Screenshots",
      "",
      "Old image.",
      "",
      "### Old nested note",
      "",
      "Drop me too.",
      "",
      "## Verification",
      "",
      "Keep verification too.",
    ].join("\n");
    const replaced = upsertMarkdownSection(existing, section);
    expect(replaced).toContain("## Summary\n\nKeep me.");
    expect(replaced).not.toContain("Old image.");
    expect(replaced).not.toContain("Old nested note");
    expect(replaced).toContain(section);
    expect(replaced).toContain("## Verification\n\nKeep verification too.");
  });

  it("ignores ## Screenshots headings inside fenced code blocks", () => {
    const body = [
      "## Summary",
      "",
      "```markdown",
      "## Screenshots",
      "",
      "Example snippet only.",
      "```",
      "",
      "## Verification",
      "",
      "Passed.",
    ].join("\n");
    const section = renderScreenshotsMarkdownSection(sampleShots.slice(0, 1));
    const merged = upsertMarkdownSection(body, section);
    expect(merged).toContain(
      "```markdown\n## Screenshots\n\nExample snippet only.\n```",
    );
    expect(merged).toContain("## Verification\n\nPassed.");
    expect(merged.endsWith(`${section}\n`)).toBe(true);
  });

  it("supports --dry-run without mutating the PR or leaving temp files behind", () => {
    const outDir = makeTempDir("eta-ui-snap-out-");
    const calls: string[][] = [];
    const logs: string[] = [];

    const result = attachScreenshotsToPr({
      prNumber: 1234,
      outDir,
      shots: sampleShots.slice(0, 1),
      dryRun: true,
      log: (msg) => logs.push(msg),
      execGh: (args) => {
        calls.push(args);
        return JSON.stringify({
          body: "## Summary\n\nHello.\n\n## Screenshots\n\nOld.\n\n## Verification\n\nOK.",
        });
      },
    });

    expect(result.dryRun).toBe(true);
    expect(calls).toEqual([
      ["pr", "view", "-R", DEFAULT_PR_REPO, "1234", "--json", "body"],
    ]);
    expect(result.mergedBody).toContain("## Summary\n\nHello.");
    expect(result.mergedBody).not.toContain("Old.");
    expect(result.mergedBody).toContain("## Verification\n\nOK.");
    expect(result.editArgs).toContain("--attach");
    expect(result.editArgs).toContain(
      "./01-chat-1280x800-light.png#chat-1280x800-light — / (1280x800, light, legacy)",
    );
    expect(readdirSync(outDir)).toEqual([]);
    expect(logs.some((line) => line.includes("dry-run:"))).toBe(true);

    // Offline / uncreated PR fallback in dry-run
    const offline = attachScreenshotsToPr({
      prNumber: 9999,
      outDir,
      shots: sampleShots.slice(0, 1),
      dryRun: true,
      log: () => {},
      execGh: () => {
        throw new Error("no pull requests found");
      },
    });
    expect(offline.mergedBody).toContain("## Screenshots");
    expect(readdirSync(outDir)).toEqual([]);
  });

  it("writes a temporary body file, invokes gh pr edit --attach, and cleans up afterwards", () => {
    const outDir = makeTempDir("eta-ui-snap-live-");
    const calls: Array<{ args: string[]; cwd: string }> = [];
    let bodyFileSeenDuringEdit: string | undefined;

    const result = attachScreenshotsToPr({
      prNumber: 1285,
      outDir,
      shots: sampleShots,
      log: () => {},
      execGh: (args, opts) => {
        calls.push({ args, cwd: opts.cwd });
        if (args[1] === "view") {
          return JSON.stringify({
            body: "## Summary\n\nWork.\n\n## Verification\n\nGreen.",
          });
        }
        const bodyIdx = args.indexOf("--body-file");
        const bodyPath = bodyIdx >= 0 ? args[bodyIdx + 1] : undefined;
        expect(bodyPath && existsSync(bodyPath)).toBe(true);
        bodyFileSeenDuringEdit = bodyPath;
        return "";
      },
    });

    expect(result.dryRun).toBe(false);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.cwd).toBe(outDir);
    expect(calls[1]!.args.slice(0, 5)).toEqual([
      "pr",
      "edit",
      "-R",
      DEFAULT_PR_REPO,
      "1285",
    ]);
    expect(calls[1]!.args).toContain(
      "./01-chat-1280x800-light.png#chat-1280x800-light — / (1280x800, light, legacy)",
    );
    expect(calls[1]!.args).toContain(
      "./02-tasks-390x844-dark.png#tasks1 (dark/mobile) — /tasks (390x844, dark, next)",
    );
    expect(bodyFileSeenDuringEdit && existsSync(bodyFileSeenDuringEdit)).toBe(
      false,
    );
    expect(readdirSync(outDir)).toEqual([]);
  });
});
