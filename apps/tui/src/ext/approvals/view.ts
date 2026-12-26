import type { ApprovalList } from "@eta/client-contracts";
import type { LayerHandle, ShellContext } from "../../extensions/types";
import type { Part } from "../../ui/components/layer-view";
import { matchesKey } from "@earendil-works/pi-tui";
import { LayerView } from "../../ui/components/layer-view";
import { Lines } from "../../ui/components/lines";
import { List } from "../../ui/components/list";
import { Prompt } from "../../ui/components/prompt";
import { Spinner } from "../../ui/components/spinner";
import { decisionGuard } from "../../ui/decision-guard";
import { createHostCall } from "../kit/host-call";
import { reading } from "../kit/reading";
import { targetSource } from "../kit/wire-sources";
import { approvalsMessages } from "./messages";

const MAX_TOOL_NAME = 200;

export function approvalsView(
  ctx: ShellContext,
  handle: LayerHandle,
): LayerView {
  const t = ctx.messages(approvalsMessages);
  const wire = ctx.wire;
  let tools: string[] | undefined;
  let adding: Prompt | undefined;
  let changed = () => {};
  const call = createHostCall(
    () => ctx.locale,
    () => changed(),
    (error) => ctx.notify(t("notSaved", { error }), "error"),
  );
  const saving = () => (call.busy ? t("saving") : undefined);

  const waiting = reading(ctx, ["inbox"], () =>
    tools === undefined ? t("loading") : undefined,
  );
  const list = new List(ctx, {
    items: () => (tools ?? []).map((tool) => ({ key: tool, label: tool })),
    empty: () => waiting() ?? t("empty"),
    onPick: () => {},
  });
  const explain = new Lines(() => `${ctx.styles.muted(t("explain"))}\n `);
  const spinner = new Spinner(ctx, saving);
  const failure = new Lines(() =>
    call.error === undefined ? [] : ctx.styles.error(call.error),
  );
  const listing: Part[] = [explain, list, spinner, failure];

  const save = (next: string[], done?: () => void) =>
    call.run(
      async () => wire.call("inbox", "setApprovals", { tools: next }),
      done,
    );

  const leaveAdding = () => {
    adding = undefined;
    call.setError(undefined);
  };

  const add = (name: string) => {
    if (tools === undefined) return;
    if (name.length > MAX_TOOL_NAME) {
      call.setError(t("tooLong", { max: MAX_TOOL_NAME }));
      return;
    }
    if (tools.includes(name)) {
      call.setError(t("duplicate", { name }));
      return;
    }
    save([...tools, name], leaveAdding);
  };

  const startAdding = () => {
    adding = new Prompt(ctx, {
      label: () => t("addLabel"),
      onSubmit: add,
      onCancel: () => {
        call.leave();
        leaveAdding();
      },
      error: () => call.error,
      busy: saving,
    });
    call.setError(undefined);
  };

  const onListKey = (data: string) => {
    if (matchesKey(data, "escape")) handle.close();
    else if (matchesKey(data, "a")) {
      decisionGuard(ctx.tui).claim();
      if (tools !== undefined && !call.busy) startAdding();
    } else if (matchesKey(data, "d") || matchesKey(data, "delete")) {
      const marked = list.selectedKey;
      if (
        tools !== undefined &&
        marked !== undefined &&
        decisionGuard(ctx.tui).takes()
      )
        save(tools.filter((tool) => tool !== marked));
    } else list.handleInput(data);
  };

  const view: LayerView = new LayerView(ctx, {
    title: () => t("title"),
    footer: () => {
      if (adding) return t(call.busy ? "savingAddFooter" : "addFooter");
      return t(call.busy ? "savingListFooter" : "listFooter");
    },
    body: () => (adding ? [adding] : listing),
    onKey: (data) => (adding ? adding.handleInput(data) : onListKey(data)),
  });
  changed = () => view.redraw();
  view.own(() => spinner.dispose());
  view.own(() => call.leave());
  view.watch(targetSource(wire, "inbox"), (target) => {
    const now = (target?.sections.approvals as ApprovalList | undefined)?.tools;
    if (JSON.stringify(now) !== JSON.stringify(tools))
      decisionGuard(ctx.tui).appeared();
    tools = now;
  });
  return view;
}
