import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it("links the Web patch even when NSH supplies its own post-subcommand Cargo config", () => {
  const cwd = mkdtempSync(join(tmpdir(), "Eta Web 甲-"));
  const cargo = process.env.CARGO || "cargo";
  const env = {
    ...process.env,
    CARGO_HOME: join(cwd, "cargo-home"),
    CARGO_NET_OFFLINE: "true",
    CARGO_TARGET_DIR: join(cwd, "target"),
    ETA_WEB_CARGO: cargo,
    ETA_WEB_SDK: "0.8.0",
  };
  const put = (file: string, text: string) => {
    const path = join(cwd, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  };
  try {
    put(
      ".cargo/config.toml",
      '[source.crates-io]\nreplace-with="test"\n[source.test]\ndirectory="vendor"\n',
    );
    put(
      "config/web.toml",
      '[patch.crates-io]\nnsh-platform-web={path="patched"}\n',
    );
    put(
      "Cargo.toml",
      '[package]\nname="app"\nversion="0.0.0"\nedition="2024"\n[dependencies]\nnsh-platform-web="=0.8.0"\n',
    );
    put(
      "src/main.rs",
      'fn main() { println!("{} {}", nsh_platform_web::LABEL, std::env::args().nth(1).unwrap()); }',
    );
    for (const dir of ["vendor/nsh-platform-web", "patched"]) {
      put(
        `${dir}/Cargo.toml`,
        '[package]\nname="nsh-platform-web"\nversion="0.8.0"\nedition="2024"\n',
      );
      put(`${dir}/src/lib.rs`, `pub const LABEL: &str = "${dir}";`);
    }
    put(
      "vendor/nsh-platform-web/.cargo-checksum.json",
      '{"files":{},"package":null}',
    );
    const launcher = join(
      cwd,
      process.platform === "win32" ? "cargo-web.exe" : "cargo-web",
    );
    const source = fileURLToPath(
      new URL("../nsh-web-caret-cargo.rs", import.meta.url),
    );
    execFileSync(process.env.RUSTC || "rustc", [source, "-o", launcher], {
      cwd,
      env,
    });
    const args = [
      "run",
      "--quiet",
      "--config",
      'target.wasm32-unknown-unknown.rustflags=["--cfg", "getrandom_backend=\\\"custom\\\""]',
      "--",
      "argument with spaces",
    ];
    expect(
      execFileSync(cargo, args, { cwd, env, encoding: "utf8" }).trim(),
    ).toBe("vendor/nsh-platform-web argument with spaces");
    expect(
      execFileSync(launcher, args, { cwd, env, encoding: "utf8" }).trim(),
    ).toBe("patched argument with spaces");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 60_000);
