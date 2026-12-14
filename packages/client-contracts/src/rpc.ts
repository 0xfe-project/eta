import type { AcpArgs, AcpResults } from "./acp";
import type { ArtifactArgs, ArtifactResults } from "./artifacts";
import type { DataArgs, DataResults } from "./backups";
import type { CaptainArgs, CaptainResults } from "./captain";
import type { ChannelArgs, ChannelResults } from "./channels";
import type { ComputerArgs, ComputerResults } from "./computer";
import type { DiagnosticsArgs, DiagnosticsResults } from "./diagnostics";
import type { InboxArgs, InboxResults } from "./inbox";
import type { LlmArgs, LlmResults } from "./llm";
import type { McpArgs, McpResults } from "./mcp";
import type { MemoryArgs, MemoryResults } from "./memory";
import type {
  BillingArgs,
  BillingResults,
  ProviderArgs,
  ProviderResults,
  SessionArgs,
  SessionResults,
} from "./operations";
import type { PlacesArgs, PlacesResults } from "./places";
import type { PluginArgs, PluginResults } from "./plugins";
import type {
  AgentArgs,
  AgentResults,
  ConversationArgs,
  ConversationResults,
  MachineArgs,
  MachineResults,
  ProjectArgs,
  ProjectResults,
  UpgradeArgs,
  UpgradeResults,
} from "./product";
import type { RoutineArgs, RoutineResults } from "./routines";
import type { SkillArgs, SkillResults } from "./skill-files";
import type { TaskArgs, TaskResults } from "./tasks";
import type { UsageArgs, UsageResults } from "./usage";

export interface RpcMethod<TArgs, TResult> {
  args: TArgs;
  result: TResult;
}

type RpcTargetMethods<
  TArgsMap extends Record<keyof TResultsMap, unknown>,
  TResultsMap extends Record<keyof TArgsMap, unknown>,
> = {
  [K in keyof TArgsMap & keyof TResultsMap]: RpcMethod<
    TArgsMap[K],
    TResultsMap[K]
  >;
};

/** Client RPC schema mapping every target and action to its argument and result types. */
export interface EtaRpcSchema {
  acp: RpcTargetMethods<AcpArgs, AcpResults>;
  agents: RpcTargetMethods<AgentArgs, AgentResults>;
  artifacts: RpcTargetMethods<ArtifactArgs, ArtifactResults>;
  billing: RpcTargetMethods<BillingArgs, BillingResults>;
  captain: RpcTargetMethods<CaptainArgs, CaptainResults>;
  channels: RpcTargetMethods<ChannelArgs, ChannelResults>;
  computer: RpcTargetMethods<ComputerArgs, ComputerResults>;
  conversations: RpcTargetMethods<ConversationArgs, ConversationResults>;
  data: RpcTargetMethods<DataArgs, DataResults>;
  diagnostics: RpcTargetMethods<DiagnosticsArgs, DiagnosticsResults>;
  inbox: RpcTargetMethods<InboxArgs, InboxResults>;
  llm: RpcTargetMethods<LlmArgs, LlmResults>;
  machines: RpcTargetMethods<MachineArgs, MachineResults>;
  mcp: RpcTargetMethods<McpArgs, McpResults>;
  memory: RpcTargetMethods<MemoryArgs, MemoryResults>;
  places: RpcTargetMethods<PlacesArgs, PlacesResults>;
  plugins: RpcTargetMethods<PluginArgs, PluginResults>;
  projects: RpcTargetMethods<ProjectArgs, ProjectResults>;
  providers: RpcTargetMethods<ProviderArgs, ProviderResults>;
  routines: RpcTargetMethods<RoutineArgs, RoutineResults>;
  sessions: RpcTargetMethods<SessionArgs, SessionResults>;
  skills: RpcTargetMethods<SkillArgs, SkillResults>;
  tasks: RpcTargetMethods<TaskArgs, TaskResults>;
  upgrade: RpcTargetMethods<UpgradeArgs, UpgradeResults>;
  usage: RpcTargetMethods<UsageArgs, UsageResults>;
}

export type RpcTarget = keyof EtaRpcSchema;

export type RpcAction<T extends RpcTarget> = keyof EtaRpcSchema[T] & string;

export type RpcArgs<T extends RpcTarget, A extends RpcAction<T>> =
  EtaRpcSchema[T][A] extends RpcMethod<infer Args, unknown> ? Args : never;

export type RpcResult<T extends RpcTarget, A extends RpcAction<T>> =
  EtaRpcSchema[T][A] extends RpcMethod<unknown, infer Result> ? Result : never;
