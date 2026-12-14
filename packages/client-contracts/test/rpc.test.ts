import type {
  ACP_ACTIONS,
  AcpArgs,
  AcpResults,
  AGENT_ACTIONS,
  AgentArgs,
  AgentResults,
  ARTIFACT_ACTIONS,
  ArtifactArgs,
  ArtifactResults,
  BILLING_ACTIONS,
  BillingArgs,
  BillingResults,
  BoardTaskStatus,
  CAPTAIN_ACTIONS,
  CaptainArgs,
  CaptainResults,
  CHANNEL_ACTIONS,
  ChannelArgs,
  ChannelResults,
  COMPUTER_ROOT_ACTIONS,
  ComputerArgs,
  ComputerResults,
  ConversationArgs,
  ConversationResults,
  DATA_ACTIONS,
  DataArgs,
  DataResults,
  DIAGNOSTICS_ACTIONS,
  DiagnosticsArgs,
  DiagnosticsResults,
  EtaRpcSchema,
  INBOX_ACTIONS,
  InboxArgs,
  InboxResults,
  LLM_ACTIONS,
  LlmArgs,
  LlmResults,
  MACHINE_ACTIONS,
  MachineArgs,
  MachineResults,
  McpArgs,
  McpFileView,
  McpResults,
  MemoryArgs,
  MemoryConsolidateResultView,
  MemoryInspectResult,
  MemoryResults,
  PLACES_ACTIONS,
  PlacesArgs,
  PlacesResults,
  PluginArgs,
  PluginResults,
  PROJECT_ACTIONS,
  ProjectArgs,
  ProjectDirectoryListing,
  ProjectFileContent,
  ProjectResults,
  PROVIDER_ACTIONS,
  ProviderArgs,
  ProviderResults,
  ROUTINE_ACTIONS,
  RoutineArgs,
  RoutineResults,
  RpcAction,
  RpcArgs,
  RpcResult,
  RpcTarget,
  SESSION_ACTIONS,
  SessionArgs,
  SessionResults,
  SKILL_ACTIONS,
  SkillArgs,
  SkillResults,
  TaskArgs,
  TaskResults,
  UPGRADE_ACTIONS,
  UpgradeArgs,
  UpgradeResults,
  UsageArgs,
  UsageQueryResult,
  UsageResults,
  UsageSubscriptionsResult,
} from "../src/index";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  CONVERSATION_ACTIONS,
  MCP_ACTIONS,
  MEMORY_ACTIONS,
  PLUGIN_ACTIONS,
  TASK_ACTIONS,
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
  it("keeps Args and Results action keys 1:1 across all 25 targets", () => {
    expectTypeOf<keyof AcpArgs>().toEqualTypeOf<keyof AcpResults>();
    expectTypeOf<keyof AgentArgs>().toEqualTypeOf<keyof AgentResults>();
    expectTypeOf<keyof ArtifactArgs>().toEqualTypeOf<keyof ArtifactResults>();
    expectTypeOf<keyof BillingArgs>().toEqualTypeOf<keyof BillingResults>();
    expectTypeOf<keyof CaptainArgs>().toEqualTypeOf<keyof CaptainResults>();
    expectTypeOf<keyof ChannelArgs>().toEqualTypeOf<keyof ChannelResults>();
    expectTypeOf<keyof ComputerArgs>().toEqualTypeOf<keyof ComputerResults>();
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
    expectTypeOf<(typeof COMPUTER_ROOT_ACTIONS)[number]>().toEqualTypeOf<
      RpcAction<"computer">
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
      ]),
    ).toHaveLength(10);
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

    expect(MCP_ACTIONS).toContain("servers");
    expect(MEMORY_ACTIONS).toContain("inspect");
    expect(USAGE_ACTIONS).toContain("query");
    expect(PLUGIN_ACTIONS).toContain("marketCatalog");
    expect(CONVERSATION_ACTIONS).toContain("resetContext");
    expect(TASK_ACTIONS).toContain("update");
  });
});
