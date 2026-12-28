import type { TRPCClient } from "@trpc/client";
import type {
  AcpArgs,
  AcpResults,
  AgentArgs,
  AgentResults,
  ArtifactArgs,
  ArtifactResults,
  BillingArgs,
  BillingResults,
  BoardTaskStatus,
  CaptainArgs,
  CaptainResults,
  ChannelArgs,
  ChannelResults,
  ConversationArgs,
  ConversationResults,
  DataArgs,
  DataResults,
  DiagnosticsArgs,
  DiagnosticsResults,
  EtaRpcSchema,
  InboxArgs,
  InboxResults,
  LlmArgs,
  LlmResults,
  MachineArgs,
  MachineResults,
  McpArgs,
  McpFileView,
  McpResults,
  MemoryArgs,
  MemoryConsolidateResultView,
  MemoryInspectResult,
  MemoryResults,
  PlacesArgs,
  PlacesResults,
  PluginArgs,
  PluginResults,
  ProjectArgs,
  ProjectDirectoryListing,
  ProjectFileContent,
  ProjectResults,
  ProviderArgs,
  ProviderResults,
  RoutineArgs,
  RoutineResults,
  RpcAction,
  RpcArgs,
  RpcResult,
  RpcTarget,
  SessionArgs,
  SessionResults,
  SkillArgs,
  SkillResults,
  TaskArgs,
  TaskResults,
  UpgradeArgs,
  UpgradeResults,
  UsageArgs,
  UsageQueryResult,
  UsageResults,
  UsageSubscriptionsResult,
} from "../src/index";
import type { EtaAppRouter, EtaTrpcErrorShape } from "../src/trpc";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  ACP_ACTIONS,
  AGENT_ACTIONS,
  ARTIFACT_ACTIONS,
  BILLING_ACTIONS,
  CAPTAIN_ACTIONS,
  CHANNEL_ACTIONS,
  CONVERSATION_ACTIONS,
  DATA_ACTIONS,
  DIAGNOSTICS_ACTIONS,
  INBOX_ACTIONS,
  LLM_ACTIONS,
  MACHINE_ACTIONS,
  MANAGED_GROUP_DIR,
  managedGroupDisplayPath,
  managedGroupSlug,
  MCP_ACTIONS,
  MEMORY_ACTIONS,
  PLACES_ACTIONS,
  PLUGIN_ACTIONS,
  PROJECT_ACTIONS,
  PROVIDER_ACTIONS,
  ROUTINE_ACTIONS,
  RPC_METHOD_KINDS,
  SESSION_ACTIONS,
  SKILL_ACTIONS,
  TASK_ACTIONS,
  UPGRADE_ACTIONS,
  USAGE_ACTIONS,
} from "../src/index";

function typedRpc<T extends RpcTarget, A extends RpcAction<T>>(
  target: T,
  action: A,
  args: RpcArgs<T, A>,
): Promise<RpcResult<T, A>> {
  return Promise.resolve({ target, action, args } as unknown as RpcResult<
    T,
    A
  >);
}

describe("etaRpcSchema type contracts", () => {
  it("keeps Args and Results action keys 1:1 across all 24 targets", () => {
    expectTypeOf<keyof AcpArgs>().toEqualTypeOf<keyof AcpResults>();
    expectTypeOf<keyof AgentArgs>().toEqualTypeOf<keyof AgentResults>();
    expectTypeOf<keyof ArtifactArgs>().toEqualTypeOf<keyof ArtifactResults>();
    expectTypeOf<keyof BillingArgs>().toEqualTypeOf<keyof BillingResults>();
    expectTypeOf<keyof CaptainArgs>().toEqualTypeOf<keyof CaptainResults>();
    expectTypeOf<keyof ChannelArgs>().toEqualTypeOf<keyof ChannelResults>();
    expectTypeOf<keyof ConversationArgs>().toEqualTypeOf<
      keyof ConversationResults
    >();
    expectTypeOf<keyof DataArgs>().toEqualTypeOf<keyof DataResults>();
    expectTypeOf<keyof DiagnosticsArgs>().toEqualTypeOf<
      keyof DiagnosticsResults
    >();
    expectTypeOf<keyof InboxArgs>().toEqualTypeOf<keyof InboxResults>();
    expectTypeOf<keyof LlmArgs>().toEqualTypeOf<keyof LlmResults>();
    expectTypeOf<keyof MachineArgs>().toEqualTypeOf<keyof MachineResults>();
    expectTypeOf<keyof McpArgs>().toEqualTypeOf<keyof McpResults>();
    expectTypeOf<keyof MemoryArgs>().toEqualTypeOf<keyof MemoryResults>();
    expectTypeOf<keyof PlacesArgs>().toEqualTypeOf<keyof PlacesResults>();
    expectTypeOf<keyof PluginArgs>().toEqualTypeOf<keyof PluginResults>();
    expectTypeOf<keyof ProjectArgs>().toEqualTypeOf<keyof ProjectResults>();
    expectTypeOf<keyof ProviderArgs>().toEqualTypeOf<keyof ProviderResults>();
    expectTypeOf<keyof RoutineArgs>().toEqualTypeOf<keyof RoutineResults>();
    expectTypeOf<keyof SessionArgs>().toEqualTypeOf<keyof SessionResults>();
    expectTypeOf<keyof SkillArgs>().toEqualTypeOf<keyof SkillResults>();
    expectTypeOf<keyof TaskArgs>().toEqualTypeOf<keyof TaskResults>();
    expectTypeOf<keyof UpgradeArgs>().toEqualTypeOf<keyof UpgradeResults>();
    expectTypeOf<keyof UsageArgs>().toEqualTypeOf<keyof UsageResults>();
  });

  it("matches every exported *_ACTIONS list to EtaRpcSchema action unions", () => {
    expectTypeOf<(typeof ACP_ACTIONS)[number]>().toEqualTypeOf<
      RpcAction<"acp">
    >();
    expectTypeOf<(typeof AGENT_ACTIONS)[number]>().toEqualTypeOf<
      RpcAction<"agents">
    >();
    expectTypeOf<(typeof ARTIFACT_ACTIONS)[number]>().toEqualTypeOf<
      RpcAction<"artifacts">
    >();
    expectTypeOf<(typeof BILLING_ACTIONS)[number]>().toEqualTypeOf<
      RpcAction<"billing">
    >();
    expectTypeOf<(typeof CAPTAIN_ACTIONS)[number]>().toEqualTypeOf<
      RpcAction<"captain">
    >();
    expectTypeOf<(typeof CHANNEL_ACTIONS)[number]>().toEqualTypeOf<
      RpcAction<"channels">
    >();
    expectTypeOf<(typeof CONVERSATION_ACTIONS)[number]>().toEqualTypeOf<
      RpcAction<"conversations">
    >();
    expectTypeOf<(typeof DATA_ACTIONS)[number]>().toEqualTypeOf<
      RpcAction<"data">
    >();
    expectTypeOf<(typeof DIAGNOSTICS_ACTIONS)[number]>().toEqualTypeOf<
      RpcAction<"diagnostics">
    >();
    expectTypeOf<(typeof INBOX_ACTIONS)[number]>().toEqualTypeOf<
      RpcAction<"inbox">
    >();
    expectTypeOf<(typeof LLM_ACTIONS)[number]>().toEqualTypeOf<
      RpcAction<"llm">
    >();
    expectTypeOf<(typeof MACHINE_ACTIONS)[number]>().toEqualTypeOf<
      RpcAction<"machines">
    >();
    expectTypeOf<(typeof MCP_ACTIONS)[number]>().toEqualTypeOf<
      RpcAction<"mcp">
    >();
    expectTypeOf<(typeof MEMORY_ACTIONS)[number]>().toEqualTypeOf<
      RpcAction<"memory">
    >();
    expectTypeOf<(typeof PLACES_ACTIONS)[number]>().toEqualTypeOf<
      RpcAction<"places">
    >();
    expectTypeOf<(typeof PLUGIN_ACTIONS)[number]>().toEqualTypeOf<
      RpcAction<"plugins">
    >();
    expectTypeOf<(typeof PROJECT_ACTIONS)[number]>().toEqualTypeOf<
      RpcAction<"projects">
    >();
    expectTypeOf<(typeof PROVIDER_ACTIONS)[number]>().toEqualTypeOf<
      RpcAction<"providers">
    >();
    expectTypeOf<(typeof ROUTINE_ACTIONS)[number]>().toEqualTypeOf<
      RpcAction<"routines">
    >();
    expectTypeOf<(typeof SESSION_ACTIONS)[number]>().toEqualTypeOf<
      RpcAction<"sessions">
    >();
    expectTypeOf<(typeof SKILL_ACTIONS)[number]>().toEqualTypeOf<
      RpcAction<"skills">
    >();
    expectTypeOf<(typeof TASK_ACTIONS)[number]>().toEqualTypeOf<
      RpcAction<"tasks">
    >();
    expectTypeOf<(typeof UPGRADE_ACTIONS)[number]>().toEqualTypeOf<
      RpcAction<"upgrade">
    >();
    expectTypeOf<(typeof USAGE_ACTIONS)[number]>().toEqualTypeOf<
      RpcAction<"usage">
    >();
  });

  it("infers exact RpcArgs and RpcResult for representative targets", async () => {
    expectTypeOf<RpcTarget>().toEqualTypeOf<keyof EtaRpcSchema>();

    const usageQuery = typedRpc("usage", "query", {
      window: "7d",
      provider: null,
    });
    expectTypeOf(usageQuery).toEqualTypeOf<Promise<UsageQueryResult>>();

    const usageSubs = typedRpc("usage", "subscriptions", { fresh: true });
    expectTypeOf(usageSubs).toEqualTypeOf<Promise<UsageSubscriptionsResult>>();

    const memInspect = typedRpc("memory", "inspect", {
      scope: "project",
      projectId: "proj-1",
      includeArchived: true,
    });
    expectTypeOf(memInspect).toEqualTypeOf<Promise<MemoryInspectResult>>();

    const memConsolidate = typedRpc("memory", "consolidate", {
      scope: "agent",
      agentId: "agent-1",
      force: true,
    });
    expectTypeOf(memConsolidate).toEqualTypeOf<
      Promise<MemoryConsolidateResultView>
    >();

    const dir = typedRpc("projects", "directory", {
      projectId: "p1",
      path: "src",
    });
    expectTypeOf(dir).toEqualTypeOf<Promise<ProjectDirectoryListing>>();

    const file = typedRpc("projects", "readFile", {
      projectId: "p1",
      path: "README.md",
    });
    expectTypeOf(file).toEqualTypeOf<Promise<ProjectFileContent>>();

    const mcpServers = typedRpc("mcp", "servers", {
      scope: { kind: "global" },
    });
    expectTypeOf(mcpServers).toEqualTypeOf<Promise<McpFileView>>();

    const taskUpdate = typedRpc("tasks", "update", {
      taskId: "t1",
      status: "done" satisfies BoardTaskStatus,
    });
    expectTypeOf(taskUpdate).toEqualTypeOf<Promise<TaskResults["update"]>>();

    const convReset = typedRpc("conversations", "resetContext", {
      conversationId: "c1",
    });
    expectTypeOf(convReset).toEqualTypeOf<Promise<{ cleared: number }>>();

    const catalog = typedRpc("plugins", "marketCatalog", { mode: "cached" });
    expectTypeOf(catalog).toEqualTypeOf<
      Promise<PluginResults["marketCatalog"]>
    >();

    const cancelRun = typedRpc("routines", "cancelRun", { routineId: "r1" });
    expectTypeOf(cancelRun).toEqualTypeOf<
      Promise<RoutineResults["cancelRun"]>
    >();

    const confirmRoutineDraft = typedRpc("routines", "confirmDraft", {
      conversationId: "c1",
      messageId: "m1",
    });
    expectTypeOf(confirmRoutineDraft).toEqualTypeOf<
      Promise<RoutineResults["confirmDraft"]>
    >();

    const discardRoutineDraft = typedRpc("routines", "discardDraft", {
      conversationId: "c1",
      messageId: "m1",
    });
    expectTypeOf(discardRoutineDraft).toEqualTypeOf<
      Promise<RoutineResults["discardDraft"]>
    >();

    expect(
      await Promise.all([
        usageQuery,
        usageSubs,
        memInspect,
        memConsolidate,
        dir,
        file,
        mcpServers,
        taskUpdate,
        convReset,
        catalog,
        cancelRun,
        confirmRoutineDraft,
        discardRoutineDraft,
      ]),
    ).toHaveLength(13);
  });

  it("rejects mismatched targets, actions, and argument shapes at compile time", () => {
    // @ts-expect-error Unknown RPC target must be rejected
    void typedRpc("unknownTarget", "ping", {});

    // @ts-expect-error Unknown action on valid target must be rejected
    void typedRpc("usage", "nonExistent", {});

    const badTerminalInput = { terminalId: "t1", text: "ls\n" };
    // @ts-expect-error Bug #920 guard: terminalInput requires `data`, not `text`
    void typedRpc("projects", "terminalInput", badTerminalInput);

    // @ts-expect-error mcp.servers expects `{ scope: McpFileScope }`, not a bare scope
    void typedRpc("mcp", "servers", { kind: "global" });

    // @ts-expect-error memory.inspect for project scope requires projectId, not agentId
    void typedRpc("memory", "inspect", { scope: "project", agentId: "a1" });

    expect(CONVERSATION_ACTIONS).toContain("cancelWatch");
    expect(MCP_ACTIONS).toContain("servers");
    expect(MEMORY_ACTIONS).toContain("inspect");
    expect(USAGE_ACTIONS).toContain("query");
    expect(PLUGIN_ACTIONS).toContain("marketCatalog");
    expect(CONVERSATION_ACTIONS).toContain("resetContext");
    expect(CONVERSATION_ACTIONS).toContain("releaseSession");
    expect(TASK_ACTIONS).toContain("update");
  });

  it("keeps RPC_METHOD_KINDS exhaustive across all 24 targets and *_ACTIONS lists", () => {
    const actionLists = {
      acp: ACP_ACTIONS,
      agents: AGENT_ACTIONS,
      artifacts: ARTIFACT_ACTIONS,
      billing: BILLING_ACTIONS,
      captain: CAPTAIN_ACTIONS,
      channels: CHANNEL_ACTIONS,
      conversations: CONVERSATION_ACTIONS,
      data: DATA_ACTIONS,
      diagnostics: DIAGNOSTICS_ACTIONS,
      inbox: INBOX_ACTIONS,
      llm: LLM_ACTIONS,
      machines: MACHINE_ACTIONS,
      mcp: MCP_ACTIONS,
      memory: MEMORY_ACTIONS,
      places: PLACES_ACTIONS,
      plugins: PLUGIN_ACTIONS,
      projects: PROJECT_ACTIONS,
      providers: PROVIDER_ACTIONS,
      routines: ROUTINE_ACTIONS,
      sessions: SESSION_ACTIONS,
      skills: SKILL_ACTIONS,
      tasks: TASK_ACTIONS,
      upgrade: UPGRADE_ACTIONS,
      usage: USAGE_ACTIONS,
    } satisfies Record<RpcTarget, readonly string[]>;

    expect(Object.keys(RPC_METHOD_KINDS).sort()).toEqual(
      Object.keys(actionLists).sort(),
    );
    for (const [target, actions] of Object.entries(actionLists)) {
      const kinds = RPC_METHOD_KINDS[target as RpcTarget] as Record<
        string,
        string
      >;
      expect(Object.keys(kinds).sort()).toEqual([...actions].sort());
      for (const kind of Object.values(kinds)) {
        expect(kind === "query" || kind === "mutation").toBe(true);
      }
    }
    expect(RPC_METHOD_KINDS.conversations.cancelWatch).toBe("mutation");
    expect(RPC_METHOD_KINDS.routines.confirmDraft).toBe("mutation");
    expect(RPC_METHOD_KINDS.routines.discardDraft).toBe("mutation");
    expect(RPC_METHOD_KINDS.usage.query).toBe("query");
    expect(RPC_METHOD_KINDS.memory.inspect).toBe("query");
    expect(RPC_METHOD_KINDS.memory.setSettings).toBe("mutation");
    expect(RPC_METHOD_KINDS.tasks.update).toBe("mutation");
    expect(RPC_METHOD_KINDS.conversations.releaseSession).toBe("mutation");
    expect(RPC_METHOD_KINDS.projects.createManaged).toBe("mutation");
  });

  it("sanitizes managed group slugs and preview paths across POSIX and Windows", () => {
    expect(MANAGED_GROUP_DIR).toBe("group");
    expect(managedGroupSlug("Q2 Release Plan")).toBe("q2-release-plan");
    expect(managedGroupSlug("Q2 发布计划")).toBe("q2-发布计划");
    expect(managedGroupSlug("  Hello,  World!!  ")).toBe("hello-world");
    expect(managedGroupSlug("")).toBe("group");
    expect(managedGroupSlug("   ---   ")).toBe("group");
    expect(managedGroupSlug(".")).toBe("group");
    expect(managedGroupSlug("..")).toBe("group");
    expect(managedGroupSlug("../../etc/passwd")).toBe("etc-passwd");
    expect(managedGroupSlug("a\\b\0c")).toBe("a-b-c");
    expect(managedGroupSlug("CON")).toBe("con-group");
    expect(managedGroupSlug("nul")).toBe("nul-group");
    expect(managedGroupSlug("com1")).toBe("com1-group");
    expect(managedGroupSlug("lpt9")).toBe("lpt9-group");
    const longCjk = "计".repeat(80);
    expect(Array.from(managedGroupSlug(longCjk))).toHaveLength(48);
    expect(managedGroupSlug(`${"a".repeat(47)}-b`)).toBe("a".repeat(47));

    expect(managedGroupDisplayPath("Q2 发布计划", "posix")).toBe(
      "~/.eta/group/q2-发布计划",
    );
    expect(managedGroupDisplayPath("Q2 Plan", "win32")).toBe(
      "~\\.eta\\group\\q2-plan",
    );
    expect(
      managedGroupDisplayPath("   ", "posix", { placeholder: "<group>" }),
    ).toBe("~/.eta/group/<group>");
    expect(
      managedGroupDisplayPath("", "win32", { placeholder: "<group>" }),
    ).toBe("~\\.eta\\group\\<group>");
    expect(managedGroupDisplayPath("")).toBe("~/.eta/group/group");
  });

  it("infers EtaAppRouter query/mutate procedures and _raw.dispatch on TRPCClient", () => {
    type Client = TRPCClient<EtaAppRouter, { silent?: boolean }>;
    const client = {} as Client;
    const assertTypes = (run: boolean) => {
      if (!run) return;
      const usagePromise = client.usage.query.query(
        { window: "7d", provider: null },
        { context: { silent: true } },
      );
      expectTypeOf(usagePromise).resolves.toEqualTypeOf<UsageQueryResult>();

      const mcpPromise = client.mcp.servers.query({
        scope: { kind: "global" },
      });
      expectTypeOf(mcpPromise).resolves.toEqualTypeOf<McpFileView>();

      const memMutate = client.memory.consolidate.mutate({
        scope: "agent",
        agentId: "a1",
        force: true,
      });
      expectTypeOf(
        memMutate,
      ).resolves.toEqualTypeOf<MemoryConsolidateResultView>();

      const rawPromise = client._raw.dispatch.mutate({
        target: "custom",
        action: "ping",
        args: { ok: true },
      });
      expectTypeOf(rawPromise).resolves.toEqualTypeOf<unknown>();

      // @ts-expect-error usage.query is a query procedure, not a mutation
      void client.usage.query.mutate({ window: "7d", provider: null });
      // @ts-expect-error tasks.update is a mutation procedure, not a query
      void client.tasks.update.query({ taskId: "t1", status: "done" });
    };
    assertTypes(false);
    expectTypeOf<EtaTrpcErrorShape["data"]["etaProblem"]>().toEqualTypeOf<
      { code: string; params?: Record<string, string | number> } | undefined
    >();
  });
});
