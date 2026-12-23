import type { LayerHandle, ShellContext } from "../../extensions/types";
import { matchesKey } from "@earendil-works/pi-tui";
import { LayerView } from "../../ui/components/layer-view";
import { Lines } from "../../ui/components/lines";
import { List } from "../../ui/components/list";
import { graphText, statusPaint, statusText } from "./labels";
import { oneLetter } from "./letters";
import { pendingMessages } from "./messages";
import { isWaitingTask, openTasks, taskList } from "./model";
import { openItemLayer } from "./open";
import { targetsSource } from "./sources";

export function taskListView(
  ctx: ShellContext,
  handle: LayerHandle,
): LayerView {
  const t = ctx.messages(pendingMessages);
  const { styles } = ctx;
  const state = () => ctx.wire.store.getState();

  const list = new List(ctx, {
    items: () =>
      openTasks(state()).open.map((task) => ({
        key: task.id,
        label: `#${task.number} ${task.title}  ${statusPaint(task.status, styles)(t(statusText(task.status)))}${graphText(task, t)}`,
      })),
    empty: () => (taskList(state()).length === 0 ? t("noTasks") : ""),
    onPick: (taskId) => {
      const task = openTasks(state()).open.find((one) => one.id === taskId);
      if (task === undefined) return;
      openItemLayer(
        ctx,
        { kind: "task", id: task.id },
        isWaitingTask(task) ? "pending" : "read",
        [handle],
      );
    },
  });
  const closed = new Lines(() => {
    const { closed: count } = openTasks(state());
    return count > 0 ? [styles.muted(t("closedTasks", { count }))] : [];
  });
  const view = new LayerView(ctx, {
    title: () => t("tasksTitle"),
    footer: () =>
      [t("keyMove"), t("keyPage"), t("keyOpen"), t("keyClose")].join(
        t("footerSeparator"),
      ),
    body: () => [list, closed],
    deafTo: oneLetter,
    onKey: (data) => {
      if (matchesKey(data, "escape")) handle.close();
      else list.handleInput(data);
    },
  });
  view.watch(targetsSource(ctx.wire, ["tasks"]), () => view.redraw());
  return view;
}
