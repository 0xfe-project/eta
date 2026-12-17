/**
 * Captain proposes an agent; the user's confirmation makes it.
 *
 * The two tools are Captain's alone. A proposal makes nothing: it is a pending `create_agent`
 * operation and a card in the conversation it came from, carrying the name, the purpose, the
 * instructions, the persona card it would wear and the model the user picked. Confirming makes the
 * agent, its workspace and its home project, and starts its instructions and persona histories;
 * rejecting makes nothing. A name another agent answers to stops it at both points, and a proposal
 * may not make a card of its own: the agent keeps the card's id, the card is left alone.
 *
 * Once the user decides, Captain is told in the conversation it proposed from. That message is for a
 * proposal only: an agent the user makes in the agent dialog is no operation, so nothing is said
 * about it.
 */
import type {
  CaptainAgentProposal,
  CaptainOperationView,
} from "@eta/client-contracts";
import type { AgentProposalInput } from "../src/captain/propose-agent";
import type { World } from "./support/world";
import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { captainProposalOf, isCaptainOutcome } from "@eta/client-contracts";
import { describe, expect, it } from "vitest";
import { agentHome } from "../src/agents/store";
import { availableModels, availableRuntimeModels } from "../src/captain/tools";
import { until } from "./support/client";
import { say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const options = { captain: true, tasks: { runs: false } } as const;

function counts(w: World): {
  agents: number;
  projects: number;
  conversations: number;
} {
  const one = (sql: string) => w.host.db.query<{ n: number }, []>(sql).get()!.n;
  return {
    agents: one("SELECT COUNT(*) AS n FROM agent"),
    projects: one("SELECT COUNT(*) AS n FROM project"),
    conversations: one("SELECT COUNT(*) AS n FROM conversation"),
  };
}

const one = <T>(w: World, sql: string, id: string): T | undefined =>
  w.host.db.query<T, [string]>(sql).get(id) ?? undefined;

const agentRow = (w: World, id: string) =>
  one<{
    name: string;
    instructions: string;
    persona: string;
    runtime: string;
    model: string | null;
    thinkingLevel: string | null;
    machineId: string | null;
    systemRole: string | null;
  }>(
    w,
    `SELECT name, instructions, persona, runtime, model,
            thinking_level AS thinkingLevel,
            machine_id AS machineId, system_role AS systemRole
       FROM agent WHERE id = ?`,
    id,
  );

const projectRow = (w: World, id: string) =>
  one<{
    machineId: string;
    path: string;
    name: string;
    kind: string;
    ownerAgentId: string;
  }>(
    w,
    `SELECT machine_id AS machineId, path, name, kind, owner_agent_id AS ownerAgentId
       FROM project WHERE id = ?`,
    id,
  );

const primaryId = (w: World) =>
  w.host.db
    .query<{ id: string }, []>("SELECT id FROM machine WHERE kind = 'primary'")
    .get()!.id;

const decide = async (w: World, operationId: string, decision: string) =>
  (
    (await w.client.call("captain", "decideOperation", {
      operationId,
      decision,
    })) as { operation: CaptainOperationView }
  ).operation;

/** The proposal card Captain's tool call left in its conversation. */
const cardOf = (w: World, conversationId: string) =>
  w
    .rows(conversationId)
    .map(captainProposalOf<CaptainAgentProposal>)
    .find((card) => card?.kind === "create_agent");

/** The message that told Captain how its agent proposal ended, as the conversation shows it. */
const outcomeOf = (w: World, conversationId: string) =>
  w.rows(conversationId).find(isCaptainOutcome);

/** A host with Captain and Ada, and Captain's agent proposals made through the service. */
async function setup(
  models?: ReturnType<typeof scriptedModels>["models"],
  runtimes?: () => Promise<import("@eta/client-contracts").AgentRuntimeInfo[]>,
) {
  const w = await world({
    ...options,
    ...(models ? { models } : {}),
    ...(runtimes
      ? { runtimes: { open: () => undefined, catalog: { list: runtimes } } }
      : {}),
  });
  const ada = await w.agent("Ada");
  const { conversationId: captain } = await w.host.product.captain.direct();
  await w.watch(captain);
  const captainId = w.host.product.captain.identity()!.agentId;
  const propose = (fields: Partial<AgentProposalInput> = {}) =>
    w.host.product.captain.proposals.propose(
      w.host.product.captain.propose.agent,
      {
        name: "Scout",
        purpose: "Watch the repository and say what changed.",
        instructions:
          "Watch the repository and report what changed each morning.",
        persona: "Executor",
        model: "openai:gpt-5",
        ...fields,
      },
      captain,
    );
  return { w, ada, captain, captainId, propose };
}

describe("propose_agent is Captain's", () => {
  it("is offered to Captain's session and to no other agent's", async () => {
    const { models, requests } = scriptedModels(() => say("Hello."));
    const { w, ada, captain } = await setup(models);
    const project = await w.project();
    const group = await w.group(project.id, [ada.id]);
    await w.watch(group.id);
    for (const id of [group.id, captain]) {
      const sent = await w.send(id, "Hi");
      await w.settled(id, sent.replies[0]!.id);
    }
    const tools = (agent: string) =>
      requests.find((request) => request.agent === agent)!.tools;
    expect(tools("Captain")).toContain("propose_agent");
    expect(tools("Captain")).toContain("propose_group");
    expect(tools("Captain")).toContain("list_models");
    expect(tools("Captain")).toContain("list_persona_cards");
    expect(tools("Ada")).not.toContain("propose_agent");
    expect(tools("Ada")).not.toContain("propose_group");
    expect(tools("Ada")).not.toContain("list_models");
    expect(tools("Ada")).not.toContain("list_persona_cards");
  });

  it("is always recorded in Captain's name", async () => {
    const { captainId, propose } = await setup();
    // Who proposed is not a caller's argument: the mechanism records the Captain this host has.
    const { operation } = await propose();
    expect(operation.actorAgentId).toBe(captainId);
  });
});

describe("the cards a proposal may wear", () => {
  it("are the built-in ones and the user's own, and one is worn by its id, not written", async () => {
    const { w, captain, propose } = await setup();
    const dir = join(w.host.dataDir, ".eta", "persona");
    await mkdir(dir, { recursive: true });
    const body = "# Reviewer\n\nReads a change and says what it breaks.\n";
    await writeFile(join(dir, "reviewer.persona.md"), body);

    const cards = await w.host.product.captain.listPersonaCards();
    const ids = cards.map((card) => card.id);
    expect(ids).toContain("Executor");
    expect(ids).toContain("reviewer");
    // The one line a chooser reads is the card's first line.
    expect(cards.find((card) => card.id === "reviewer")).toEqual({
      id: "reviewer",
      summary: "Reviewer",
    });

    const before = await readdir(dir);
    const { operation } = await propose({ persona: "reviewer" });
    expect(operation.payload).toMatchObject({ persona: "reviewer" });
    // The proposal carries the card's name, never its words: the body is read again when it is made.
    expect(operation.payload).not.toHaveProperty("personaContent");
    expect(w.host.product.captain.store.operation(operation.id)).toMatchObject({
      kind: "create_agent",
      status: "pending",
    });
    await until(() => cardOf(w, captain) !== undefined);
    expect(cardOf(w, captain)?.operationId).toBe(operation.id);

    const decided = await decide(w, operation.id, "approve");
    expect(decided.status).toBe("applied");
    const { agentId } = decided.result as { agentId: string };
    // The id, not the body: a session finds the card by it.
    expect(agentRow(w, agentId)?.persona).toBe("reviewer");
    // The card itself is untouched, and no card was written for the agent.
    expect(await readdir(dir)).toEqual(before);
  });
});

describe("an agent Captain proposes", () => {
  it("is only a card until the user creates it; then the agent and its workspace exist", async () => {
    const { w, captain, propose } = await setup();
    const start = counts(w);
    const { operation, messageId } = await propose();
    expect(counts(w)).toEqual(start);
    expect(operation).toMatchObject({
      kind: "create_agent",
      status: "pending",
    });

    await until(() => cardOf(w, captain) !== undefined);
    const card = cardOf(w, captain)!;
    expect(card.operationId).toBe(operation.id);
    expect(card.proposal.messageId).toBe(messageId);
    expect(card.proposal).toMatchObject({
      name: "Scout",
      purpose: "Watch the repository and say what changed.",
      instructions:
        "Watch the repository and report what changed each morning.",
      persona: "Executor",
      model: "openai:gpt-5",
      runtime: "eta",
      plugins: [],
      originConversationId: captain,
    });
    // The card and the Captain panel's list are the same record.
    expect(w.host.product.captain.store.operation(operation.id)).toMatchObject({
      kind: "create_agent",
      status: "pending",
    });

    const decided = await decide(w, operation.id, "approve");
    expect(decided.status).toBe("applied");
    const result = decided.result as {
      agentId: string;
      projectId: string;
      name: string;
    };
    expect(result.name).toBe("Scout");
    expect(agentRow(w, result.agentId)).toMatchObject({
      name: "Scout",
      instructions:
        "Watch the repository and report what changed each morning.",
      persona: "Executor",
      runtime: "eta",
      model: "openai:gpt-5",
      machineId: null,
      // Not Captain's: a proposal may not make a system role.
      systemRole: null,
    });
    expect(projectRow(w, result.projectId)).toMatchObject({
      machineId: primaryId(w),
      path: agentHome(w.host.dataDir, result.agentId),
      name: "Scout",
      kind: "agent_home",
      ownerAgentId: result.agentId,
    });
    expect(
      (await stat(agentHome(w.host.dataDir, result.agentId))).isDirectory(),
    ).toBe(true);
    expect(counts(w)).toEqual({
      ...start,
      agents: start.agents + 1,
      projects: start.projects + 1,
    });

    // Its instructions and its persona start their histories, as the agent dialog's do.
    const history = w.host.product.captain.store.promptHistory({
      subjectId: result.agentId,
    });
    expect(history.map((version) => version.kind).sort()).toEqual([
      "instructions",
      "persona",
    ]);
    expect(
      w.host.product.captain.store.latestPrompt(result.agentId, "instructions")
        ?.content,
    ).toBe("Watch the repository and report what changed each morning.");
    expect(
      w.host.product.captain.store.latestPrompt(result.agentId, "persona")
        ?.content,
    ).toBe("Executor");
  });

  it("cannot be made to carry a system role", async () => {
    const { w, captainId, propose } = await setup();
    const { operation } = await propose();
    const forged = w.host.product.captain.createOperation({
      kind: "create_agent",
      requiresApproval: true,
      actorAgentId: captainId,
      payload: { ...operation.payload, systemRole: "captain" },
    });
    const decided = await decide(w, forged.id, "approve");
    expect(decided).toMatchObject({ status: "failed" });
    expect(decided.error).toContain("system role");
  });
});

describe("how a decided proposal reaches Captain", () => {
  it("tells Captain the agent was created, with what it needs to assign work", async () => {
    const { w, captain, propose } = await setup();
    const { operation } = await propose();
    // Nothing is said while it is only a card: there is no decision yet.
    expect(outcomeOf(w, captain)).toBeUndefined();

    const decided = await decide(w, operation.id, "approve");
    const { agentId, projectId } = decided.result as {
      agentId: string;
      projectId: string;
    };
    await until(() => outcomeOf(w, captain) !== undefined);
    const told = outcomeOf(w, captain)!;
    expect(told).toMatchObject({
      author: "system",
      data: {
        captainOutcome: {
          operationId: operation.id,
          kind: "create_agent",
          status: "applied",
        },
      },
    });
    expect(told.text).toContain(`agentId: ${agentId}`);
    expect(told.text).toContain(`projectId: ${projectId}`);
  });

  it("says nothing was created when the user rejected it", async () => {
    const { w, captain, propose } = await setup();
    const start = counts(w);
    const { operation } = await propose();
    expect((await decide(w, operation.id, "reject")).status).toBe("rejected");
    await until(() => outcomeOf(w, captain) !== undefined);
    const told = outcomeOf(w, captain)!;
    expect(told.data).toMatchObject({
      captainOutcome: {
        operationId: operation.id,
        kind: "create_agent",
        status: "rejected",
      },
    });
    expect(told.text).toContain("rejected");
    expect(told.text).toContain("Nothing was created");
    expect(counts(w)).toEqual(start);
    // A rejected proposal cannot be confirmed after all.
    await expect(decide(w, operation.id, "approve")).rejects.toThrow(
      /rejected/,
    );
    expect(counts(w)).toEqual(start);
  });

  it("says so when the confirmation failed, and not as a creation", async () => {
    const { w, captain, propose } = await setup();
    const { operation } = await propose();
    // An agent of that name appears between the proposal and the confirmation.
    await w.agent("Scout");
    const start = counts(w);
    const decided = await decide(w, operation.id, "approve");
    expect(decided.status).toBe("failed");
    expect(counts(w)).toEqual(start);
    await until(() => outcomeOf(w, captain) !== undefined);
    const told = outcomeOf(w, captain)!;
    expect(told.data).toMatchObject({
      captainOutcome: {
        operationId: operation.id,
        kind: "create_agent",
        status: "failed",
      },
    });
    expect(told.text).toContain("already exists");
  });

  it("says nothing about an agent the user made in the agent dialog", async () => {
    const { w, captain } = await setup();
    const before = w.rows(captain).length;
    // The dialog's create is `agents.create` on the wire: not a proposal, no operation.
    await w.agent("Scout");
    expect(w.host.product.captain.store.operations()).toEqual([]);
    expect(outcomeOf(w, captain)).toBeUndefined();
    // Nothing reached Captain's conversation at all: it was not told, and not woken.
    expect(w.rows(captain).length).toBe(before);
  });
});
describe("what a proposal is refused for", () => {
  it("refuses a name that is empty or taken, a card that is not there, and what cannot be run", async () => {
    const { w, captain, propose } = await setup();
    await w.agent("Scout");
    const start = counts(w);
    const refused: [Partial<AgentProposalInput>, RegExp][] = [
      [{ name: "  " }, /needs a name/],
      [{ name: " scout " }, /already exists/],
      [{ purpose: "   " }, /needs a purpose/],
      [{ instructions: "  " }, /instructions must not be empty/],
      [{ persona: "Nobody" }, /no such persona card: Nobody/],
      [{ model: "" }, /needs a model/],
      [{ model: "gpt-5" }, /provider:modelId/],
      [
        {
          runtime: "claude",
          persona: "",
          machineId: primaryId(w),
          model: "openai:gpt-5",
        },
        /a claude agent runs/,
      ],
      [
        {
          runtime: "claude",
          persona: "default",
          machineId: primaryId(w),
          model: "claude:sonnet",
        },
        /cannot take a persona card/,
      ],
      [
        {
          runtime: "claude",
          persona: "",
          machineId: null,
          model: "claude:sonnet",
        },
        /must be pinned to a machine/,
      ],
      [{ plugins: ["nope"] }, /cannot be enabled/],
    ];
    // Every case gets a name of its own, so only the name cases are about the name.
    for (const [fields, reason] of refused)
      await expect(
        propose({ name: "Another", ...fields }),
        JSON.stringify(fields),
      ).rejects.toThrow(reason);
    expect(counts(w)).toEqual(start);
    expect(w.host.product.captain.store.operations()).toEqual([]);
    // Not even a card: a refused proposal is not recorded at all.
    expect(cardOf(w, captain)).toBeUndefined();
  });
});

describe("the persona of an agent Captain proposed", () => {
  it("is the card it was proposed with, in a real session of it", async () => {
    const { models, requests } = scriptedModels((request) =>
      say(`${request.agent} here`),
    );
    const { w, propose } = await setup(models);
    const dir = join(w.host.dataDir, ".eta", "persona");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "reviewer.persona.md"),
      "# Reviewer\n\nReads a change and says what it breaks, in one line.\n",
    );
    const { operation } = await propose({ name: "Rita", persona: "reviewer" });
    const decided = await decide(w, operation.id, "approve");
    const { agentId } = decided.result as { agentId: string };

    const project = await w.project();
    const group = await w.group(project.id, [agentId]);
    await w.watch(group.id);
    const sent = await w.send(group.id, "Look at this change.");
    await w.settled(group.id, sent.replies[0]!.id);

    const open = w.host.server.sessions
      .openSessions()
      .find((entry) => entry.meta.agentId === agentId)!;
    expect(open.meta.persona).toBe("reviewer");
    // Found by its id, not fallen back to the default card.
    expect(open.session.kernel.inspect().activePersonaNames).toEqual([
      "reviewer",
    ]);
    const asked = requests.find((request) => request.agent === "Rita")!;
    expect(asked.system).toContain(
      "Reads a change and says what it breaks, in one line.",
    );
  });
});

describe("list_models", () => {
  it("combines configured provider models with gateway subscription models and thinking capabilities", () => {
    const snapshots = new Map<string, { sections: Record<string, unknown> }>([
      [
        "providers",
        {
          sections: {
            config: {
              revision: 1,
              providers: [
                {
                  id: "openai",
                  name: "OpenAI",
                  kind: "openai-responses",
                  hasKey: true,
                  models: [
                    { id: "gpt-5", name: "GPT-5" },
                    {
                      id: "o3",
                      name: "o3",
                      reasoning: true,
                      reasoningEfforts: ["low", "medium", "high"],
                      thinkingMode: "both",
                    },
                  ],
                },
              ],
            },
          },
        },
      ],
      [
        "llm",
        {
          sections: {
            accounts: {
              ready: true,
              connectors: [{ id: "codex", name: "Codex", kind: "oauth" }],
              connections: [],
            },
            models: [
              {
                id: "gpt-5.4",
                name: "GPT-5.4",
                connector: "codex",
                available: true,
                reasoning: true,
                reasoningEfforts: ["medium", "high"],
              },
              {
                id: "grok-4",
                name: "Grok 4",
                connector: "xai",
                available: false,
                reason: {
                  code: "no_connection",
                  message: "Account not signed in",
                },
              },
            ],
          },
        },
      ],
    ]);
    const fakeServer = {
      wire: {
        snapshot: (target: string) => snapshots.get(target),
      },
    } as never;

    expect(availableModels(undefined)).toEqual([]);
    expect(availableModels(fakeServer)).toEqual([
      {
        id: "openai:gpt-5",
        provider: "openai",
        providerName: "OpenAI",
        name: "GPT-5",
        available: true,
        reasoning: false,
        thinkingLevels: ["off"],
      },
      {
        id: "openai:o3",
        provider: "openai",
        providerName: "OpenAI",
        name: "o3",
        available: true,
        reasoning: true,
        thinkingLevels: ["off", "low", "medium", "high"],
      },
      {
        id: "llm:gpt-5.4",
        provider: "llm",
        providerName: "Codex",
        name: "GPT-5.4",
        available: true,
        reasoning: true,
        thinkingLevels: ["medium", "high"],
      },
      {
        id: "llm:grok-4",
        provider: "llm",
        providerName: "xai",
        name: "Grok 4",
        available: false,
        reasoning: false,
        thinkingLevels: ["off"],
        unavailableReason: "no_connection",
      },
    ]);
  });

  it("lists external runtime models with thinking capabilities for primary and remote machines", async () => {
    const machines = new Map([
      [
        "m-primary",
        { id: "m-primary", name: "Primary", kind: "primary", status: "online" },
      ],
      [
        "m-remote",
        { id: "m-remote", name: "Remote", kind: "daemon", status: "online" },
      ],
      [
        "m-offline",
        { id: "m-offline", name: "Offline", kind: "daemon", status: "offline" },
      ],
    ]);
    const fakeDeps = {
      machines: { get: (id: string) => machines.get(id) } as never,
      runtimes: async () => [
        {
          id: "codex" as const,
          label: "Codex",
          status: "available" as const,
          models: [
            {
              id: "gpt-5",
              name: "GPT-5",
              default: true,
              efforts: ["low", "medium", "high"],
            },
            {
              id: "plain",
              name: "Plain",
              default: false,
              efforts: [],
            },
          ],
        },
      ],
      machineRuntimes: async () => [
        {
          id: "claude" as const,
          label: "Claude Code",
          status: "available" as const,
          models: [
            {
              id: "sonnet",
              name: "Sonnet",
              default: true,
              efforts: ["none", "high", "max"],
            },
          ],
        },
      ],
    };

    expect(await availableRuntimeModels(fakeDeps, "codex")).toEqual([
      {
        id: "codex:gpt-5",
        provider: "codex",
        providerName: "Codex",
        name: "GPT-5",
        available: true,
        default: true,
        reasoning: true,
        thinkingLevels: ["low", "medium", "high"],
      },
      {
        id: "codex:plain",
        provider: "codex",
        providerName: "Codex",
        name: "Plain",
        available: true,
        default: false,
        reasoning: false,
        thinkingLevels: [],
      },
    ]);

    expect(
      await availableRuntimeModels(fakeDeps, "claude", "m-remote"),
    ).toEqual([
      {
        id: "claude:sonnet",
        provider: "claude",
        providerName: "Claude Code",
        name: "Sonnet",
        available: true,
        default: true,
        reasoning: true,
        thinkingLevels: ["off", "high", "max"],
      },
    ]);

    await expect(
      availableRuntimeModels(fakeDeps, "claude", "m-missing"),
    ).rejects.toThrow(/no such machine/);
    await expect(
      availableRuntimeModels(fakeDeps, "claude", "m-offline"),
    ).rejects.toThrow(/Offline is offline/);
  });
});

describe("propose_agent thinkingLevel", () => {
  const declaringModels = () => {
    const { models } = scriptedModels(() => say("ok"));
    return {
      ...models,
      getModel(provider: string, id: string) {
        const model = models.getModel(provider, id);
        if (model === undefined) return undefined;
        if (id === "silent") return { ...model, id, reasoning: false };
        if (id !== "flash") return { ...model, id };
        return {
          ...model,
          id,
          thinkingLevelMap: {
            off: null,
            minimal: null,
            low: null,
            medium: null,
            high: "high",
            xhigh: null,
            max: "max",
          },
        };
      },
    } satisfies typeof models;
  };

  it("accepts a valid thinkingLevel, persists it on the card, and applies it on confirmation", async () => {
    const { w, captain, propose } = await setup(declaringModels());
    const { operation } = await propose({
      name: "Thinker",
      model: "fake:flash",
      thinkingLevel: "max",
    });
    expect(operation.payload).toMatchObject({ thinkingLevel: "max" });
    await until(() => cardOf(w, captain) !== undefined);
    expect(cardOf(w, captain)?.proposal).toMatchObject({
      thinkingLevel: "max",
    });

    const decided = await decide(w, operation.id, "approve");
    expect(decided.status).toBe("applied");
    const result = decided.result as { agentId: string };
    expect(agentRow(w, result.agentId)).toMatchObject({
      name: "Thinker",
      model: "fake:flash",
      thinkingLevel: "max",
    });
  });

  it("rejects unsupported or unknown thinkingLevel with allowed values", async () => {
    const { propose } = await setup(declaringModels());
    await expect(
      propose({
        name: "BadLevel",
        model: "fake:flash",
        thinkingLevel: "ultra",
      }),
    ).rejects.toThrow(
      /fake:flash does not take thinking level ultra; it takes high, max/,
    );
    await expect(
      propose({
        name: "SilentBad",
        model: "fake:silent",
        thinkingLevel: "high",
      }),
    ).rejects.toThrow(
      /fake:silent does not take thinking level high; it takes off/,
    );
    await expect(
      propose({
        name: "BogusLevel",
        model: "fake:flash",
        thinkingLevel: "bogus" as never,
      }),
    ).rejects.toThrow(
      /unknown thinking level bogus; fake:flash takes high, max/,
    );
  });

  it("validates thinkingLevel against external runtime model capabilities", async () => {
    const { w, propose } = await setup(undefined, async () => [
      {
        id: "codex",
        label: "Codex",
        status: "available",
        models: [
          {
            id: "gpt-5",
            name: "GPT-5",
            default: true,
            efforts: ["low", "medium", "high"],
          },
        ],
      },
    ]);
    const machineId = primaryId(w);
    await expect(
      propose({
        name: "BadCodex",
        runtime: "codex",
        persona: "",
        machineId,
        model: "codex:gpt-5",
        thinkingLevel: "xhigh",
      }),
    ).rejects.toThrow(
      /codex:gpt-5 does not take thinking level xhigh; it takes low, medium, high/,
    );

    const { operation } = await propose({
      name: "GoodCodex",
      runtime: "codex",
      persona: "",
      machineId,
      model: "codex:gpt-5",
      thinkingLevel: "high",
    });
    const decided = await decide(w, operation.id, "approve");
    expect(decided.status).toBe("applied");
    const result = decided.result as { agentId: string };
    expect(agentRow(w, result.agentId)).toMatchObject({
      name: "GoodCodex",
      runtime: "codex",
      model: "codex:gpt-5",
      thinkingLevel: "high",
    });
  });
});
