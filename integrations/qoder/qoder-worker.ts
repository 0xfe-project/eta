import type {
  Daemon,
  McpSdkServerConfigWithInstance,
  Options,
  SDKUserMessage,
} from "@qoder-ai/qoder-agent-sdk";
import type { WorkerReply } from "./generation.ts";
import type { Completion, GenerationInput } from "./types.ts";
import { Buffer } from "node:buffer";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import {
  ProtocolVersionMismatchError,
  qodercliAuth,
  query,
  startDaemon,
  UnsupportedCliCapabilityError,
} from "@qoder-ai/qoder-agent-sdk";
import { qoderNetworkEnv, qoderProfileEnv, qoderProxy } from "./network.ts";
import { failure, qoderTurn, sdkFailure } from "./qoder-wire.ts";
import { isRecord } from "./types.ts";

const MiB = 1024 * 1024;
const MAX_INPUT = 32 * MiB;
const MAX_OUTPUT = 16 * MiB;
const MAX_STDERR = 128 * 1024;
const CLOSE_GRACE_MS = 1500;

export interface QuerySession {
  next: () => Promise<IteratorResult<unknown, unknown>>;
  close: () => unknown;
}

export interface QueryParams {
  prompt: AsyncGenerator<SDKUserMessage, void>;
  options: Options &
    Required<Pick<Options, "abortController" | "canUseTool" | "extraArgs">> & {
      mcpServers: { eta?: McpSdkServerConfigWithInstance };
    };
}

export interface RunQueryOptions {
  cwd: string;
  controller: AbortController;
  startQuery: (params: QueryParams) => QuerySession | Promise<QuerySession>;
  onRetire?: () => void;
}

function isGenerationInput(input: unknown): input is GenerationInput {
  return (
    isRecord(input) &&
    typeof input.model === "string" &&
    Array.isArray(input.messages) &&
    (input.tools === undefined || Array.isArray(input.tools)) &&
    (input.maxTokens === undefined || typeof input.maxTokens === "number")
  );
}

function safeError(error: unknown) {
  if (isRecord(error) && error.exitCode === 41) return failure("QODER_AUTH");
  if (
    error instanceof ProtocolVersionMismatchError ||
    error instanceof UnsupportedCliCapabilityError
  )
    return failure("QODER_INCOMPATIBLE");
  if (
    isRecord(error) &&
    isRecord(error.cause) &&
    (error.cause.code === "ENOENT" ||
      error.cause.code === "EACCES" ||
      error.cause.code === "ENOEXEC")
  )
    return failure("QODER_UNAVAILABLE");
  return sdkFailure(error) ?? failure(isRecord(error) ? error.code : undefined);
}

async function closedInTime(session: QuerySession) {
  const deadline = Promise.withResolvers<boolean>();
  const timer = setTimeout(deadline.resolve, CLOSE_GRACE_MS, false);
  try {
    return await Promise.race([
      Promise.resolve(session.close()).then(() => true),
      deadline.promise,
    ]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// All mutable query state belongs to this invocation, never to the warm daemon or the pool.
export async function runQuery(
  input: GenerationInput,
  { cwd, controller, startQuery, onRetire }: RunQueryOptions,
): Promise<Completion> {
  const { user, systemPrompt, declarations, receive, incompleteError } =
    qoderTurn(input);
  const mcpServers: QueryParams["options"]["mcpServers"] = {};
  if (declarations.length) {
    const instance = new McpServer(
      { name: "eta", version: "1" },
      { capabilities: { tools: {} } },
    );
    instance.server.setRequestHandler(ListToolsRequestSchema, () => ({
      tools: declarations,
    }));
    // Full schemas, deliberately no tools/call handler: only Eta executes a returned intent.
    mcpServers.eta = {
      type: "sdk",
      name: "eta",
      instance,
      tools: declarations.map(({ name }) => ({ name, alwaysLoad: true })),
    };
  }
  const options: QueryParams["options"] = {
    model: input.model,
    cwd,
    systemPrompt,
    abortController: controller,
    persistSession: false,
    maxTurns: 1,
    tools: [],
    plugins: [],
    skills: [],
    mcpServers,
    strictMcpConfig: true,
    allowedMcpServerNames: ["eta"],
    settingSources: [],
    permissionMode: "default",
    disallowedTools: ["mcp_list", "mcp_get", "mcp_call"],
    canUseTool: async () => ({
      behavior: "deny",
      message: "Only Eta executes tools.",
    }),
    settings: {
      mcp: { lazyLoad: false },
      general: { enableAutoUpdate: false },
      aiCodeTracking: { installGitCommitHook: false },
    },
    // Qoder owns its CLI transport recovery. The bridge dispatches each HTTP request only once.
    extraArgs:
      input.maxTokens === undefined
        ? {}
        : { "max-output-tokens": String(input.maxTokens) },
    onAuthExpired: () => {
      controller.abort(failure("QODER_AUTH"));
      onRetire?.();
    },
  };
  let session: QuerySession | undefined;
  const { signal } = controller;
  const interrupted = Promise.withResolvers<never>();
  const abort = () => interrupted.reject(signal.reason);
  async function readTurn() {
    session = await startQuery({
      prompt: (async function* () {
        yield user;
      })(),
      options,
    });
    let bytes = 0;
    for (;;) {
      signal.throwIfAborted();
      const { value: event, done } = await session.next();
      signal.throwIfAborted();
      if (done) throw incompleteError();
      bytes += Buffer.byteLength(JSON.stringify(event));
      if (bytes > MAX_OUTPUT) throw failure("QODER_OUTPUT_LIMIT");
      const result = receive(event);
      if (result) return result; // Never advance the SDK past a completed turn or tool intent.
    }
  }
  try {
    signal.throwIfAborted();
    signal.addEventListener("abort", abort, { once: true });
    return await Promise.race([readTurn(), interrupted.promise]);
  } catch (error) {
    throw safeError(signal.aborted ? signal.reason : error);
  } finally {
    signal.removeEventListener("abort", abort);
    controller.abort();
    // Some SDK closes stall after tool_use. Preserve the answer; never reuse an unsettled session's lane.
    if (session && !(await closedInTime(session))) onRetire?.();
  }
}

function serveWorker(command: string | undefined) {
  let daemon: Daemon | undefined;
  let active: AbortController | undefined;
  let retired = false;
  let stopping = false;
  let sends = 0;
  let stderrBytes = 0;

  function shutdown() {
    if (stopping) return;
    stopping = true;
    active?.abort(failure("ABORTED"));
    const exit = () => process.exit(1);
    if (!daemon) return exit();
    setTimeout(exit, CLOSE_GRACE_MS);
    daemon.stop().then(exit, exit);
  }
  function retire() {
    retired = true;
    if (!active && !sends) shutdown();
  }
  function daemonFailed(error: unknown) {
    retire();
    active?.abort(safeError(error));
  }
  async function openQuery({ prompt, options }: QueryParams) {
    if (!daemon) {
      try {
        if (!command || (typeof Bun !== "undefined" && !Bun.which(command)))
          throw failure("QODER_UNAVAILABLE");
        const env: Record<string, string | undefined> = {
          HOME: process.env.HOME,
          PATH: process.env.PATH,
          TMPDIR: process.cwd(),
          ...qoderProfileEnv(process.env),
          QODER_FEATURE_WORKFLOWS_DISABLE: "1",
          NO_COLOR: "1",
          TERM: "dumb",
          ...qoderNetworkEnv(process.env),
        };
        daemon = await startDaemon({
          auth: qodercliAuth(),
          pathToQoderCLIExecutable: command,
          env,
          proxy: qoderProxy(env),
          noProxy: env.NO_PROXY,
          debugFile: "", // Opt out of the SDK's default per-daemon diagnostic file.
          stderr: (chunk) => {
            stderrBytes += Buffer.byteLength(chunk);
            if (stderrBytes > MAX_STDERR) daemonFailed(failure());
          },
        });
        daemon.onFailure(daemonFailed);
      } catch (error) {
        retire();
        throw error;
      }
    }
    options.abortController.signal.throwIfAborted();
    if (daemon.state !== "ready") {
      retire();
      throw failure();
    }
    return query({ prompt, options: { ...options, daemon } });
  }
  process.once("disconnect", shutdown);
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
  process.on("message", async (message: unknown) => {
    if (
      stopping ||
      retired ||
      active ||
      !isRecord(message) ||
      typeof message.id !== "string" ||
      !message.id
    ) {
      shutdown();
      return;
    }
    const { id, input } = message;
    active = new AbortController();
    stderrBytes = 0;
    let cwd: string | undefined;
    let reply: WorkerReply;
    try {
      if (
        !isGenerationInput(input) ||
        Buffer.byteLength(JSON.stringify(input)) > MAX_INPUT
      )
        throw failure("INVALID_INPUT");
      cwd = await mkdtemp(join(process.cwd(), "turn-"));
      reply = {
        id,
        result: await runQuery(input, {
          cwd,
          controller: active,
          startQuery: openQuery,
          onRetire: retire,
        }),
      };
      if (Buffer.byteLength(JSON.stringify(reply)) > MAX_OUTPUT)
        throw failure("QODER_OUTPUT_LIMIT");
    } catch (error) {
      reply = { id, error: safeError(error).code };
      // A failed upstream call is not a dead daemon. Only the next, independent request may reuse it.
      if (
        !daemon ||
        daemon.state !== "ready" ||
        !["INVALID_INPUT", "QODER_NETWORK", "QODER_TIMEOUT"].includes(
          reply.error,
        )
      )
        retire();
    } finally {
      // A retired lane is killed as a group, then its whole private root is removed by generation.ts.
      if (cwd && !retired) {
        try {
          await rm(cwd, { recursive: true, force: true });
        } catch {
          retire();
        }
      }
    }
    if (stopping) return;
    if (retired) reply.retire = true;
    active = undefined;
    ++sends;
    try {
      if (!process.send) return shutdown();
      process.send(reply, (error) => {
        --sends;
        // If an idle daemon died while a healthy reply was being flushed, finish that write first.
        if (error || (retired && !reply.retire && !active && !sends))
          shutdown();
      });
    } catch {
      shutdown();
    }
  });
}

if (
  process.send &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
)
  serveWorker(process.argv[2]);
