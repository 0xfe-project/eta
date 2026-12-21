/**
 * What the primary does for a daemon.
 *
 * The daemon holds no provider keys, no database and no product plugins, so over its link it asks
 * the primary for the things it lacks:
 *
 * - **Generation** (`model.stream`). The primary resolves the model, adds the credentials, streams
 *   from the provider and sends each event back. Keys and Codex tokens never leave this process,
 *   and usage is counted here.
 * - **Product tools** (`tool.call`). The real tool runs on the primary for that session. A tool
 *   that takes a directory (`DirectoryTool`) cannot read the daemon's disk from here, so the daemon
 *   reads it and sends the files ahead of the call (`tool.upload`, kept in `Uploads`); the tool
 *   gets them in its `toolContext` (`ReceivedDirectories`).
 * - **The approval list** (`tool.gate`): does the user want to be asked before this tool runs?
 * - **MCP credentials** (`mcp.credential`): the OAuth state of MCP servers is kept here, once per
 *   server URL; a daemon reads it for its connections and saves the tokens it refreshes.
 * - **Questions** (`ask.observe`): a session on the daemon asked, was answered or gave up; the
 *   conversation and the inbox hear it exactly as they hear a local session's.
 *
 * Every call names a session, and a session is only believed to be what the primary's own rows say
 * it is: the machine on the link must be the machine of the session's project, or of the task run
 * the session works for.
 */
import type { Redaction } from "@eta/client-contracts";
import type { AssistantMessage, KernelModels, KernelTool } from "@eta/core";
import type { SessionMeta } from "@eta/server";
import type { ConversationStore } from "../conversations/store";
import type { ProjectStore } from "../projects/store";
import type { SessionHooks } from "../session-hooks";
import type { MachineLink } from "./hub";
import type { MachineStore } from "./store";
import type { DirectoryTool } from "./uploads";
import { forwardedOptions } from "@eta/daemon";
import { redactionMiddleware, withSessionHeader } from "@eta/server";
import { ReceivedDirectories, UploadRefused, Uploads } from "./uploads";

export interface LinkServiceDeps {
  conversations: ConversationStore;
  /**
   * The task run a session works in now (a task's session outlives the run that made it), as the
   * primary's rows know it: whose agent and machine it is, what directory it works in, and what the
   * session is held in (`session-owner.ts`, which the daemon files its prompt and tools under).
   */
  taskRun: (
    session: string,
  ) =>
    | { key: string; agentId: string; machineId: string; cwd: string }
    | undefined;
  projects: ProjectStore;
  machines: MachineStore;
  /** The model layer; not there until the server is up. */
  models: () => KernelModels | undefined;
  /** The product's per-session hooks; not there until the product is made. */
  hooks: () => Required<SessionHooks> | undefined;
  /** The tools the user wants to be asked about. */
  approvals: () => readonly string[];
  /** A daemon's read or write of an MCP server's OAuth state; the credentials are the primary's. */
  mcpCredential: (raw: unknown) => Promise<unknown>;
  /** Secrets scrubbed on the primary host before a `tool.call` result crosses the link. */
  redactions?:
    | ((agentId: string | undefined) => readonly Redaction[])
    | undefined;
  /** A generation ended: count it. */
  generated: (meta: SessionMeta, message: AssistantMessage) => void;
  warn: (message: string) => void;
}

/** A session of the link's machine, as the primary's rows know it. */
interface Held {
  meta: SessionMeta;
  cwd: string;
}

export function serveLink(link: MachineLink, deps: LinkServiceDeps): void {
  const tools = new Map<string, KernelTool[]>();
  const uploads = new Uploads();

  /** The primary's own idea of a session, or nothing for one that is not this machine's. */
  const held = (session: unknown): Held | undefined => {
    if (typeof session !== "string") return undefined;
    const run = deps.taskRun(session);
    if (run !== undefined) {
      if (run.machineId !== link.machineId) return undefined;
      return {
        cwd: run.cwd,
        meta: {
          id: session,
          createdAt: 0,
          cwd: run.cwd,
          agentId: run.agentId,
          conversationId: run.key,
          machineScope: "remote",
        },
      };
    }
    const found = deps.conversations.ofSession(session);
    if (found === undefined || found.machineId !== link.machineId)
      return undefined;
    const conversation = deps.conversations.get(found.conversationId);
    const project =
      conversation === undefined
        ? undefined
        : deps.projects.get(conversation.projectId);
    if (project === undefined) return undefined;
    return {
      cwd: project.path,
      meta: {
        id: session,
        createdAt: 0,
        cwd: project.path,
        agentId: found.agentId,
        conversationId: found.conversationId,
        machineScope: "remote",
      },
    };
  };

  link.peer.handle("model.stream", async (raw, { signal, emit }) => {
    const params = raw as {
      session: string;
      model: { provider: string; id: string };
      context: never;
      options?: Record<string, unknown>;
    };
    const shared = deps.models();
    // A daemon's session is generated here, so a gateway that routes by session hears its id.
    const models =
      shared === undefined
        ? undefined
        : withSessionHeader(shared, params.session);
    const model = models?.getModel(params.model.provider, params.model.id);
    if (models === undefined || model === undefined) {
      throw new Error(
        `model_unavailable: ${params.model.provider}:${params.model.id}`,
      );
    }
    const stream = models.streamSimple(model, params.context, {
      ...forwardedOptions(params.options),
      signal,
    });
    for await (const event of stream) emit(event);
    const message = await stream.result().catch(() => undefined);
    if (message !== undefined) {
      // A session the primary does not know (a subagent's) is counted without an agent.
      const meta = held(params.session)?.meta ?? {
        id: params.session,
        createdAt: 0,
        cwd: "",
      };
      deps.generated(meta, message);
    }
    return undefined;
  });

  link.peer.handle("tool.gate", (raw) => {
    const { name } = raw as { name: string };
    return { ask: deps.approvals().includes(name) };
  });

  link.peer.handle("mcp.credential", (raw) => deps.mcpCredential(raw));

  // GitHub is gone, but a daemon from before asks for its login every minute until it is
  // upgraded; "not connected" keeps it quiet where "unknown method" would warn each time.
  link.peer.handle("github.credentials", () => null);

  /** One of a session's tools. A session's tools are made once; runs of one agent are sessions of their own. */
  const toolOf = (session: string, name: string): DirectoryTool => {
    const found = held(session);
    const hooks = deps.hooks();
    if (found === undefined || hooks === undefined)
      throw new Error(`unknown session: ${session}`);
    let set = tools.get(session);
    if (set === undefined) {
      set = hooks.sessionTools({
        meta: found.meta,
        session: undefined as never,
      });
      tools.set(session, set);
    }
    const tool = set.find((candidate) => candidate.name === name);
    if (tool === undefined) throw new Error(`no such tool: ${name}`);
    return tool;
  };

  link.peer.handle("tool.upload", (raw) => {
    const params = raw as {
      session: string;
      name: string;
      parameter: string;
      upload: string;
      pieces: [];
      drop?: boolean;
    };
    if (params.drop === true) {
      uploads.drop(params.session, params.upload);
      return null;
    }
    const tool = toolOf(params.session, params.name);
    // The limits are the tool's own here, whatever the daemon read by.
    const limits = tool.directories?.find(
      (parameter) => parameter.name === params.parameter,
    );
    if (limits === undefined)
      throw new Error(
        `${params.name} takes no directory as ${params.parameter}`,
      );
    uploads.add(params.session, params.upload, limits, params.pieces ?? []);
    return null;
  });

  link.peer.handle("tool.call", async (raw, { signal }) => {
    const params = raw as {
      session: string;
      name: string;
      toolCallId: string;
      args: unknown;
      directories?: Record<string, string>;
    };
    const tool = toolOf(params.session, params.name);
    let received: ReceivedDirectories | undefined;
    if (params.directories !== undefined) {
      const byParameter = new Map<
        string,
        { name: string; bytes: Uint8Array }[]
      >();
      try {
        for (const [parameter, upload] of Object.entries(params.directories)) {
          if (!tool.directories?.some((known) => known.name === parameter))
            throw new UploadRefused(
              `${params.name} takes no directory as ${parameter}`,
            );
          byParameter.set(parameter, uploads.take(params.session, upload));
        }
      } catch (error) {
        for (const upload of Object.values(params.directories))
          uploads.drop(params.session, upload);
        // Said to the model as the tool's answer, as the tool says its own refusals.
        if (error instanceof UploadRefused)
          return {
            content: [{ type: "text", text: error.message }],
            isError: true,
          };
        throw error;
      }
      received = new ReceivedDirectories(byParameter);
    }
    const found = held(params.session);
    const result = await tool.execute(params.args, {
      turn: 0,
      toolCallId: params.toolCallId,
      signal,
      toolContext: received ?? {},
    });
    const scrub =
      deps.redactions === undefined
        ? undefined
        : redactionMiddleware(() => deps.redactions!(found?.meta.agentId))
            .after;
    return scrub === undefined
      ? result
      : await scrub(params.name, params.args, result, {
          turn: 0,
          toolCallId: params.toolCallId,
          signal,
          toolContext: received ?? {},
        });
  });

  link.peer.onNotify("ask.observe", (raw) => {
    const params = raw as {
      session: string;
      action: "asked" | "answered" | "canceled" | "expired";
      payload: never;
    };
    const found = held(params.session);
    if (found === undefined) return;
    deps.hooks()?.askObserve(found.meta)?.(params.action, params.payload);
  });
}
