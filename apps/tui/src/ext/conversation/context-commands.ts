import type {
  CompactResult,
  MemberView,
  RuntimeCompaction,
} from "@eta/client-contracts";
import type {
  LayerHandle,
  ShellContext,
  SlashCommand,
} from "../../extensions/types";

import type { ListItem } from "../../ui/components/list";
import type { Feed } from "./feed/store";
import { matchesKey } from "@earendil-works/pi-tui";
import { LayerView } from "../../ui/components/layer-view";
import { Lines } from "../../ui/components/lines";
import { List } from "../../ui/components/list";
import { decisionGuard } from "../../ui/decision-guard";
import { controlMessages } from "./control-messages";
import { namedMembers } from "./facts";
import { feedFor } from "./feed/store";
import { frontConversation, texts } from "./front";

interface Holder {
  id: string;
  name: string;
  sessionId: string;
  busy: boolean;
}

const isBusy = (member: MemberView) => member.status !== "idle";

function holdersOf(feed: Feed): Holder[] {
  const state = feed.store.getState();
  const names = namedMembers(state);
  return state.members.flatMap((member, at) =>
    member.sessionId === null
      ? []
      : [
          {
            id: member.agentId,
            name: names[at]!.name,
            sessionId: member.sessionId,
            busy: isBusy(member),
          },
        ],
  );
}

type FailedOutcome = Exclude<RuntimeCompaction["outcome"], "completed">;

const WHY: Record<FailedOutcome, keyof (typeof controlMessages)["en"]> = {
  empty: "compactEmpty",
  busy: "compactBusy",
  unsupported: "compactUnsupported",
  aborted: "compactAborted",
  failed: "compactFailed",
  unconfirmed: "compactUnconfirmed",
};

async function compact(ctx: ShellContext, holder: Holder): Promise<void> {
  const t = ctx.messages(controlMessages);
  const { name } = holder;
  if (holder.busy) {
    ctx.notify(t("stillReplying", { name }), "warning");
    return;
  }
  ctx.notify(t("compacting", { name }));
  const { compacted, runtime } = await ctx.wire.call<CompactResult>(
    "sessions",
    "compact",
    { session: holder.sessionId },
  );
  if (compacted) {
    ctx.notify(t("compacted", { name }));
    return;
  }
  if (runtime === undefined || runtime.outcome === "completed") {
    ctx.notify(t("notCompacted", { name }), "warning");
    return;
  }
  const reason = runtime.reason ?? t(WHY[runtime.outcome]);
  ctx.notify(t("notCompactedWhy", { name, reason }), "warning");
}

function pickLayer(
  ctx: ShellContext,
  handle: LayerHandle,
  options: {
    title: () => string;
    footer: () => string;
    text?: () => string;
    items: () => readonly ListItem[];
    initialKey?: string;
    onPick: (key: string) => void;
  },
): LayerView {
  const list = new List(ctx, {
    items: options.items,
    empty: () => "",
    initialKey: options.initialKey,
    onPick: (key) => {
      handle.close();
      options.onPick(key);
    },
  });
  const { text } = options;
  const body =
    text === undefined ? [list] : [new Lines(() => `${text()}\n`), list];
  return new LayerView(ctx, {
    title: options.title,
    footer: options.footer,
    body: () => body,
    onKey: (data) => {
      if (matchesKey(data, "escape")) handle.close();
      else if (!matchesKey(data, "enter") || decisionGuard(ctx.tui).takes())
        list.handleInput(data);
    },
  });
}

export const compactCommand: SlashCommand = {
  name: "compact",
  args: [
    {
      name: "agent",
      required: false,
      summary: {
        en: "Whose context, when several agents are here",
        zh: "有几个 agent 时指定压缩谁的",
      },
    },
  ],
  summary: {
    en: "Fold an agent's context into a summary",
    zh: "把某个 agent 的上下文压缩成摘要",
  },
  examples: [
    {
      input: "/compact",
      summary: {
        en: "Compact this conversation's context",
        zh: "压缩当前对话的上下文",
      },
    },
  ],
  requiredOps: ["sessions.compact"],
  run: async (ctx, argText) => {
    const id = frontConversation(ctx);
    if (id === undefined) return;
    const t = ctx.messages(controlMessages);
    const feed = feedFor(ctx.wire, id);
    const holders = holdersOf(feed);
    if (argText !== "") {
      const wanted = argText.replace(/^@/, "").toLowerCase();
      const found = holders.find(
        (holder) => holder.name.toLowerCase() === wanted,
      );
      if (found === undefined)
        ctx.notify(t("notAMember", { name: argText }), "error");
      else await compact(ctx, found);
      return;
    }
    const [only, ...others] = holders;
    if (only === undefined) ctx.notify(t("noContext"), "warning");
    else if (others.length === 0) await compact(ctx, only);
    else
      ctx.openLayer((handle) =>
        pickLayer(ctx, handle, {
          title: () => t("compactTitle"),
          footer: () => t("compactFooter"),
          items: () =>
            holdersOf(feed).map((holder) => ({
              key: holder.id,
              label: holder.name,
              disabled: holder.busy,
              reason: holder.busy ? t("replying") : undefined,
            })),
          onPick: (agentId) => {
            const found = holdersOf(feed).find(
              (holder) => holder.id === agentId,
            );
            if (found !== undefined) ctx.reportFailure(compact(ctx, found));
          },
        }),
      );
  },
};

export const clearCommand: SlashCommand = {
  name: "clear",
  args: [],
  summary: {
    en: "Start the agents' context over; the messages stay",
    zh: "让 agent 的上下文从头开始；消息保留",
  },
  examples: [
    {
      input: "/clear",
      summary: {
        en: "Clear what the agents here remember, after asking",
        zh: "确认后清掉这里的 agent 记得的内容",
      },
    },
  ],
  requiredOps: ["conversations.resetContext"],
  run: (ctx) => {
    const id = frontConversation(ctx);
    if (id === undefined) return;
    const t = ctx.messages(controlMessages);
    const feed = feedFor(ctx.wire, id);
    const busy = () => feed.store.getState().members.some(isBusy);
    if (busy()) {
      ctx.notify(t("clearWhileReplying"), "warning");
      return;
    }
    const holders = holdersOf(feed);
    if (holders.length === 0) {
      ctx.notify(t("nobodyToClear"), "warning");
      return;
    }
    const clear = async () => {
      if (busy()) {
        ctx.notify(t("clearWhileReplying"), "warning");
        return;
      }
      await ctx.wire.call("conversations", "resetContext", {
        conversationId: id,
      });
      ctx.notify(t("cleared"));
    };
    const names = holders
      .map((holder) => holder.name)
      .join(texts(ctx)("nameSeparator"));
    ctx.openLayer((handle) =>
      pickLayer(ctx, handle, {
        title: () => t("clearTitle"),
        footer: () => t("clearFooter"),
        text: () => t("clearWhat", { names }),
        items: () => [
          { key: "keep", label: t("clearKeep") },
          { key: "clear", label: t("clearConfirm") },
        ],
        initialKey: "keep",
        onPick: (key) => {
          if (key === "clear") ctx.reportFailure(clear());
        },
      }),
    );
  },
};
