import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import process from "node:process";

const release = "nsh 0.8.0 (9a8afff)";
const crate = "nsh-platform-web";
const version = "0.8.0";
// Digest of the published crate's build inputs (see copyEngine). Unlike the .crate archive
// (sha256 c218216e2aa8a271c8ef1f5a2812825e5ee5241de0f489e2ef035f6e0621327e), these
// are also available unchanged from `cargo vendor`.
const sourceHash =
  "1ab3b9e1decad31d25886a682bdea37629f7adec45dca0ccf0609835f1b5c77b";

function output(cmd: string[], cwd: string, env = process.env): string {
  const result = Bun.spawnSync(cmd, { cwd, env });
  if (result.exitCode !== 0)
    throw new Error(`${cmd[0]} failed: ${result.stderr.toString().trim()}`);
  return result.stdout.toString();
}

function copyEngine(stage: string, client: string, cargo: string): void {
  const probe = join(stage, "probe");
  mkdirSync(probe);
  writeFileSync(
    join(probe, "Cargo.toml"),
    `[package]\nname = "eta-web-source"\nversion = "0.0.0"\nedition = "2024"\n[lib]\npath = "lib.rs"\n[workspace]\n[dependencies]\n${crate} = { version = "=${version}", default-features = false }\n`,
  );
  writeFileSync(join(probe, "lib.rs"), "");
  const metadata = JSON.parse(
    output(
      [
        cargo,
        "metadata",
        "--format-version=1",
        "--filter-platform=wasm32-unknown-unknown",
        "--manifest-path",
        join(probe, "Cargo.toml"),
      ],
      client,
    ),
  ) as {
    packages: { name: string; version: string; manifest_path: string }[];
  };
  const pkg = metadata.packages.find(
    (p) => p.name === crate && p.version === version,
  );
  if (!pkg) throw new Error(`Cargo did not resolve ${crate} ${version}`);
  const src = dirname(pkg.manifest_path);
  const hash = new Bun.CryptoHasher("sha256");
  const files = [...new Bun.Glob("**/*").scanSync({ cwd: src })]
    .map((file) => file.split(sep).join("/"))
    .filter((file) => file !== "Cargo.lock" && file !== "Cargo.toml.orig")
    .sort();
  for (const file of files) {
    const bytes = readFileSync(join(src, file));
    hash
      .update(file)
      .update("\0")
      .update(Bun.CryptoHasher.hash("sha256", bytes));
    const dest = join(stage, crate, file);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, bytes);
  }
  if (hash.digest("hex") !== sourceHash)
    throw new Error(`Checksum mismatch for ${crate} ${version} from Cargo`);
  rmSync(probe, { recursive: true });
}

// NSH normally finds these immutable installs in NSH_HOME/nshms. Seed only the versions
// named in the app's lock; NSH installs missing modules in this private home itself.
function seedModules(client: string, home: string, lock: string): void {
  const installed = resolve(
    client,
    process.env.NSH_HOME || join(homedir(), ".nsh"),
    "nshms",
  );
  const { packages } = JSON.parse(lock) as { packages: { dir?: string }[] };
  for (const { dir } of packages) {
    if (!dir) continue; // local module
    if (isAbsolute(dir) || dir.split(/[/\\]/).includes(".."))
      throw new Error(`Invalid module directory in nsh.lock: ${dir}`);
    const src = join(installed, dir);
    const dest = join(home, "nshms", dir);
    if (existsSync(dest) || !existsSync(src)) continue;
    const parent = dirname(dest);
    mkdirSync(parent, { recursive: true });
    const pending = mkdtempSync(join(parent, ".seed-"));
    try {
      cpSync(src, pending, { recursive: true });
      if (!existsSync(dest)) {
        try {
          renameSync(pending, dest);
        } catch (error) {
          if (!existsSync(dest)) throw error;
        }
      }
    } finally {
      rmSync(pending, { recursive: true, force: true });
    }
  }
}

export function prepareWebTextEngine(
  client: string,
  nsh: string,
): NodeJS.ProcessEnv {
  const actual = output([nsh, "--version"], client).trim();
  if (actual !== release)
    throw new Error(`Eta's Web backport requires ${release}; found ${actual}`);

  const patch = join(import.meta.dir, "nsh-web-caret.patch");
  const launcher = join(import.meta.dir, "nsh-web-caret-cargo.rs");
  const lock = readFileSync(join(client, "nsh.lock"), "utf8");
  const key = new Bun.CryptoHasher("sha256")
    .update(readFileSync(import.meta.path))
    .update(readFileSync(patch))
    .update(readFileSync(launcher))
    .update(lock)
    .update(process.platform)
    .update(process.arch)
    .digest("hex");
  const build = `web-text-${key.slice(0, 16)}`;
  const generated = join(client, ".nsh");
  const dest = join(generated, build);
  const exe = process.platform === "win32" ? "web-cargo.exe" : "web-cargo";
  const cargo = process.env.CARGO || "cargo";
  if (!existsSync(join(dest, exe))) {
    mkdirSync(generated, { recursive: true });
    const stage = mkdtempSync(join(generated, "web-text-build-"));
    try {
      copyEngine(stage, client, cargo);
      output(["git", "apply", "--no-index", "-p3", patch], join(stage, crate), {
        ...process.env,
        GIT_CEILING_DIRECTORIES: stage,
      });
      mkdirSync(join(stage, "config"));
      writeFileSync(
        join(stage, "config", "web.toml"),
        `[patch.crates-io]\n${crate} = { path = "${crate}" }\n`,
      );
      output(
        [
          process.env.RUSTC || "rustc",
          "--crate-name",
          "eta_web_cargo",
          launcher,
          "-o",
          join(stage, exe),
        ],
        client,
        { ...process.env, ETA_WEB_SDK: version },
      );
      try {
        renameSync(stage, dest);
      } catch (error) {
        if (!existsSync(join(dest, exe))) throw error;
      }
    } finally {
      rmSync(stage, { recursive: true, force: true });
    }
  }
  const home = join(dest, "nsh");
  seedModules(client, home, lock);
  const sharedTarget = process.env.CARGO_TARGET_DIR;
  return {
    ...process.env,
    ETA_WEB_CARGO: cargo,
    CARGO: join(dest, exe),
    NSH_HOME: home,
    CARGO_TARGET_DIR: sharedTarget
      ? resolve(
          client,
          sharedTarget,
          `${build}-${Bun.CryptoHasher.hash("sha256", client, "hex").slice(0, 12)}`,
        )
      : join(client, "target", build),
  };
}
