import type {
  Extension,
  PinnedTab,
  ShellContext,
} from "../../extensions/types";
import { select } from "../../extensions/source";
import { pendingMessages } from "./messages";
import { openPanel, openReview } from "./open";
import { pendingCount, QUEUE_TARGETS } from "./queue";
import { tasksCommand } from "./tasks-command";

const pendingTab: PinnedTab = {
  id: "pending",
  label: (ctx) => {
    const t = ctx.messages(pendingMessages);
    return select(ctx.wire.store, (state) =>
      t("pinned", { count: pendingCount(state) }),
    );
  },
  attention: (ctx) =>
    select(ctx.wire.store, (state) => pendingCount(state) > 0),
  onSelect: openPanel,
};

function activate(ctx: ShellContext): () => void {
  const releases = [
    ...QUEUE_TARGETS.filter((target) => target !== "conversations").map(
      (target) => ctx.wire.subscribe(target),
    ),
    ctx.bindAction("review.open", () => openReview(ctx)),
  ];
  return () => {
    for (const release of releases) release();
  };
}

const extension: Extension = {
  id: "pending",
  messages: pendingMessages,
  commands: [tasksCommand],
  pinnedTabs: [pendingTab],
  activate,
};

export default extension;
