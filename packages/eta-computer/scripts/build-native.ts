import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const PACKAGE_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const SOURCE_DIR = path.join(PACKAGE_ROOT, "native", "child-session");
const OUT_DIR = path.join(PACKAGE_ROOT, "out", "native");
const BUILD_DIR = path.join(OUT_DIR, "build");
const OUT_EXE = path.join(OUT_DIR, "eta-child-session-host.exe");

const SOURCES = ["main.cpp", "rdp_host.cpp", "session_agent.cpp"];
const LIBS = [
  "user32.lib",
  "gdi32.lib",
  "ole32.lib",
  "oleaut32.lib",
  "advapi32.lib",
  "dwmapi.lib",
  "d3d11.lib",
  "dxgi.lib",
  "windowscodecs.lib",
  "wtsapi32.lib",
  "taskschd.lib",
  "uuid.lib",
];

function findVcvars64(): string | undefined {
  const candidates: string[] = [];
  const pf86 = process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)";
  const vswhere = path.join(
    pf86,
    "Microsoft Visual Studio",
    "Installer",
    "vswhere.exe",
  );

  if (fs.existsSync(vswhere)) {
    try {
      const installs = execFileSync(
        vswhere,
        [
          "-all",
          "-products",
          "*",
          "-requires",
          "Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
          "-property",
          "installationPath",
        ],
        { encoding: "utf8", windowsHide: true },
      )
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);

      for (const installPath of installs) {
        candidates.push(
          path.join(installPath, "VC", "Auxiliary", "Build", "vcvars64.bat"),
        );
      }
    } catch {
      // Fall through to common static paths.
    }
  }

  for (const year of ["2022", "2019"]) {
    for (const edition of [
      "Community",
      "Professional",
      "Enterprise",
      "BuildTools",
    ]) {
      candidates.push(
        `C:\\Program Files\\Microsoft Visual Studio\\${year}\\${edition}\\VC\\Auxiliary\\Build\\vcvars64.bat`,
        `C:\\Program Files (x86)\\Microsoft Visual Studio\\${year}\\${edition}\\VC\\Auxiliary\\Build\\vcvars64.bat`,
      );
    }
  }

  return candidates.find((p) => fs.existsSync(p));
}

function hasClOnPath(): boolean {
  const rawPath = process.env.PATH ?? process.env.Path ?? "";
  return rawPath
    .split(path.delimiter)
    .map((dir) => dir.trim())
    .filter(Boolean)
    .some((dir) => fs.existsSync(path.join(dir, "cl.exe")));
}

function quoteCmd(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function main(): void {
  const optional = process.argv.includes("--optional");

  if (process.platform !== "win32") {
    if (optional) {
      console.log(
        "[eta-computer] Skipping Windows native Child Session build on non-win32.",
      );
      return;
    }
    console.error(
      "[eta-computer] Native Child Session host can only be built on Windows.",
    );
    process.exit(1);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.mkdirSync(BUILD_DIR, { recursive: true });

  const system32 = path.join(
    process.env.SystemRoot ?? "C:\\Windows",
    "System32",
  );
  const srcPaths = SOURCES.map((s) => quoteCmd(path.join(SOURCE_DIR, s))).join(
    " ",
  );
  const clCmd = [
    "cl.exe",
    "/nologo",
    "/O2",
    "/EHsc",
    "/W4",
    "/utf-8",
    "/std:c++20",
    "/DUNICODE",
    "/D_UNICODE",
    `/I${quoteCmd(SOURCE_DIR)}`,
    `/I${quoteCmd(system32)}`,
    "/Fo.\\",
    `/Fd${quoteCmd(path.join(BUILD_DIR, "eta-child-session-host.pdb"))}`,
    `/Fe${quoteCmd(OUT_EXE)}`,
    srcPaths,
    "/link",
    "/SUBSYSTEM:CONSOLE",
    ...LIBS,
  ].join(" ");

  const vcvars = hasClOnPath() ? undefined : findVcvars64();
  if (!hasClOnPath() && !vcvars) {
    const msg =
      "[eta-computer] Could not find MSVC cl.exe or Visual Studio vcvars64.bat.";
    if (optional) {
      console.warn(`${msg} Skipping optional native build.`);
      return;
    }
    console.error(msg);
    process.exit(1);
  }

  const batchLines = [
    "@echo off",
    "setlocal",
    ...(vcvars
      ? [`call ${quoteCmd(vcvars)} >nul`, "if errorlevel 1 exit /b 1"]
      : []),
    `cd /d ${quoteCmd(BUILD_DIR)}`,
    clCmd,
    "exit /b %errorlevel%",
  ];
  const batchFile = path.join(BUILD_DIR, "build-native.cmd");
  fs.writeFileSync(batchFile, `${batchLines.join("\r\n")}\r\n`, "utf8");

  const result = spawnSync("cmd.exe", ["/d", "/c", batchFile], {
    stdio: "inherit",
    windowsHide: true,
  });

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }

  console.log(`[eta-computer] Built native Child Session host: ${OUT_EXE}`);
}

main();
