import type { SlashCommand } from "../../extensions/types";
import { controlMessages } from "./control-messages";
import { feedFor } from "./feed/store";
import { frontConversation } from "./front";
import { jobsView } from "./jobs-view";
import { CONVERSATION_VIEW } from "./kind";
import { retrySource, retryTarget } from "./model/retry";
import { sendMessage } from "./send";

export const retryCommand: SlashCommand = {
  name: "retry",
  args: [],
  summary: {
    en: "Ask again for the last reply that failed or was stopped",
    zh: "重新请求最后一条失败或被停止的回复",
  },
  examples: [
    {
      input: "/retry",
      summary: {
        en: "Send the message that reply answered again",
        zh: "把那条回复所回答的消息再发一次",
      },
    },
  ],
  requiredOps: ["conversations.send"],
  run: async (ctx) => {
    const id = frontConversation(ctx);
    if (id === undefined) return;
    const t = ctx.messages(controlMessages);
    const { rows } = feedFor(ctx.wire, id).store.getState();
    const target = retryTarget(rows);
    if (target === undefined) {
      ctx.notify(t("nothingToRetry"), "warning");
      return;
    }
    const source = retrySource(rows, target);
    const text = source?.text.trim();
    if (source === undefined || !text) {
      ctx.notify(t("noPrompt"), "warning");
      return;
    }
    await sendMessage(ctx, id, {
      text: source.text,
      pastes: [],
      mentions: target.agentId ? [target.agentId] : source.mentions,
      mode: "queue",
    });
  },
};

export const jobsCommand: SlashCommand = {
  name: "jobs",
  args: [],
  summary: {
    en: "List what is replying, waiting or working in the background",
    zh: "列出正在回复、等待和在后台跑的事",
  },
  examples: [
    {
      input: "/jobs",
      summary: {
        en: "Look into one of them, stop it or cancel its wait",
        zh: "查看其中一件，停掉它或取消等待",
      },
    },
  ],
  requiredOps: [],
  run: (ctx) => {
    const tab = ctx.activeTab;
    const front = tab?.kind === CONVERSATION_VIEW ? tab.id : undefined;
    ctx.openLayer((handle) => jobsView(ctx, handle, front));
  },
};
