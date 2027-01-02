import type {
  AgentRuntime,
  AgentRuntimeAccount,
  AgentRuntimeInfo,
  AgentRuntimeModel,
  AgentView,
  ModelThinking,
  ThinkingLevel,
} from "@eta/client-contracts";
import type { CallFrame } from "@eta/client-wire-proto";
/**
 * The `agents` plugin: the register of who can be talked to.
 *
 * An agent comes with a workspace, a directory of its own under the data directory that is also a
 * project (kind `agent_home`, owner: the agent). It is talked to in groups.
 *
 * Deleting an agent is mostly clearing what pointed at it. The foreign keys take it out of the
 * stewards and the memberships; what is left is the replies it had running (stopped), whatever a
 * kind of conversation keeps of its own (`ConversationPolicy.onAgentDeleted`) and its workspace
 * (left on disk, because what an agent wrote there is not ours to throw away).
 */
import type { Database } from "bun:sqlite";
import type { Engine } from "../conversations/engine";
import type { ConversationPolicies } from "../conversations/policy";
import type { ConversationStore } from "../conversations/store";
import type { Timeline } from "../conversations/timeline";
import type { MachineStore } from "../machines/store";
import type { Plugins } from "../plugins/service";
import type { ProjectStore } from "../projects/store";
import type { TaskRunner } from "../tasks/runner";
import type { AgentCreateDeps } from "./create";
import type { AgentRecord, AgentStore } from "./store";
import {
  AGENT_WORKER_LIMITS,
  agentThinking,
  isAgentRuntime,
  isExternalRuntime,
} from "@eta/client-contracts";
import { ETA_PLATFORM_PLUGIN } from "../plugins/registry";
import { Args, productPlugin, publish } from "../wire";
import {
  checkExternalMachineChange,
  checkExternalMachineRequired,
  checkExternalPersona,
} from "./bounds";
import {
  checkAgentName,
  checkAvatarSeed,
  checkMachine,
  checkPlugins,
  createAgent,
} from "./create";
import { deleteAgent } from "./delete";
import { homeOf } from "./home";
import { checkModel, requireModel } from "./model";
import { agentHome } from "./store";
import {
  modelThinkingFromLevels,
  refuseLevel,
  settleLevel,
  thinkingLevelField,
} from "./thinking";

export interface AgentsDeps {
  dataDir: string;
  db: Database;
  agents: AgentStore;
  machines: MachineStore;
  projects: ProjectStore;
  conversations: ConversationStore;
  /** Each kind of conversation is told when an agent is renamed or deleted. */
  policies: ConversationPolicies;
  timeline: Timeline;
  engine: Engine;
  runner?: Pick<TaskRunner, "stopAgent"> | undefined;
  plugins: Plugins;
  changed: (conversations?: readonly string[] | "all") => void;
  /** The external runtimes this host has, with their models; absent when it runs none. */
  runtimes?: ((fresh: boolean) => Promise<AgentRuntimeInfo[]>) | undefined;
  /** The external runtimes of a daemon machine, asked over its link (which has to be up). */
  machineRuntimes?:
    | ((machineId: string, fresh: boolean) => Promise<AgentRuntimeInfo[]>)
    | undefined;
  /** A runtime's sign-in and plan usage on this host; undefined for a runtime it does not have. */
  runtimeAccount?:
    | ((runtime: string) => Promise<AgentRuntimeAccount | undefined>)
    | undefined;
  /** The same on a daemon machine, asked over its link. */
  machineRuntimeAccount?:
    | ((machineId: string, runtime: string) => Promise<AgentRuntimeAccount>)
    | undefined;
  /** Lazily probe a single external runtime model's `thought_level` options on the primary host. */
  probeRuntimeModel?:
    | ((
        runtime: string,
        modelId: string,
      ) => Promise<{
        model: AgentRuntimeModel | null;
        models: AgentRuntimeModel[];
      }>)
    | undefined;
  /** The same on an online daemon machine, asked over its link. */
  machineProbeRuntimeModel?:
    | ((
        machineId: string,
        runtime: string,
        modelId: string,
      ) => Promise<{
        model: AgentRuntimeModel | null;
        models: AgentRuntimeModel[];
      }>)
    | undefined;
  /** Append prompt history for user edits as well as Captain edits. */
  capturePrompt?: AgentCreateDeps["capturePrompt"];
  /**
   * The levels an eta model takes, as the model layer sessions run on reads its declaration
   * (`thinkingLevelsFor`); undefined for a model it cannot resolve.
   */
  modelLevels?: ((model: string) => ThinkingLevel[] | undefined) | undefined;
}

export function agentsPlugin(deps: AgentsDeps, applied: () => void) {
  const { agents, projects, machines, timeline, plugins } = deps;

  const viewOf = (
    agent: AgentRecord,
    statuses = timeline.agentStatuses(),
  ): AgentView => {
    const home = agentHome(deps.dataDir, agent.id);
    const project = homeOf(deps, agent);
    return {
      id: agent.id,
      name: agent.name,
      instructions: agent.instructions,
      persona: agent.persona,
      runtime: agent.runtime,
      model: agent.model,
      thinkingLevel: agent.thinkingLevel,
      machineId: agent.machineId,
      plugins: plugins.rows
        .enabled(agent.id)
        .filter((name) => name !== ETA_PLATFORM_PLUGIN),
      skippedPlugins: plugins.skipped(agent.id),
      systemRole: agent.systemRole,
      avatarSeed: agent.avatarSeed,
      avatarSeeds: agent.avatarSeeds,
      home,
      homeProjectId: project?.id ?? "",
      status: statuses.get(agent.id) ?? "idle",
      allowSpawnWorkers: agent.allowSpawnWorkers,
      maxConcurrentWorkers: agent.maxConcurrentWorkers,
      maxWorkerDepth: agent.maxWorkerDepth,
      createdAt: agent.createdAt,
      updatedAt: agent.updatedAt,
    };
  };

  const existing = (id: string): AgentRecord => {
    const agent = agents.get(id);
    if (agent === undefined) throw new Error(`no such agent: ${id}`);
    return agent;
  };

  return productPlugin(
    "agents",
    (ctx) => {
      const { wire } = ctx;
      const offs = [
        publish(
          wire,
          "agents",
          {
            list: () => {
              const statuses = timeline.agentStatuses();
              return agents.list().map((agent) => viewOf(agent, statuses));
            },
          },
          { eager: true },
        ),

        wire.handle("agents", "create", async (call) => {
          const fields = fieldsOf(call, true);
          const avatarSeed = new Args(call).optionalString("avatarSeed");
          checkAvatarSeed(avatarSeed);
          if (
            fields.thinkingLevel !== undefined &&
            fields.thinkingLevel !== null
          )
            refuseLevel(
              fields.thinkingLevel,
              fields.model ?? null,
              await thinkingOf(
                fields.runtime ?? "eta",
                fields.model ?? null,
                fields.machineId ?? null,
              ),
            );
          const { agent } = await createAgent(
            deps,
            {
              ...fields,
              name: fields.name!,
              ...(avatarSeed === undefined ? {} : { avatarSeed }),
            },
            null,
          );
          deps.changed();
          return { result: { agent: viewOf(existing(agent.id)) } };
        }),

        wire.handle("agents", "update", async (call) => {
          const args = new Args(call);
          const id = args.string("agentId");
          const before = existing(id);
          if (before.systemRole === "captain")
            throw new Error(
              "the Captain is managed through the captain target",
            );
          const fields = fieldsOf(call, false);
          const avatarSeed = args.optionalString("avatarSeed");
          checkAvatarSeed(avatarSeed);
          const moved =
            fields.runtime !== undefined && fields.runtime !== before.runtime;
          const nextRuntime = fields.runtime ?? before.runtime;
          const nextMachineId =
            fields.machineId === undefined
              ? before.machineId
              : fields.machineId;
          checkExternalPersona(nextRuntime, fields.persona);
          checkExternalMachineRequired(nextRuntime, nextMachineId);
          if (
            isExternalRuntime(nextRuntime) &&
            (moved || before.persona !== "")
          )
            fields.persona = "";
          // Another runtime's names mean nothing on this one: a move that names no model clears it.
          if (moved && fields.model === undefined) fields.model = null;
          // Clearing the model of an agent on eta's own loop, or moving one there without a model,
          // is refused; an edit that leaves the model alone (its plugins, say) is not held up by it.
          (fields.model !== undefined || moved ? requireModel : checkModel)(
            nextRuntime,
            fields.model === undefined ? before.model : fields.model,
          );
          if (fields.name !== undefined)
            checkAgentName(agents, fields.name, id);
          checkMachine(
            machines,
            moved && isExternalRuntime(nextRuntime)
              ? nextMachineId
              : fields.machineId,
          );
          checkExternalMachineChange(
            { conversations: deps.conversations, projects, machines },
            before,
            nextRuntime,
            nextMachineId,
          );
          checkPlugins(plugins, id, fields.plugins);
          const thinkingCleared = await settleLevel(before, fields, thinkingOf);
          const { agent, sessions } = deps.engine.saveAgent(before, {
            ...fields,
            ...(avatarSeed === undefined ? {} : { avatarSeed }),
          });
          if (fields.plugins !== undefined)
            plugins.rows.setEnabled(id, fields.plugins);
          if (agent.instructions !== before.instructions)
            deps.capturePrompt?.({
              agentId: id,
              kind: "instructions",
              content: agent.instructions,
              actorAgentId: null,
            });
          if (agent.persona !== before.persona)
            deps.capturePrompt?.({
              agentId: id,
              kind: "persona",
              content: agent.persona,
              actorAgentId: null,
            });
          if (agent.name !== before.name) renameHome(agent);
          await deps.engine.applySettings(sessions);
          deps.changed("all");
          return {
            result: {
              agent: viewOf(agent),
              ...(thinkingCleared === undefined ? {} : { thinkingCleared }),
            },
          };
        }),

        wire.handle("agents", "delete", (call) => {
          const id = new Args(call).string("agentId");
          deleteAgent(deps, id);
          deps.changed("all");
          return { result: { agentId: id } };
        }),

        wire.handle("agents", "runtimes", async (call) => {
          const fresh =
            (call.args as { fresh?: unknown } | undefined)?.fresh === true;
          const machineId = new Args(call).optionalString("machineId");
          const machine =
            machineId === undefined ? undefined : machines.get(machineId);
          if (machineId !== undefined && machine === undefined)
            throw new Error(`no such machine: ${machineId}`);
          // The primary's own, unless another machine is asked about.
          if (machine === undefined || machine.kind === "primary")
            return {
              result: { runtimes: (await deps.runtimes?.(fresh)) ?? [] },
            };
          if (machine.status !== "online" || deps.machineRuntimes === undefined)
            throw new Error(`${machine.name} is not online`);
          return {
            result: {
              runtimes: await deps.machineRuntimes(machine.id, fresh),
            },
          };
        }),

        wire.handle("agents", "runtimeAccount", async (call) => {
          const args = new Args(call);
          const runtime = args.string("runtime");
          const machineId = args.optionalString("machineId");
          const machine =
            machineId === undefined ? undefined : machines.get(machineId);
          if (machineId !== undefined && machine === undefined)
            throw new Error(`no such machine: ${machineId}`);
          if (machine === undefined || machine.kind === "primary") {
            const account = await deps.runtimeAccount?.(runtime);
            if (account === undefined)
              throw new Error(`no such runtime here: ${runtime}`);
            return { result: { account } };
          }
          if (
            machine.status !== "online" ||
            deps.machineRuntimeAccount === undefined
          )
            throw new Error(`${machine.name} is not online`);
          return {
            result: {
              account: await deps.machineRuntimeAccount(machine.id, runtime),
            },
          };
        }),

        wire.handle(
          "agents",
          "probeModel",
          async (call) => {
            const args = new Args(call);
            const runtime = args.string("runtime");
            if (!isAgentRuntime(runtime))
              throw new Error(`unknown runtime: ${runtime}`);
            const modelId = args.string("modelId");
            const machineId = args.optionalString("machineId");
            const machine =
              machineId === undefined ? undefined : machines.get(machineId);
            if (machineId !== undefined && machine === undefined)
              throw new Error(`no such machine: ${machineId}`);
            if (machine === undefined || machine.kind === "primary") {
              return {
                result: (await deps.probeRuntimeModel?.(runtime, modelId)) ?? {
                  model: null,
                  models: [],
                },
              };
            }
            if (
              machine.status !== "online" ||
              deps.machineProbeRuntimeModel === undefined
            )
              throw new Error(`${machine.name} is not online`);
            return {
              result: await deps.machineProbeRuntimeModel(
                machine.id,
                runtime,
                modelId,
              ),
            };
          },
          { unordered: true },
        ),
      ];
      return () => {
        for (const off of offs.splice(0)) off();
      };
    },
    applied,
  );

  /**
   * The levels an agent on this runtime, model and machine can be set to, as far as the host
   * knows them: an eta model's from the model layer, an external runtime's from the machine's
   * runtime list. A machine that cannot be asked (offline, failing) leaves them unknown.
   */
  async function thinkingOf(
    runtime: AgentRuntime,
    model: string | null,
    machineId: string | null,
  ): Promise<ModelThinking> {
    if (runtime === "eta")
      return modelThinkingFromLevels(
        model === null ? undefined : deps.modelLevels?.(model),
      );
    const machine = machineId === null ? undefined : machines.get(machineId);
    try {
      const runtimes =
        machine === undefined || machine.kind === "primary"
          ? await deps.runtimes?.(false)
          : machine.status === "online"
            ? await deps.machineRuntimes?.(machine.id, false)
            : undefined;
      return agentThinking(runtime, model, { runtimes });
    } catch {
      return agentThinking(runtime, model, {});
    }
  }

  /** The home project carries the agent's name, and so may conversations; a rename follows them. */
  function renameHome(agent: AgentRecord): void {
    const home = homeOf(deps, agent);
    if (home === undefined) return;
    projects.update(home.id, { name: agent.name });
    deps.policies.agentRenamed(agent);
  }
}

/** The fields of an agent a call carries; `create` needs a name, `update` takes what is sent. */
function fieldsOf(
  call: CallFrame,
  create: boolean,
): {
  name?: string;
  instructions?: string;
  persona?: string;
  runtime?: AgentRuntime;
  model?: string | null;
  thinkingLevel?: ThinkingLevel | null;
  machineId?: string | null;
  plugins?: string[];
  allowSpawnWorkers?: boolean;
  maxConcurrentWorkers?: number;
  maxWorkerDepth?: number;
} {
  const args = new Args(call);
  const { plugins } = (call.args ?? {}) as { plugins?: unknown };
  if (
    plugins !== undefined &&
    (!Array.isArray(plugins) ||
      plugins.some((name) => typeof name !== "string"))
  )
    throw new TypeError("plugins must be a list of names");
  const runtime = args.optionalString("runtime");
  if (runtime !== undefined && !isAgentRuntime(runtime))
    throw new Error(`unknown runtime: ${runtime}`);
  const name = create ? args.string("name") : args.optionalString("name");
  if (name !== undefined && name.trim() === "")
    throw new Error("an agent needs a name");
  const model = args.nullableString("model");
  const thinkingLevel = thinkingLevelField(
    args.nullableString("thinkingLevel"),
  );
  const machineId = args.nullableString("machineId");
  const instructions = args.optionalString("instructions");
  const persona = args.optionalString("persona");
  const allowSpawnWorkers = args.optionalBoolean("allowSpawnWorkers");
  const maxConcurrentWorkers = args.optionalInteger("maxConcurrentWorkers");
  if (
    maxConcurrentWorkers !== undefined &&
    (maxConcurrentWorkers < AGENT_WORKER_LIMITS.maxConcurrent.min ||
      maxConcurrentWorkers > AGENT_WORKER_LIMITS.maxConcurrent.max)
  ) {
    throw new RangeError(
      `maxConcurrentWorkers must be between ${AGENT_WORKER_LIMITS.maxConcurrent.min} and ${AGENT_WORKER_LIMITS.maxConcurrent.max}`,
    );
  }
  const maxWorkerDepth = args.optionalInteger("maxWorkerDepth");
  if (
    maxWorkerDepth !== undefined &&
    (maxWorkerDepth < AGENT_WORKER_LIMITS.maxDepth.min ||
      maxWorkerDepth > AGENT_WORKER_LIMITS.maxDepth.max)
  ) {
    throw new RangeError(
      `maxWorkerDepth must be between ${AGENT_WORKER_LIMITS.maxDepth.min} and ${AGENT_WORKER_LIMITS.maxDepth.max}`,
    );
  }
  return {
    ...(name === undefined ? {} : { name: name.trim() }),
    ...(instructions === undefined ? {} : { instructions }),
    ...(persona === undefined ? {} : { persona }),
    ...(runtime === undefined ? {} : { runtime }),
    ...(model === undefined ? {} : { model: model === "" ? null : model }),
    ...(thinkingLevel === undefined ? {} : { thinkingLevel }),
    ...(machineId === undefined
      ? {}
      : { machineId: machineId === "" ? null : machineId }),
    ...(plugins === undefined ? {} : { plugins: plugins as string[] }),
    ...(allowSpawnWorkers === undefined ? {} : { allowSpawnWorkers }),
    ...(maxConcurrentWorkers === undefined ? {} : { maxConcurrentWorkers }),
    ...(maxWorkerDepth === undefined ? {} : { maxWorkerDepth }),
  };
}
