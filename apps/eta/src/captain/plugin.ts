import type {
  CaptainPromptKind,
  CaptainSettingsView,
} from "@eta/client-contracts";
import type { ConversationPolicies } from "../conversations/policy";
import type { ConversationStore } from "../conversations/store";
import type { CaptainService } from "./service";
import { checkAvatarSeed } from "../agents/create";
import { thinkingLevelField } from "../agents/thinking";
import { Args, productPlugin, publish } from "../wire";
import { captainPolicy } from "./policy";

export interface CaptainPluginDeps {
  service: CaptainService;
  /** Where Captain's kind of conversation is registered while the plugin runs. */
  policies: ConversationPolicies;
  conversations: ConversationStore;
  changed: (conversationIds?: readonly string[]) => void;
}

const PROMPT_KINDS: readonly CaptainPromptKind[] = [
  "instructions",
  "persona",
  "base",
];

export function captainPlugin(deps: CaptainPluginDeps, applied: () => void) {
  const { service } = deps;
  return productPlugin(
    "captain",
    ({ wire }) => {
      const offs = [
        deps.policies.register(
          captainPolicy({ conversations: deps.conversations }),
        ),
        publish(
          wire,
          "captain",
          {
            identity: () => service.published() ?? null,
            assignments: () => service.store.assignments(),
            operations: () => service.store.operations(),
            // Captain raises no alerts any more. Clients from before that read this section and
            // added its unread rows to the sidebar count; an empty list keeps their count to the
            // approvals waiting and their alerts block empty, rather than showing old rows forever.
            notifications: () => [],
            memoryPauses: () => service.store.memoryPauses(),
            settings: () => service.settings(),
          },
          { eager: true },
        ),

        wire.handle("captain", "ensure", async () => ({
          result: await service.ensure(),
        })),

        wire.handle("captain", "direct", async () => ({
          result: await service.direct(),
        })),

        wire.handle("captain", "setModel", async (call) => {
          const args = new Args(call);
          const saved = await service.setModel(
            args.string("model"),
            thinkingLevelField(args.nullableString("thinkingLevel")),
          );
          return {
            result: {
              identity: saved.identity,
              ...(saved.thinkingCleared === undefined
                ? {}
                : { thinkingCleared: saved.thinkingCleared }),
            },
          };
        }),

        wire.handle("captain", "setAvatar", async (call) => {
          const avatarSeed = new Args(call).string("avatarSeed");
          checkAvatarSeed(avatarSeed);
          return { result: { identity: await service.setAvatar(avatarSeed) } };
        }),

        wire.handle("captain", "assign", async (call) => {
          const args = new Args(call);
          const mode = args.optionalString("mode");
          if (mode !== undefined && mode !== "queue" && mode !== "steer")
            throw new Error("captain.assign: mode must be queue or steer");
          const rawAgentIds = (call.args as { agentIds?: unknown } | undefined)
            ?.agentIds;
          const requestId = args.optionalString("requestId");
          const result = await service.assign({
            conversationId: args.string("conversationId"),
            text: args.string("text"),
            ...(rawAgentIds === undefined
              ? {}
              : { agentIds: args.strings("agentIds") }),
            ...(mode === undefined ? {} : { mode }),
            rootMessageId: args.nullableString("rootMessageId") ?? null,
            ...(requestId === undefined ? {} : { requestId }),
          });
          return { result };
        }),

        wire.handle("captain", "decideOperation", async (call) => {
          const args = new Args(call);
          const decision = args.string("decision");
          if (decision !== "approve" && decision !== "reject")
            throw new Error(
              "captain.decideOperation: decision must be approve or reject",
            );
          return {
            result: {
              operation: await service.decideOperation(
                args.string("operationId"),
                decision,
              ),
            },
          };
        }),

        wire.handle("captain", "setMemoryPaused", (call) => {
          const args = new Args(call);
          const scopeType = args.string("scopeType");
          if (scopeType !== "conversation" && scopeType !== "task")
            throw new Error(
              "captain.setMemoryPaused: scopeType must be conversation or task",
            );
          const paused = args.optionalBoolean("paused");
          if (paused === undefined)
            throw new Error("captain.setMemoryPaused: paused is required");
          return {
            result: {
              pause: service.setMemoryPaused({
                scopeType,
                scopeId: args.string("scopeId"),
                paused,
                updatedBy: null,
              }),
            },
          };
        }),

        wire.handle("captain", "promptHistory", (call) => {
          const args = new Args(call);
          const kind = args.optionalString("kind");
          if (kind !== undefined && !PROMPT_KINDS.includes(kind as never))
            throw new Error("captain.promptHistory: invalid kind");
          return {
            result: {
              versions: service.promptHistory({
                subjectId: args.optionalString("subjectId"),
                ...(kind === undefined
                  ? {}
                  : { kind: kind as CaptainPromptKind }),
                limit: args.optionalInteger("limit"),
              }),
            },
          };
        }),

        wire.handle("captain", "setPrompt", (call) => {
          const args = new Args(call);
          const kind = args.string("kind") as CaptainPromptKind;
          if (!PROMPT_KINDS.includes(kind))
            throw new Error("captain.setPrompt: invalid kind");
          const captainId = service.identity()?.agentId;
          const subjectId = args.string("subjectId");
          if (kind === "base" || subjectId === captainId)
            throw new Error(
              "the base prompt and Captain's own prompt require an approved Captain operation",
            );
          return {
            result: {
              version: service.setPrompt({
                subjectId,
                kind,
                content: args.string("content"),
                actorAgentId: null,
              }),
            },
          };
        }),

        wire.handle("captain", "rollbackPrompt", (call) => {
          const args = new Args(call);
          const kind = args.string("kind") as CaptainPromptKind;
          if (!PROMPT_KINDS.includes(kind))
            throw new Error("captain.rollbackPrompt: invalid kind");
          const captainId = service.identity()?.agentId;
          const subjectId = args.string("subjectId");
          if (kind === "base" || subjectId === captainId)
            throw new Error(
              "the base prompt and Captain's own prompt require an approved Captain operation",
            );
          return {
            result: {
              version: service.rollbackPrompt({
                subjectId,
                kind,
                version: args.integer("version"),
                actorAgentId: null,
              }),
            },
          };
        }),

        wire.handle("captain", "setSetting", (call) => {
          const args = new Args(call);
          const key = args.string("key") as keyof CaptainSettingsView;
          const raw = (call.args as { value?: unknown }).value;
          return {
            result: {
              setting: service.setSetting(key, raw, null),
            },
          };
        }),

        wire.handle("captain", "settingHistory", (call) => {
          const args = new Args(call);
          const key = args.string("key") as keyof CaptainSettingsView;
          return {
            result: {
              versions: service.settingHistory(
                key,
                args.optionalInteger("limit"),
              ),
            },
          };
        }),

        wire.handle("captain", "rollbackSetting", (call) => {
          const args = new Args(call);
          const key = args.string("key") as keyof CaptainSettingsView;
          return {
            result: {
              setting: service.rollbackSetting(
                key,
                args.integer("version"),
                null,
              ),
            },
          };
        }),

        wire.handle("captain", "markNotificationRead", (call) => {
          const notificationId = new Args(call).string("notificationId");
          if (!service.store.markNotificationRead(notificationId))
            throw new Error("no such notification");
          deps.changed();
          return { result: { notificationId } };
        }),
      ];
      return () => {
        for (const off of offs.splice(0)) off();
      };
    },
    applied,
  );
}
