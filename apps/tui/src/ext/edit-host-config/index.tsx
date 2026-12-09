import type { DataPlace } from "@eta/client-contracts";
import type { ConnectionPhase } from "../../connection/types";
import type {
  Extension,
  ShellContext,
  SlashCommand,
} from "../../extensions/types";
import type { HostFile } from "./host-file";
import { Buffer } from "node:buffer";
import { realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { posix, win32 } from "node:path";
import process from "node:process";
import { translatorFor } from "../../i18n/messages";
import { readLive } from "../agent/live";
import { callErrorText } from "../kit/errors";
import { isHostFile } from "./host-file";
import { HostFilePicker, RemoteFileLayer } from "./layers";
import { homeOf, isLocalHost } from "./locality";
import { editHostConfigMessages } from "./messages";

export interface EditHostConfigOptions {
  /** The root the user trusts this TUI to edit on the local machine. */
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  /** Whether the connection's host runs on this computer; `isLocalHost` unless given. */
  isLocal?: (phase: ConnectionPhase) => boolean;
}

/** Where the editor (or `ssh -t`) ran, as the messages after it name the file. */
interface Opened {
  exitCode: number | null;
  program: string;
  path: string;
}

async function sameDirectory(
  paths: typeof posix,
  local: string,
  reported: string,
): Promise<boolean> {
  if (!paths.isAbsolute(reported)) return false;
  if (paths.relative(local, reported) === "") return true;
  // Don't look up a network share or device named by a forwarded Windows host.
  if (paths === win32 && /^[\\/]{2}/.test(reported)) {
    if (
      paths.relative(paths.parse(local).root, paths.parse(reported).root) !== ""
    )
      return false;
  }
  try {
    return (
      paths.relative(await realpath(local), await realpath(reported)) === ""
    );
  } catch {
    return false;
  }
}

async function openLocally(
  ctx: ShellContext,
  file: HostFile,
  options: EditHostConfigOptions,
  directory: string,
): Promise<Opened | undefined> {
  const t = translatorFor(editHostConfigMessages, ctx.locale);
  const home = homeOf(options.env, options.platform, homedir);
  const paths = options.platform === "win32" ? win32 : posix;
  const local = options.env.ETA_DATA_DIR ?? paths.join(home, ".eta");
  // Loopback may be a forwarded connection. The host must not choose a local editor path.
  if (
    !local.trim() ||
    !(await sameDirectory(paths, paths.resolve(local), directory))
  ) {
    ctx.notify(t("differentRoot", { directory }), "error");
    return undefined;
  }
  const path = paths.resolve(local, file);
  const { phase } = ctx.connection.getState();
  const temporary = "temporary" in phase && phase.temporary;
  ctx.notify(t(temporary ? "opening" : "openingResident", { path }));
  const { exitCode } = await ctx.editFile(path);
  return { exitCode, program: "editor", path };
}

async function openOverSsh(
  ctx: ShellContext,
  path: string,
  target: string,
): Promise<Opened> {
  // SSH joins the words for the remote login shell. Use one quoted POSIX word, or a
  // PowerShell command whose encoded argument survives both cmd.exe and PowerShell.
  const editor = posix.isAbsolute(path)
    ? // eslint-disable-next-line no-template-curly-in-string -- expanded by the remote shell
      ["${EDITOR:-vi}", `'${path.replaceAll("'", `'\\''`)}'`]
    : [
        "powershell.exe",
        "-NoProfile",
        "-EncodedCommand",
        Buffer.from(
          `$editor = if ($env:EDITOR) { $env:EDITOR } else { 'vi' }; & $editor '${path.replaceAll("'", "''")}'; exit $LASTEXITCODE`,
          "utf16le",
        ).toString("base64"),
      ];
  const { exitCode } = await ctx.runInteractive("ssh", [
    "-t",
    target,
    "--",
    ...editor,
  ]);
  return { exitCode, program: "ssh", path };
}

async function afterEditing(
  ctx: ShellContext,
  file: HostFile,
  opened: Opened,
): Promise<void> {
  const t = translatorFor(editHostConfigMessages, ctx.locale);
  const { exitCode, path } = opened;
  // Null: the program did not start (already reported) or was killed.
  if (exitCode === null) return;
  if (exitCode !== 0) {
    ctx.notify(
      t("exited", { program: opened.program, code: exitCode }),
      "warning",
    );
    return;
  }
  if (file === "mcp.json") {
    ctx.notify(t("mcpSaved", { path }));
    return;
  }
  if (!ctx.wire.can("providers.reload")) {
    ctx.notify(t("savedNoReload", { path }));
    return;
  }
  try {
    await ctx.wire.call("providers", "reload");
    ctx.notify(t("reloaded", { path }));
  } catch (error) {
    ctx.notify(
      t("reloadFailed", { path, error: callErrorText(error, ctx.locale) }),
      "error",
    );
  }
}

async function editHostFile(
  ctx: ShellContext,
  file: HostFile,
  options: EditHostConfigOptions,
): Promise<void> {
  const t = translatorFor(editHostConfigMessages, ctx.locale);
  const state = await readLive(ctx.wire, "data", {
    ready: (sections) => Array.isArray(sections.places),
    failure: t("unknownRoot"),
  });
  const directory = (state.places as DataPlace[]).find(
    (place) => place.key === "data",
  )?.path;
  if (!directory) throw new Error(t("unknownRoot"));
  const isLocal = options.isLocal ?? isLocalHost;
  if (isLocal(ctx.connection.getState().phase)) {
    const opened = await openLocally(ctx, file, options, directory);
    if (opened) await afterEditing(ctx, file, opened);
    return;
  }
  const target = ctx.config.ssh.target;
  const path = (posix.isAbsolute(directory) ? posix : win32).join(
    directory,
    file,
  );
  if (target === undefined || target === "") {
    ctx.openLayer((handle) => (
      <RemoteFileLayer file={file} path={path} handle={handle} />
    ));
    return;
  }
  // ssh reads an argument that starts with `-` as an option (`-oProxyCommand=…` runs a command).
  if (target.startsWith("-")) {
    ctx.notify(
      translatorFor(editHostConfigMessages, ctx.locale)("sshTargetOption", {
        target,
      }),
      "error",
    );
    return;
  }
  await afterEditing(ctx, file, await openOverSsh(ctx, path, target));
}

/** The feature, with the TUI's environment and the locality check it uses given. */
export function editHostConfigExtension(
  options: EditHostConfigOptions,
): Extension {
  const command: SlashCommand = {
    name: "edit-host-config",
    args: [
      {
        name: "file",
        required: false,
        summary: {
          en: "config.json or mcp.json; without it, a choice of the two",
          zh: "config.json 或 mcp.json；不给时从两者中选",
        },
      },
    ],
    summary: {
      en: "Edit the host's config.json or mcp.json in your editor",
      zh: "用编辑器修改 host 的 config.json 或 mcp.json",
    },
    examples: [
      {
        input: "/edit-host-config config.json",
        summary: {
          en: "Edit the host's model providers",
          zh: "修改 host 的模型 provider 设定",
        },
      },
      {
        input: "/edit-host-config mcp.json",
        summary: {
          en: "Edit the host's MCP servers",
          zh: "修改 host 的 MCP 服务器",
        },
      },
    ],
    requiredOps: [],
    run: async (ctx, argText) => {
      if (argText === "") {
        ctx.openLayer((handle) => (
          <HostFilePicker
            handle={handle}
            onPick={(file) => {
              handle.close();
              ctx.reportFailure(editHostFile(ctx, file, options));
            }}
          />
        ));
        return;
      }
      if (!isHostFile(argText)) {
        ctx.notify(
          translatorFor(editHostConfigMessages, ctx.locale)("unknownFile", {
            name: argText,
          }),
          "error",
        );
        return;
      }
      await editHostFile(ctx, argText, options);
    },
  };
  return {
    id: "edit-host-config",
    messages: editHostConfigMessages,
    commands: [command],
  };
}

export default editHostConfigExtension({
  env: process.env,
  platform: process.platform,
});
