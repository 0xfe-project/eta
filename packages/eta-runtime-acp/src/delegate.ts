/**
 * An ACP agent taking an eta session's runs.
 *
 * One eta session is one agent process and one ACP session in it, started at the first run and
 * kept until the session closes. A run is one `session/prompt` after another: the run's opening,
 * then whatever was queued while the agent answered. The protocol has one prompt at a time and no
 * way to add to a turn in flight, so an input that arrives mid-turn waits for the turn's end.
 *
 * - Opening: `session/resume` where the agent has it and this session has run before,
 *   `session/load` (its replay dropped: the journal already has it) where it has only that,
 *   `session/new` otherwise, and whenever the agent no longer has the old one.
 * - A process that died is noticed at the next run, which starts another and picks the session up
 *   again the same way.
 * - An idle agent's process can be let go (`release`) the same way, where the agent can pick its
 *   session up again: one that can do neither `session/resume` nor `session/load` is never let go,
 *   since a new session would not know the conversation.
 * - Cancelling is `session/cancel`; the agent answers the prompt as `cancelled`. One that does
 *   not, in time, loses its process.
 * - The host's tools reach the agent as an MCP server on this machine (`eta`): directly over HTTP
 *   where the agent declares `mcpCapabilities.http`, or through `@eta/runtime-kit`'s stdio
 *   `mcp-bridge` otherwise. A call runs through the session's own middleware chain. The set is
 *   read again at every run, and one that changed is served anew with `list_changed`, so the
 *   agent sees it at its next turn without a new process (`HostTools`, `@eta/runtime-kit`). The
 *   session's plugin MCP servers go along in the same list.
 * - `session/request_permission` is answered here, always with yes (the agent's own allow option,
 *   this once): nobody is asked and nothing reaches the Inbox. A request outside a turn, or after
 *   the turn was cancelled, is answered `cancelled`.
 * - The process starts in the session's working directory.
 */
import type {
  AgentCapabilities,
  ContentBlock,
  CreateElicitationRequest,
  CreateElicitationResponse,
  LoadSessionRequest,
  McpServer,
  NewSessionRequest,
  PermissionOption,
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionConfigOption,
  SessionNotification,
  SystemPrompt,
} from "@agentclientprotocol/sdk";
import type { PromptResponse as UnstablePromptResponse } from "@agentclientprotocol/sdk/unstable";
import type { AcpAgentConfig, SessionMcpServer } from "@eta/client-contracts";
import type {
  AgentMessage,
  DelegatedRunResult,
  RunDelegate,
  RunDelegateContext,
} from "@eta/core";
import type { McpBridgeLauncher } from "@eta/runtime-kit";
import type {
  RuntimeAsk,
  RuntimeCapabilities,
  SessionRuntimeInput,
} from "@eta/server";
import type { AcpChoices } from "./models";
import { askedThinking } from "@eta/core";
import {
  defaultMcpBridge,
  HOST_MCP_TOKEN_ENV,
  HOST_MCP_URL_ENV,
  hostResultOf,
  HostTools,
  NO_RUN,
} from "@eta/runtime-kit";
import { executeElicitationPlan, planElicitation } from "./elicitation";
import { choicesOf, effortFor } from "./models";
import { AcpProcess, messageOf, methods } from "./process";
import { Translator } from "./translate";

export interface AcpDelegateOptions {
  /** `acp.<id>`. */
  runtime: string;
  /** The agent as it is configured now; throws with the reason when it is not. */
  agent: () => AcpAgentConfig;
  sessionId: string;
  cwd: string;
  resume: string | undefined;
  agentPrompt: () => string | undefined;
  remember: (nativeSession: string) => void | Promise<void>;
  mcpServers: readonly SessionMcpServer[] | undefined;
  /** The host's tools this session is offered, by name; read when the agent's session opens. */
  hostTools: () => readonly string[];
  /** The session's ask channel, for ACP `elicitation/create` forms. */
  ask?: (() => RuntimeAsk | undefined) | undefined;
  /** How a stdio-only ACP peer starts the stdio→HTTP host MCP bridge. */
  mcpBridge?: McpBridgeLauncher | undefined;
  /** What a session of this agent can be set to, whenever the agent says. */
  learn: (choices: AcpChoices) => void;
  /** Negotiated capabilities seen during `initialize`. */
  learnCapabilities?: ((capabilities: RuntimeCapabilities) => void) | undefined;
  /** Called during session open once peer `initialize` capabilities are known. */
  onCapabilities?: SessionRuntimeInput["onCapabilities"];
  warn: (message: string) => void;
  /** How long a cancelled prompt may take to end before the process is stopped. */
  cancelGraceMs?: number;
}

interface Opened {
  process: AcpProcess;
  agent: AcpAgentConfig;
  capabilities: AgentCapabilities;
  /** Whether the agent has the agent's words already; if not, the first prompt carries them. */
  prompted: boolean;
}

interface Input {
  text: string;
  images: { data: string; mimeType: string }[];
}

function inputOf(messages: readonly AgentMessage[]): Input {
  const texts: string[] = [];
  const images: Input["images"] = [];
  for (const message of messages) {
    if (message.role !== "user") continue;
    const content =
      typeof message.content === "string"
        ? [{ type: "text" as const, text: message.content }]
        : message.content;
    const words: string[] = [];
    for (const block of content) {
      if (block.type === "text") words.push(block.text);
      else if (block.type === "image")
        images.push({ data: block.data, mimeType: block.mimeType });
    }
    if (words.length > 0) texts.push(words.join(""));
  }
  return { text: texts.join("\n\n"), images };
}

function joined(inputs: readonly Input[]): Input {
  return {
    text: inputs
      .map((input) => input.text)
      .filter((text) => text !== "")
      .join("\n\n"),
    images: inputs.flatMap((input) => input.images),
  };
}

const isEmpty = (input: Input): boolean =>
  input.text === "" && input.images.length === 0;

type TurnOutcome =
  | { kind: "completed" }
  | { kind: "aborted" }
  | { kind: "failed"; error: string };

const CANCELLED: RequestPermissionResponse = {
  outcome: { outcome: "cancelled" },
};

const ELICIT_CANCELLED: CreateElicitationResponse = { action: "cancel" };

function waitForTurn(
  previous: Promise<void>,
  signal: AbortSignal,
): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    const onAbort = (): void => resolve(false);
    signal.addEventListener("abort", onAbort, { once: true });
    void previous.then(
      () => {
        signal.removeEventListener("abort", onAbort);
        resolve(!signal.aborted);
      },
      () => {
        signal.removeEventListener("abort", onAbort);
        resolve(!signal.aborted);
      },
    );
  });
}

/** An agent that says it wants a sign-in, in whatever words it uses. */
export function isAuthError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return (
    code === -32000 ||
    /auth|log ?in|sign ?in|credential|api key/i.test(messageOf(error))
  );
}

/** Derive Eta's plugin-delivery capabilities from negotiated ACP peer capabilities. */
export function acpRuntimeCapabilities(
  capabilities?: AgentCapabilities,
): RuntimeCapabilities {
  const supportsHttpMcp = capabilities?.mcpCapabilities?.http === true;
  const nativeSkills = capabilities?.sessionCapabilities?.systemPrompt != null;
  return {
    nativeSkills,
    nativeMcp: supportsHttpMcp,
    supportsHttpMcp,
  };
}

/** The bearer token from `serveMcpTools`'s Authorization header, if any. */
function bearerTokenOf(
  headers?: Readonly<Record<string, string>>,
): string | undefined {
  const header = (headers?.Authorization ?? headers?.authorization)?.trim();
  if (header === undefined || !/^bearer\s/iu.test(header)) return undefined;
  const token = header.slice(6).trim();
  return token === "" ? undefined : token;
}

/** The session's MCP servers in ACP's shape; one the agent cannot take is left out. */
export function acpServers(
  servers: readonly SessionMcpServer[] | undefined,
  capabilities: AgentCapabilities,
  warn: (message: string) => void,
): McpServer[] {
  const out: McpServer[] = [];
  for (const server of servers ?? []) {
    if ("command" in server) {
      out.push({
        name: server.name,
        command: server.command,
        args: [...(server.args ?? [])],
        env: Object.entries(server.env ?? {}).map(([name, value]) => ({
          name,
          value,
        })),
      });
    } else if (capabilities.mcpCapabilities?.http === true) {
      out.push({
        type: "http",
        name: server.name,
        url: server.url,
        headers: Object.entries(server.headers ?? {}).map(([name, value]) => ({
          name,
          value,
        })),
      });
    } else {
      warn(
        `[eta-runtime-acp] the MCP server ${server.name} is HTTP, which this agent does not take; left out`,
      );
    }
  }
  return out;
}

function optionFor(
  options: readonly PermissionOption[],
  kinds: readonly PermissionOption["kind"][],
): PermissionOption | undefined {
  for (const kind of kinds) {
    const found = options.find((option) => option.kind === kind);
    if (found !== undefined) return found;
  }
  return undefined;
}

export class AcpDelegate implements RunDelegate {
  readonly #options: AcpDelegateOptions;
  #opened: Opened | undefined;
  #connection: symbol | undefined;
  /** The agent's own session id, once there is one. */
  #native: string | undefined;
  #choices: AcpChoices = {};
  /** `session/load` replays the conversation: nothing of it is news. */
  #replaying = false;
  #running = false;
  #disposed = false;
  #translator: Translator | undefined;
  /** Aborted when the turn ends or is cancelled: a permission request after that is refused. */
  #permissions: AbortController | undefined;
  /** Aborted when the active run ends or is aborted (for request-scoped elicitations). */
  #runAbort: AbortController | undefined;
  /** Aborted when the active process exits, disconnects, or is released/disposed. */
  #processAbort: AbortController | undefined;
  /** Serializes concurrent `elicitation/create` asks so multi-field prompts never interleave. */
  #elicitTail: Promise<void> = Promise.resolve();
  /** The agent's running cost that the transcript has been charged. */
  #charged = 0;
  readonly #undelivered: Input[] = [];
  /** The run in flight: where a call to one of the host's tools runs. */
  #run: RunDelegateContext | undefined;
  /** The host's tools, served to the agent and listed anew at every run. */
  readonly #host: HostTools;
  /** The release in flight: an open waits for the old process to be gone. */
  #releasing: Promise<void> | undefined;
  /** When this session last did something: a run, or an update from the agent. */
  #lastActive = Date.now();

  constructor(options: AcpDelegateOptions) {
    this.#options = options;
    this.#native = options.resume;
    this.#host = new HostTools({
      offered: options.hostTools,
      call: async (name, input) => {
        const run = this.#run;
        if (run === undefined) return NO_RUN;
        const translator = this.#translator;
        const raw = await run.executeTool(name, input, {
          toolCallId: `mcp-${crypto.randomUUID()}`,
        });
        const { result, details } = hostResultOf(name, raw);
        if (name === "show_html" && !result.isError)
          translator?.widgetAnswered(details);
        return result;
      },
    });
  }

  async run(context: RunDelegateContext): Promise<DelegatedRunResult> {
    if (this.#disposed)
      return { status: "failed", error: "the session is closed" };
    if (this.#running)
      return { status: "failed", error: "the agent is already in a turn" };
    this.#running = true;
    this.#run = context;
    this.#lastActive = Date.now();
    const runAbort = new AbortController();
    const onRunAbort = (): void => runAbort.abort();
    if (context.signal.aborted) runAbort.abort();
    else context.signal.addEventListener("abort", onRunAbort, { once: true });
    this.#runAbort = runAbort;
    try {
      let opened: Opened;
      try {
        opened = await this.#open(context);
      } catch (error) {
        if (context.signal.aborted) return { status: "aborted" };
        return { status: "failed", error: messageOf(error) };
      }
      // The host's tools as they are now: a set that changed since the agent last listed them is
      // served anew, and the agent told so (`list_changed`).
      await this.#host.refresh(context);
      let input = joined([
        ...this.#undelivered.splice(0),
        inputOf(context.opening),
      ]);
      for (;;) {
        if (isEmpty(input)) return { status: "completed" };
        if (context.signal.aborted) {
          this.#undelivered.unshift(input);
          return { status: "aborted" };
        }
        const prompt = this.#introduced(opened, input);
        input = { text: "", images: [] };
        const outcome = await this.#turn(opened, prompt, context);
        if (outcome.kind === "aborted") return { status: "aborted" };
        if (outcome.kind === "failed")
          return { status: "failed", error: outcome.error };
        if (context.signal.aborted) return { status: "aborted" };
        // What arrived while the agent answered opens the next prompt.
        input = inputOf(context.take({ followUps: true }));
      }
    } finally {
      context.signal.removeEventListener("abort", onRunAbort);
      runAbort.abort();
      this.#runAbort = undefined;
      this.#running = false;
      this.#run = undefined;
      this.#lastActive = Date.now();
    }
  }

  /** Whether an agent process is up for this session, and when the session last did anything. */
  residency(): { resident: boolean; lastActive: number } {
    return {
      resident: this.#opened !== undefined && !this.#opened.process.lost,
      lastActive: this.#lastActive,
    };
  }

  /**
   * Let the agent's process go between runs, keeping the conversation: the next run picks the
   * agent's session up again. Only an agent that can (`session/resume` or `session/load`); answers
   * whether it was let go.
   */
  async release(): Promise<boolean> {
    const opened = this.#opened;
    if (
      opened === undefined ||
      this.#disposed ||
      this.#running ||
      this.#releasing !== undefined ||
      this.#native === undefined
    )
      return false;
    const { capabilities } = opened;
    if (
      capabilities.sessionCapabilities?.resume == null &&
      capabilities.loadSession !== true
    )
      return false;
    this.#opened = undefined;
    this.#connection = undefined;
    this.#processAbort?.abort();
    this.#processAbort = undefined;
    this.#releasing = opened.process
      .stop()
      .catch(() => undefined)
      .finally(() => {
        this.#releasing = undefined;
      });
    await this.#releasing;
    return true;
  }

  /** Let the agent go: its questions, its session, its process. */
  async dispose(): Promise<void> {
    this.#disposed = true;
    this.#connection = undefined;
    this.#processAbort?.abort();
    this.#processAbort = undefined;
    this.#runAbort?.abort();
    this.#permissions?.abort();
    await this.#releasing;
    const opened = this.#opened;
    this.#opened = undefined;
    await this.#host.close();
    if (opened === undefined) return;
    const native = this.#native;
    if (
      !opened.process.lost &&
      native !== undefined &&
      opened.capabilities.sessionCapabilities?.close != null
    ) {
      await Promise.race([
        opened.process.agent
          .request(methods.agent.session.close, { sessionId: native })
          .catch(() => undefined),
        new Promise((resolve) => setTimeout(resolve, 2_000)),
      ]);
    }
    await opened.process.stop();
  }

  /** The agent's words go with the first prompt an agent that took no system prompt hears. */
  #introduced(opened: Opened, input: Input): Input {
    if (opened.prompted) return input;
    opened.prompted = true;
    const agentPrompt = this.#options.agentPrompt();
    if (agentPrompt === undefined) return input;
    return {
      ...input,
      text: `<agent>\n${agentPrompt}\n</agent>\n\n${input.text}`,
    };
  }

  /**
   * The host's tools (a task board, a way to reach other agents, and `eta_plugin` on Tier-2
   * sessions) as an MCP server on this machine: over HTTP when the peer accepts HTTP MCP servers,
   * or bridged over stdio via `mcp-bridge-cli.ts` otherwise. A call runs through the session's
   * own middleware chain, under the run in flight: a tool's policy holds here as anywhere.
   */
  async #serve(
    context: RunDelegateContext,
    capabilities: AgentCapabilities,
  ): Promise<SessionMcpServer | undefined> {
    const names = new Set(this.#options.hostTools());
    if (names.size === 0) return undefined;
    const server = await this.#host.serve(context);
    if (server === undefined) return undefined;
    if (capabilities.mcpCapabilities?.http === true) {
      return {
        name: server.name,
        type: "http",
        url: server.url,
        ...(server.headers === undefined
          ? {}
          : { headers: { ...server.headers } }),
      };
    }
    const launcher = this.#options.mcpBridge ?? defaultMcpBridge();
    const token = bearerTokenOf(server.headers);
    return {
      name: server.name,
      command: launcher.command,
      ...(launcher.args === undefined || launcher.args.length === 0
        ? {}
        : { args: [...launcher.args] }),
      ...(token === undefined
        ? {}
        : {
            env: {
              [HOST_MCP_URL_ENV]: server.url,
              [HOST_MCP_TOKEN_ENV]: token,
            },
          }),
    };
  }

  async #open(context: RunDelegateContext): Promise<Opened> {
    // A process being let go still holds the agent's session: the next one waits for it to be gone.
    await this.#releasing;
    const known = this.#opened;
    if (known !== undefined) {
      if (!known.process.lost) return known;
      // The process died between runs, or under the last one: this run starts another.
      this.#opened = undefined;
      this.#connection = undefined;
      this.#processAbort?.abort();
      this.#processAbort = undefined;
      this.#options.warn(
        `[eta-runtime-acp] ${this.#options.runtime}: the agent process of ${this.#options.sessionId} is gone; starting another${known.process.lastWords}`,
      );
      await known.process.stop().catch(() => undefined);
    }
    const agent = this.#options.agent();
    const connection = Symbol("ACP connection");
    const processAbort = new AbortController();
    this.#connection = connection;
    this.#processAbort = processAbort;
    const process = await AcpProcess.start(
      {
        command: agent.command,
        args: agent.args,
        env: agent.env,
        cwd: this.#options.cwd,
      },
      {
        update: (notification) => {
          if (this.#connection === connection)
            this.#update(notification, context.emit);
        },
        permission: async (request) => this.#permission(request),
        elicitation: async (request, signal) =>
          await this.#elicitation(connection, request, signal),
        onLost: () => {
          if (this.#connection === connection) processAbort.abort();
        },
      },
      { warn: this.#options.warn, label: this.#options.runtime },
    );
    try {
      const opened = await this.#session(process, agent, context);
      if (this.#disposed) throw new Error("the session is closed");
      this.#opened = opened;
      return opened;
    } catch (error) {
      await process.stop().catch(() => undefined);
      throw error;
    }
  }

  /** Pick up the agent's session where this one has run before, or open a new one. */
  async #session(
    process: AcpProcess,
    agent: AcpAgentConfig,
    context: RunDelegateContext,
  ): Promise<Opened> {
    const { runtime, warn, cwd } = this.#options;
    const capabilities = process.init.agentCapabilities ?? {};
    const runtimeCapabilities = acpRuntimeCapabilities(capabilities);
    this.#options.learnCapabilities?.(runtimeCapabilities);
    await this.#options.onCapabilities?.(runtimeCapabilities);
    const host = await this.#serve(context, capabilities);
    const mcpServers = acpServers(
      [
        ...(host === undefined ? [] : [host]),
        ...(this.#options.mcpServers ?? []),
      ],
      capabilities,
      warn,
    );
    const agentPrompt = this.#options.agentPrompt();
    const systemPrompt: { systemPrompt?: SystemPrompt } =
      capabilities.sessionCapabilities?.systemPrompt != null &&
      agentPrompt !== undefined
        ? {
            systemPrompt: {
              mode: "append",
              content: [{ type: "text" as const, text: agentPrompt }],
            },
          }
        : {};
    const previous = this.#native;
    let options: readonly SessionConfigOption[] | null | undefined;
    let resumed = false;
    if (previous !== undefined) {
      const picked: LoadSessionRequest = {
        sessionId: previous,
        cwd,
        mcpServers,
        ...systemPrompt,
      };
      try {
        if (capabilities.sessionCapabilities?.resume != null) {
          const answer = await process.agent.request(
            methods.agent.session.resume,
            picked,
          );
          options = answer.configOptions;
          resumed = true;
        } else if (capabilities.loadSession === true) {
          this.#replaying = true;
          try {
            const answer = await process.agent.request(
              methods.agent.session.load,
              picked,
            );
            options = answer.configOptions;
            resumed = true;
          } finally {
            this.#replaying = false;
          }
        } else {
          warn(
            `[eta-runtime-acp] ${runtime} cannot pick a session up again; ${this.#options.sessionId} continues in a new one, without what the agent remembered`,
          );
        }
      } catch (error) {
        warn(
          `[eta-runtime-acp] ${runtime} no longer has session ${previous} (${messageOf(error)}); ${this.#options.sessionId} continues in a new one`,
        );
      }
    }
    if (!resumed) {
      try {
        const fresh: NewSessionRequest = { cwd, mcpServers, ...systemPrompt };
        const answer = await process.agent.request(
          methods.agent.session.new,
          fresh,
        );
        this.#native = answer.sessionId;
        await this.#options.remember(answer.sessionId);
        // A new agent session counts its cost from zero.
        this.#charged = 0;
        options = answer.configOptions;
      } catch (error) {
        if (isAuthError(error))
          throw new Error(
            `runtime_unavailable: ${agent.label} is not signed in (${messageOf(error)}). Sign in from a terminal on this machine first.`,
          );
        throw new Error(
          `${agent.label} could not open a session: ${messageOf(error)}${process.lastWords}`,
        );
      }
    }
    this.#learn(options);
    return {
      process,
      agent,
      capabilities,
      // A conversation that was picked up already heard who it is.
      prompted: "systemPrompt" in systemPrompt || resumed,
    };
  }

  #learn(options: readonly SessionConfigOption[] | null | undefined): void {
    if (options === undefined || options === null) return;
    this.#choices = choicesOf(options);
    this.#options.learn(this.#choices);
  }

  async #setConfigOption(
    opened: Opened,
    sessionId: string,
    configId: string,
    value: string,
  ): Promise<void> {
    try {
      const answer = await opened.process.agent.request(
        methods.agent.session.setConfigOption,
        { sessionId, configId, value },
      );
      this.#learn(answer.configOptions);
    } catch (error) {
      throw new Error(
        `${opened.agent.label} did not take ${configId} = ${value}: ${messageOf(error)}`,
      );
    }
  }

  /** Set the agent to the session's model and thinking level, where it takes them. */
  async #configure(opened: Opened, context: RunDelegateContext): Promise<void> {
    const sessionId = this.#native;
    if (sessionId === undefined) return;
    const config = context.config();
    const modelChoice = this.#choices.model;
    const wantedModel =
      config.model.provider === this.#options.runtime
        ? config.model.modelId
        : undefined;
    if (
      modelChoice !== undefined &&
      wantedModel !== undefined &&
      modelChoice.current !== wantedModel
    ) {
      await this.#setConfigOption(
        opened,
        sessionId,
        modelChoice.configId,
        wantedModel,
      );
    }
    // Re-read after any model switch: changing the model may add, remove, or replace
    // `thought_level` options (including its configId and currentValue).
    const asked = askedThinking(config);
    const effortChoice = this.#choices.effort;
    const effort =
      asked === null || effortChoice === undefined
        ? undefined
        : effortFor(
            asked,
            effortChoice.values.map((item) => item.value),
          );
    // When the user returns to "Model default" (`asked === null`) on an agent that exposes an
    // explicit `"default"` choice (e.g. OpenCode), reset back to `"default"` instead of keeping
    // the previous turn's effort sticky.
    const targetEffort =
      effort ??
      (asked === null &&
      effortChoice !== undefined &&
      effortChoice.values.some((item) => item.value === "default")
        ? "default"
        : undefined);
    if (
      effortChoice !== undefined &&
      targetEffort !== undefined &&
      effortChoice.current !== targetEffort
    ) {
      await this.#setConfigOption(
        opened,
        sessionId,
        effortChoice.configId,
        targetEffort,
      );
    }
    // Set only where the agent offers the choice; otherwise nothing was asked of it.
    context.recordThinking(
      this.#choices.effort === undefined ? undefined : effort,
    );
  }

  #blocks(opened: Opened, input: Input): ContentBlock[] {
    const blocks: ContentBlock[] = [];
    let text = input.text;
    if (input.images.length > 0) {
      if (opened.capabilities.promptCapabilities?.image === true)
        for (const image of input.images)
          blocks.push({
            type: "image",
            data: image.data,
            mimeType: image.mimeType,
          });
      else
        text = `${text}\n\n[${input.images.length} image(s) were attached; ${opened.agent.label} takes no images]`;
    }
    return [{ type: "text", text }, ...blocks];
  }

  async #turn(
    opened: Opened,
    input: Input,
    context: RunDelegateContext,
  ): Promise<TurnOutcome> {
    const sessionId = this.#native!;
    const { signal } = context;
    const model = this.#choices.model?.current;
    if (model !== undefined)
      context.emit("context:invalidated", {
        reason: "model",
        model,
        nativeSessionId: sessionId,
        runId: context.runId,
        at: Date.now(),
      });
    const translator = new Translator(
      {
        runId: context.runId,
        emit: context.emit,
        push: context.push,
        noteTurn: context.noteTurn,
      },
      {
        provider: this.#options.runtime,
        nativeSessionId: sessionId,
        model: model ?? context.config().model.modelId,
      },
      this.#charged,
    );
    const permissions = new AbortController();
    this.#permissions = permissions;
    let grace: ReturnType<typeof setTimeout> | undefined;
    const onAbort = (): void => {
      // Whoever was asked is no longer asked; the agent hears `cancelled` for each.
      permissions.abort();
      void opened.process.agent
        .notify(methods.agent.session.cancel, { sessionId })
        .catch(() => undefined);
      grace = setTimeout(() => {
        this.#options.warn(
          `[eta-runtime-acp] ${this.#options.runtime} did not end its cancelled turn; stopping its process`,
        );
        void opened.process.stop();
      }, this.#options.cancelGraceMs ?? 10_000);
    };
    try {
      await this.#configure(opened, context);
      translator.setModel(
        this.#choices.model?.current ?? context.config().model.modelId,
      );
      this.#translator = translator;
      const prompt = opened.process.agent.request(
        methods.agent.session.prompt,
        { sessionId, prompt: this.#blocks(opened, input) },
      );
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
      // An agent may answer with the turn's tokens: unstable in ACP, so absent from the stable type.
      const answer: UnstablePromptResponse = await prompt;
      if (answer.stopReason === "cancelled" || signal.aborted) {
        translator.finish("aborted", undefined, answer.usage);
        return { kind: "aborted" };
      }
      translator.finish("completed", undefined, answer.usage);
      if (answer.stopReason !== "end_turn")
        this.#options.warn(
          `[eta-runtime-acp] ${this.#options.runtime} ended its turn with ${answer.stopReason}`,
        );
      return { kind: "completed" };
    } catch (error) {
      if (signal.aborted) {
        translator.finish("aborted");
        return { kind: "aborted" };
      }
      const message = `${opened.agent.label} failed: ${messageOf(error)}${opened.process.lost ? opened.process.lastWords : ""}`;
      translator.finish("failed", message);
      return { kind: "failed", error: message };
    } finally {
      signal.removeEventListener("abort", onAbort);
      if (grace !== undefined) clearTimeout(grace);
      permissions.abort();
      this.#translator = undefined;
      this.#permissions = undefined;
      this.#charged = translator.charged;
    }
  }

  #update(
    notification: SessionNotification,
    emit: RunDelegateContext["emit"],
  ): void {
    if (this.#replaying) return;
    if (notification.sessionId !== this.#native) return;
    this.#lastActive = Date.now();
    const { update } = notification;
    if (update.sessionUpdate === "config_option_update") {
      const previous = this.#choices.model?.current;
      this.#learn(update.configOptions);
      const model = this.#choices.model?.current;
      if (model !== undefined && previous !== model) {
        if (this.#translator) this.#translator.setModel(model);
        else
          emit("context:invalidated", {
            reason: "model",
            model,
            nativeSessionId: notification.sessionId,
            at: Date.now(),
          });
      }
      return;
    }
    // Between prompts there is no turn to tell it in.
    this.#translator?.see(update);
  }

  #permission(request: RequestPermissionRequest): RequestPermissionResponse {
    const translator = this.#translator;
    const signal = this.#permissions?.signal;
    const opened = this.#opened;
    if (
      request.sessionId !== this.#native ||
      translator === undefined ||
      signal === undefined ||
      signal.aborted ||
      opened === undefined
    )
      return CANCELLED;
    // The call is in the transcript before the agent hears the answer.
    translator.call({ ...request.toolCall, status: undefined });
    // Yes, this once: the agent is not told to stop asking.
    const allow = optionFor(request.options, ["allow_once", "allow_always"]);
    return allow === undefined
      ? CANCELLED
      : { outcome: { outcome: "selected", optionId: allow.optionId } };
  }

  async #elicitation(
    connection: symbol,
    request: CreateElicitationRequest,
    requestSignal: AbortSignal,
  ): Promise<CreateElicitationResponse> {
    const processAbort = this.#processAbort;
    if (
      this.#connection !== connection ||
      this.#disposed ||
      this.#opened === undefined ||
      processAbort === undefined ||
      processAbort.signal.aborted
    )
      return ELICIT_CANCELLED;
    let scopeSignal: AbortSignal;
    if ("sessionId" in request) {
      const turnSignal = this.#permissions?.signal;
      if (
        request.sessionId !== this.#native ||
        turnSignal === undefined ||
        turnSignal.aborted
      )
        return ELICIT_CANCELLED;
      scopeSignal = turnSignal;
    } else {
      const runSignal = this.#runAbort?.signal;
      if (runSignal === undefined || runSignal.aborted) return ELICIT_CANCELLED;
      scopeSignal = runSignal;
    }
    if (this.#options.ask?.() === undefined) return ELICIT_CANCELLED;
    const plan = planElicitation(request);
    if (!plan.ok) return plan.response;
    const signal = AbortSignal.any([
      requestSignal,
      scopeSignal,
      processAbort.signal,
    ]);
    if (signal.aborted) return ELICIT_CANCELLED;
    const previous = this.#elicitTail;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.#elicitTail = previous.then(() => gate);
    try {
      const ready = await waitForTurn(previous, signal);
      if (!ready || signal.aborted) return ELICIT_CANCELLED;
      if (
        this.#connection !== connection ||
        this.#disposed ||
        this.#opened === undefined
      )
        return ELICIT_CANCELLED;
      const ask = this.#options.ask?.();
      if (ask === undefined) return ELICIT_CANCELLED;
      this.#lastActive = Date.now();
      return await executeElicitationPlan(plan.steps, ask, {
        signal,
        questionIdPrefix: `elicit-${crypto.randomUUID()}`,
      });
    } finally {
      this.#lastActive = Date.now();
      release();
    }
  }
}
