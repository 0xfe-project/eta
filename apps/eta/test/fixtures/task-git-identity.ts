/** Preloaded by the synthetic ACP agent: observe Git in the actual task process. */
import { execFileSync } from "node:child_process";
import { existsSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

if (existsSync(".git")) {
  const ident = (which: string) =>
    execFileSync("git", ["-c", "user.useConfigOnly=true", "var", which], {
      encoding: "utf8",
    }).trim();
  const report = join(process.env.FAKE_ACP_DIR!, "identity.json");
  writeFileSync(
    `${report}.part`,
    JSON.stringify({
      cwd: process.cwd(),
      home: process.env.HOME,
      root: process.env.ETA_DATA_DIR,
      author: ident("GIT_AUTHOR_IDENT"),
      committer: ident("GIT_COMMITTER_IDENT"),
    }),
  );
  renameSync(`${report}.part`, report);
}
