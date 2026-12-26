import type { Registry } from "./registry";
import type { ShellContext } from "./types";
import { missingOps } from "../connection/ops";
import { neverSent, wireErrorOf } from "../connection/wire";
import { defineMessages, translatorFor } from "../i18n/messages";
import { decisionGuard } from "../ui/decision-guard";

export const commandLineMessages = defineMessages({
  en: {
    unknown: "Unknown command /{name}",
    tooOld: "This host is too old for /{name} (missing {ops})",
    failed: "/{name} failed: {error}",
    offline: "No connection to the host: /{name} was not done",
    unanswered:
      "No answer from the host: /{name} may or may not have been done",
  },
  zh: {
    unknown: "未知命令 /{name}",
    tooOld: "host 版本太旧，不支持 /{name}（缺 {ops}）",
    failed: "/{name} 出错：{error}",
    offline: "没有连上 host，/{name} 没做",
    unanswered: "host 没有回应，/{name} 不知道有没有做成",
  },
});

/** Splits `/name rest` into the name and the trimmed rest; undefined when the text does not start with `/`. */
export function parseCommandLine(
  text: string,
): { name: string; argText: string } | undefined {
  if (!text.startsWith("/")) return undefined;
  const body = text.slice(1);
  const space = body.search(/\s/);
  if (space === -1) return { name: body, argText: "" };
  return { name: body.slice(0, space), argText: body.slice(space).trim() };
}

/**
 * Runs a typed command line. An unknown command, one the host lacks an op for, and one whose
 * `run` throws are reported in the status area; none of them throws to the caller.
 */
export async function runCommandLine(
  line: string,
  registry: Pick<Registry, "command">,
  ctx: ShellContext,
): Promise<boolean> {
  const parsed = parseCommandLine(line);
  if (!parsed) return true;
  const t = translatorFor(commandLineMessages, ctx.locale);
  const command = registry.command(parsed.name);
  if (!command) {
    ctx.notify(t("unknown", { name: parsed.name }), "error");
    return true;
  }
  const { ops, status } = ctx.wire.store.getState();
  const missing = missingOps(ops, command.requiredOps);
  if (missing.length > 0) {
    ctx.notify(
      t("tooOld", { name: command.name, ops: missing.join(", ") }),
      "error",
    );
    return true;
  }
  const notDone = () => {
    ctx.notify(t("offline", { name: command.name }), "warning");
    return false;
  };
  if (status !== "open" && command.requiredOps.length > 0) return notDone();
  decisionGuard(ctx.tui).navigated();
  try {
    await command.run(ctx, parsed.argText);
  } catch (error) {
    if (neverSent(error)) return notDone();
    const code = wireErrorOf(error)?.code;
    if (code === "disconnected" || code === "timeout") {
      ctx.notify(t("unanswered", { name: command.name }), "warning");
      return true;
    }
    const message = error instanceof Error ? error.message : String(error);
    ctx.notify(t("failed", { name: command.name, error: message }), "error");
  }
  return true;
}
