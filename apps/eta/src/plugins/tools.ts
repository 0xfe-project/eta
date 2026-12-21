import type { PluginAgentLevel, PluginValue } from "@eta/client-contracts";
import type { SessionMeta } from "@eta/server";
import type { SshTransport } from "@eta/ssh";
import type { McpService } from "../mcp/service";
import type { SessionHooks } from "../session-hooks";
import type { Plugins } from "./service";
import { Buffer } from "node:buffer";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, resolve, sep } from "node:path";
import { defineTool, text, toKernelTool, toolError } from "@eta/harness";
import { redactText } from "@eta/server";
import { shellQuote } from "@eta/ssh";
import { Type } from "typebox";
import { stripDisableModelInvocation } from "./service";

/**
 * `get_plugin_config`: how an agent reads what the user configured for a plugin it has enabled.
 *
 * What comes back for a field depends on its level, and the rule that matters is what stays out:
 * a `none` or `file` value is never in the result, because a tool result is what the model reads
 * and the journal keeps. `file` writes the value on the machine the session runs on and returns the
 * path. Every read of a secret is audited, without the value.
 */

/** How long a `file` value lasts; the next read on that machine sweeps older ones too. */
const FILE_TTL_MINUTES = 60;
const FILE_PREFIX = "eta-plugin-";

/** Fresh private directory, file 0600, value on stdin so it is not in any process's arguments. */
const writeScript = `umask 077
base="\${TMPDIR:-/tmp}"
case "$(uname -s)" in
  # MSYS2 \`find\` stats + queries SIDs on every entry in shared Windows %TEMP%; skip that scan there.
  MINGW*|MSYS*|CYGWIN*) ;;
  *) find "$base" -maxdepth 1 -name '${FILE_PREFIX}*' -type d -user "$(id -u)" -mmin +${FILE_TTL_MINUTES} -exec rm -rf {} + 2>/dev/null ;;
esac
dir=$(mktemp -d "$base/${FILE_PREFIX}XXXXXX") || exit 1
cat > "$dir/value" || exit 1
if command -v cygpath >/dev/null 2>&1; then
  # On Windows/MSYS2, /tmp is virtual to the shell; emit a Windows drive path callers outside sh can open.
  cygpath -m "$dir/value" | tr -d '\\r\\n'
else
  printf '%s' "$dir/value"
fi`;

async function writeValueFile(
  transport: SshTransport,
  value: string,
): Promise<string> {
  const result = await transport.run(writeScript, {
    input: Buffer.from(value, "utf8"),
    timeoutMs: 15_000,
  });
  if (result.code !== 0 || result.stdout === "")
    throw new Error(result.stderr.trim() || "the file could not be written");
  const path = result.stdout.trim();
  const dir = path.replace(/[\\/][^\\/]+$/, "");
  // Gone within the hour even if nothing else reads a value on that machine.
  setTimeout(
    () => {
      void transport.run(`rm -rf ${shellQuote(dir)}`).catch(() => undefined);
    },
    FILE_TTL_MINUTES * 60 * 1000,
  ).unref();
  return path;
}

type FieldResult =
  | { level: "read" | "value"; value: PluginValue | null }
  | { level: "file"; path: string; expiresInMinutes: number }
  | { level: "file" | "value" | "read"; error: string }
  | { level: "none"; readable: false; note: string };

const NOT_READABLE =
  "Not readable. The plugin's own MCP server already receives this value; use its tools.";

const MAX_SKILL_FILE_BYTES = 1024 * 1024;
const MAX_SUMMARY_LENGTH = 160;

interface EtaPluginIndexSkill {
  name: string;
  description: string;
  plugin: string;
}

interface EtaPluginIndexServer {
  name: string;
  plugin: string;
}

function compactSummary(description: string): string {
  const flat = description.replace(/\s+/gu, " ").trim();
  if (flat.length <= MAX_SUMMARY_LENGTH) return flat;
  return `${flat.slice(0, MAX_SUMMARY_LENGTH - 1)}…`;
}

function formatEtaPluginDescription(index: {
  skills: readonly EtaPluginIndexSkill[];
  servers: readonly EtaPluginIndexServer[];
}): string {
  const lines = [
    "Access Eta-managed plugins on demand (`list`, `read_skill`, `list_tools`, `call_tool`). If a skill below matches the task, call `read_skill` directly without calling `list` first. Plugin credentials remain on the Host.",
    "",
    "Skills:",
    ...(index.skills.length === 0
      ? ["- none"]
      : index.skills.map(
          (skill) => `- ${skill.name}: ${compactSummary(skill.description)}`,
        )),
    "",
    "MCP servers:",
    ...(index.servers.length === 0
      ? ["- none"]
      : index.servers.map((server) => `- ${server.name} (${server.plugin})`)),
  ];
  return lines.join("\n");
}

function isValidSkillName(name: string): boolean {
  return (
    name !== "" &&
    name !== "." &&
    name !== ".." &&
    !name.includes("/") &&
    !name.includes("\\") &&
    !name.includes("\0") &&
    !name.includes("..")
  );
}

function resolveContainedSkillFile(
  skillFilePath: string,
  requestedPath: string | undefined,
):
  | { ok: true; realPath: string; isSkillMd: boolean }
  | { ok: false; error: string } {
  const raw =
    requestedPath === undefined || requestedPath.trim() === ""
      ? "SKILL.md"
      : requestedPath.trim();
  if (
    raw.includes("\0") ||
    isAbsolute(raw) ||
    raw.startsWith("/") ||
    raw.startsWith("\\") ||
    /^[a-zA-Z]:/u.test(raw)
  ) {
    return {
      ok: false,
      error:
        "Invalid skill file path: must be a relative path inside the skill directory.",
    };
  }
  const segments = raw.split(/[\\/]+/u);
  if (
    segments.some(
      (segment) => segment === "" || segment === "." || segment === "..",
    )
  ) {
    return {
      ok: false,
      error:
        "Invalid skill file path: path traversal and dot segments are not allowed.",
    };
  }
  const isDeclaredSkillMd = basename(skillFilePath) === "SKILL.md";
  const isSkillMd = segments.length === 1 && segments[0] === "SKILL.md";
  if (!isDeclaredSkillMd) {
    if (!isSkillMd) {
      return {
        ok: false,
        error:
          "This skill override is a single file and only supports reading `SKILL.md`.",
      };
    }
    let realPath: string;
    try {
      realPath = realpathSync(skillFilePath);
    } catch {
      return { ok: false, error: "Skill file not found." };
    }
    const stats = statSync(realPath);
    if (!stats.isFile() || stats.size > MAX_SKILL_FILE_BYTES) {
      return {
        ok: false,
        error: "Skill file is unreadable or exceeds the 1 MiB limit.",
      };
    }
    return { ok: true, realPath, isSkillMd: true };
  }
  const skillDir = resolve(dirname(skillFilePath));
  const candidate = resolve(skillDir, ...segments);
  if (candidate === skillDir || !candidate.startsWith(`${skillDir}${sep}`)) {
    return {
      ok: false,
      error: "Invalid skill file path: escapes the skill directory.",
    };
  }
  let realSkillDir: string;
  let realCandidate: string;
  try {
    realSkillDir = realpathSync(skillDir);
    realCandidate = realpathSync(candidate);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return {
        ok: false,
        error: `File not found inside skill: ${segments.join("/")}`,
      };
    }
    return { ok: false, error: "Skill file could not be resolved." };
  }
  if (
    realCandidate === realSkillDir ||
    !realCandidate.startsWith(`${realSkillDir}${sep}`)
  ) {
    return {
      ok: false,
      error: "Invalid skill file path: symlink escapes the skill directory.",
    };
  }
  const stats = statSync(realCandidate);
  if (!stats.isFile()) {
    return { ok: false, error: `Not a file: ${segments.join("/")}` };
  }
  if (stats.size > MAX_SKILL_FILE_BYTES) {
    return { ok: false, error: "Skill file exceeds the 1 MiB limit." };
  }
  return { ok: true, realPath: realCandidate, isSkillMd };
}

function createEtaPluginTool(deps: {
  plugins: Plugins;
  mcp?: McpService | undefined;
  meta: SessionMeta;
}) {
  const { plugins, mcp, meta } = deps;
  const { agentId } = meta;
  const scrub = (value: string): string =>
    redactText(value, plugins.etaPluginRedactionsFor(agentId));

  const buildAsyncIndex = async () => {
    const skills = await plugins.etaPluginSkillsFor(meta);
    return {
      skills: skills
        .filter((skill) => !skill.disableModelInvocation)
        .map(({ name, description, plugin }) => ({
          name,
          description,
          plugin,
        })),
      servers: plugins.etaPluginServerSummariesFor(agentId),
    };
  };

  let currentDescription = formatEtaPluginDescription(
    plugins.etaPluginSyncSnapshotFor(meta),
  );

  const openScope = () => {
    if (mcp === undefined || agentId === undefined) return undefined;
    return mcp.host.manager.scope({
      owner: agentId,
      sources: plugins.pluginMcpSourcesFor(agentId),
      ...(plugins.machineScopeFor(meta) === "remote" ? {} : { cwd: meta.cwd }),
    });
  };

  const tool = defineTool({
    name: "eta_plugin",
    label: "Eta Plugins",
    description: currentDescription,
    parameters: Type.Object({
      action: Type.Union([
        Type.Literal("list"),
        Type.Literal("read_skill"),
        Type.Literal("list_tools"),
        Type.Literal("call_tool"),
      ]),
      skill: Type.Optional(
        Type.String({ description: "Skill name for `read_skill`." }),
      ),
      path: Type.Optional(
        Type.String({
          description:
            "Relative file path inside the skill directory for `read_skill` (defaults to `SKILL.md`).",
        }),
      ),
      server: Type.Optional(
        Type.String({
          description: "Plugin MCP server name for `list_tools` / `call_tool`.",
        }),
      ),
      tool: Type.Optional(
        Type.String({ description: "Tool name for `call_tool`." }),
      ),
      arguments: Type.Optional(
        Type.Record(Type.String(), Type.Unknown(), {
          description: "Tool arguments object for `call_tool`.",
        }),
      ),
    }),
    async execute(args, ctx) {
      if (args.action === "list") {
        const index = await buildAsyncIndex();
        const pluginNames = [
          ...new Set([
            ...index.skills.map((skill) => skill.plugin),
            ...index.servers.map((server) => server.plugin),
          ]),
        ].sort();
        return text(
          scrub(
            JSON.stringify(
              {
                plugins: pluginNames,
                skills: index.skills,
                servers: index.servers,
              },
              null,
              2,
            ),
          ),
        );
      }

      if (args.action === "read_skill") {
        const name = args.skill?.trim() ?? "";
        if (!isValidSkillName(name)) {
          return toolError("Invalid or missing `skill` name.");
        }
        const skills = await plugins.etaPluginSkillsFor(meta);
        const found = skills.find(
          (skill) => skill.name === name && !skill.disableModelInvocation,
        );
        if (found === undefined) {
          const available = skills
            .filter((skill) => !skill.disableModelInvocation)
            .map((skill) => skill.name)
            .join(", ");
          return toolError(
            `Unknown skill "${name}". Available: ${available || "none"}.`,
          );
        }
        const resolved = resolveContainedSkillFile(found.filePath, args.path);
        if (!resolved.ok) return toolError(resolved.error);
        let content: string;
        try {
          content = readFileSync(resolved.realPath, "utf8");
        } catch {
          return toolError("Failed to read skill file.");
        }
        if (
          resolved.isSkillMd &&
          found.builtin &&
          found.rawDisableModelInvocation
        ) {
          content = stripDisableModelInvocation(content);
        }
        return text(scrub(content));
      }

      if (args.action === "list_tools" || args.action === "call_tool") {
        const server = args.server?.trim() ?? "";
        if (server === "") {
          return toolError(`Missing \`server\` for \`${args.action}\`.`);
        }
        const scope = openScope();
        if (scope === undefined) {
          return toolError("Host MCP proxy is unavailable for this session.");
        }
        try {
          if (scope.definition(server) === undefined) {
            const available = scope
              .servers()
              .map((entry) => entry.name)
              .join(", ");
            return toolError(
              `Unknown plugin MCP server "${server}". Available: ${available || "none"}.`,
            );
          }
          const outcome = await scope.toolsOrConnect(server, ctx.call.signal);
          if (!outcome.ok) {
            return toolError(scrub(outcome.message));
          }
          if (args.action === "list_tools") {
            return text(
              scrub(
                JSON.stringify(
                  {
                    server,
                    tools: outcome.tools.map((entry) => ({
                      name: entry.name,
                      description: entry.description,
                      ...(entry.inputSchema === undefined
                        ? {}
                        : { inputSchema: entry.inputSchema }),
                    })),
                  },
                  null,
                  2,
                ),
              ),
            );
          }
          const toolName = args.tool?.trim() ?? "";
          if (toolName === "") {
            return toolError("Missing `tool` for `call_tool`.");
          }
          const toolMeta = outcome.tools.find(
            (entry) => entry.name === toolName,
          );
          if (toolMeta === undefined) {
            const available = outcome.tools
              .map((entry) => entry.name)
              .join(", ");
            return toolError(
              `Unknown tool "${toolName}" on server "${server}". Available: ${available || "none"}.`,
            );
          }
          const result = await scope.callTool(
            server,
            toolMeta,
            args.arguments ?? {},
            { signal: ctx.call.signal, toolCallId: ctx.call.toolCallId },
          );
          return {
            content: result.content.map((block) =>
              block.type === "text"
                ? { type: "text" as const, text: scrub(block.text) }
                : block,
            ),
            ...(result.isError === true ? { isError: true } : {}),
            details: {},
          };
        } finally {
          scope.dispose();
        }
      }

      return toolError("Unsupported `eta_plugin` action.");
    },
  });

  const kernelTool = Object.assign(
    toKernelTool(tool, () => undefined),
    {
      refresh: async () => {
        currentDescription = formatEtaPluginDescription(
          await buildAsyncIndex(),
        );
      },
    },
  );
  Object.defineProperty(kernelTool, "description", {
    get: () => currentDescription,
    enumerable: true,
    configurable: true,
  });
  return kernelTool;
}

export function pluginSessionAttach(): NonNullable<
  SessionHooks["sessionAttach"]
> {
  return async ({ session }) => {
    const tool = session.kernel.tools?.get("eta_plugin") as
      | { refresh?: () => Promise<void> }
      | undefined;
    await tool?.refresh?.();
  };
}

export function pluginSessionTools(deps: {
  plugins: Plugins;
  /** A way to run a script on the machine a session runs on. */
  transportOf: (meta: SessionMeta) => SshTransport;
  /** Host MCP service for proxying Tier-2 `eta_plugin` `list_tools` / `call_tool`. */
  mcp?: McpService | undefined;
}): NonNullable<SessionHooks["sessionTools"]> {
  return ({ meta }) => {
    const tier2Tools =
      deps.plugins.deliveryTierFor(meta) === "tier2"
        ? [createEtaPluginTool({ plugins: deps.plugins, mcp: deps.mcp, meta })]
        : [];
    const { agentId } = meta;
    if (agentId === undefined) return tier2Tools;
    const read = async (
      plugin: string,
      level: PluginAgentLevel,
      name: string,
      value: PluginValue | undefined,
    ): Promise<FieldResult> => {
      if (level === "none")
        return { level, readable: false, note: NOT_READABLE };
      if (level === "read") return { level, value: value ?? null };
      if (typeof value !== "string")
        return { level, error: "This field has no value." };
      const audit = (): void =>
        deps.plugins.audited({
          sessionId: meta.id,
          agentId,
          plugin,
          field: name,
          level,
        });
      if (level === "value") {
        audit();
        return { level, value };
      }
      try {
        const path = await writeValueFile(deps.transportOf(meta), value);
        audit();
        return { level, path, expiresInMinutes: FILE_TTL_MINUTES };
      } catch (error) {
        return {
          level,
          error: `Could not write the file on this machine: ${error instanceof Error ? error.message : String(error)}`,
        };
      }
    };
    const tool = defineTool({
      name: "get_plugin_config",
      label: "Plugin configuration",
      description:
        "Read what the user configured for a plugin you have enabled; never print or repeat a secret it gives you. A field set to `read` or `value` returns its value; `file` returns the path of a private temporary file holding it, so a script can use it without the value entering the conversation; `none` is not readable, because only the plugin's own MCP server receives it.",
      parameters: Type.Object({
        plugin: Type.String({ description: "The plugin's name." }),
        fields: Type.Optional(
          Type.Array(Type.String(), {
            description: "The fields to read; every field when left out.",
          }),
        ),
      }),
      async execute(args) {
        const readable = deps.plugins.readable(agentId, args.plugin);
        if (readable === undefined)
          return toolError(
            `Plugin ${args.plugin} is not enabled for this agent, or needs configuring first. Enabled: ${
              deps.plugins
                .active(agentId)
                .filter((entry) => entry.source.kind !== "built-in")
                .map((entry) => entry.name)
                .join(", ") || "none"
            }.`,
          );
        const wanted =
          args.fields ?? readable.fields.map(({ field }) => field.name);
        const fields: Record<string, FieldResult | { error: string }> = {};
        for (const name of wanted) {
          const found = readable.fields.find(
            ({ field }) => field.name === name,
          );
          fields[name] =
            found === undefined
              ? { error: "No such field." }
              : await read(args.plugin, found.level, name, found.value);
        }
        return text(JSON.stringify({ plugin: args.plugin, fields }, null, 2));
      },
    });
    const listToolkits = defineTool({
      name: "list_toolkits",
      label: "Composio toolkits",
      description:
        "List the Composio toolkits you have enabled: each one's slug, display name, and whether its connection is ready (`null` when eta does not know yet). Use the slugs when you ask Composio's tools to search or connect a toolkit. This reads eta's own state; it does not call Composio.",
      parameters: Type.Object({}),
      execute() {
        return text(
          JSON.stringify(
            { toolkits: deps.plugins.toolkitsOf(agentId) },
            null,
            2,
          ),
        );
      },
    });
    // Offered only to an agent that has a Composio toolkit when the session opens; what it
    // answers is read when it is called.
    return [
      toKernelTool(tool, () => undefined),
      ...(deps.plugins.toolkitsOf(agentId).length > 0
        ? [toKernelTool(listToolkits, () => undefined)]
        : []),
      ...tier2Tools,
    ];
  };
}
