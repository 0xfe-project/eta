/**
 * Where a Windows host finds `node-pty`, which runs a terminal's shell in ConPTY.
 *
 * Run from source it is in `node_modules`. A compiled host has none: `apps/eta/scripts/embed.ts`
 * puts the package in the executable (its `lib` and this platform's prebuilt addons), and it is
 * unpacked under the data directory, laid out as it was, the first time a terminal opens there.
 * The addon finds its `.node` files and its worker by paths relative to its own files, which is
 * why it is the whole package and not the addon alone.
 */
import type { NodePtySpawn, WindowsPtyLoader } from "@eta/daemon";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { nodeModulesPty } from "@eta/daemon";
import { embeddedFiles, unpack } from "../resources";

export function windowsPty(dataDir: string): WindowsPtyLoader {
  let loading: Promise<NodePtySpawn> | undefined;
  return () => {
    const files = embeddedFiles("pty");
    if (files === undefined) return nodeModulesPty();
    loading ??= (async () => {
      const names = Object.keys(files);
      if (!names.includes("package.json"))
        throw new Error("this build has no terminal for Windows");
      const paths = await Promise.all(
        names.map((file) => unpack(dataDir, `pty/${file}`)),
      );
      const root = dirname(paths[names.indexOf("package.json")]!);
      return (
        createRequire(join(root, "package.json"))(
          join(root, "lib", "index.js"),
        ) as { spawn: NodePtySpawn }
      ).spawn;
    })().catch((error: unknown) => {
      loading = undefined;
      throw error;
    });
    return loading;
  };
}
