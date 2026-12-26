import type { MachineRemovePreview, MachineView } from "@eta/client-contracts";
import type { ShellContext } from "../../extensions/types";
import type { Part } from "../../ui/components/layer-view";
import type { HostCall } from "../kit/host-call";
import type { Screen, Screens } from "../kit/screens";
import { matchesKey } from "@earendil-works/pi-tui";
import { Lines } from "../../ui/components/lines";
import { List } from "../../ui/components/list";
import { Prompt } from "../../ui/components/prompt";
import { decisionGuard } from "../../ui/decision-guard";
import { createHostCall } from "../kit/host-call";
import { KIND_KEYS, STATUS_KEYS } from "./facts";
import { machinesMessages } from "./messages";

type Step = "actions" | "approve" | "remove";

export interface DetailOptions {
  machine: () => MachineView | undefined;
  onBack: () => void;
}

export function detailScreen(
  ctx: ShellContext,
  screens: Screens,
  options: DetailOptions,
): Screen {
  const t = ctx.messages(machinesMessages);
  const wire = ctx.wire;
  const redraw = () => screens.view.redraw();
  const newCall = (failedAfterLeave: (error: string) => void = () => {}) =>
    createHostCall(() => ctx.locale, redraw, failedAfterLeave);
  let step: Step = "actions";
  let prompt: Prompt | undefined;
  let approval: HostCall | undefined;
  let preview: MachineRemovePreview | undefined;
  let removedName = "";
  const removal = newCall((error) =>
    ctx.notify(t("removeFailed", { name: removedName, error }), "error"),
  );
  let previewCall = newCall();

  const toActions = () => {
    removal.leave();
    removal.setError(undefined);
    previewCall.setError(undefined);
    step = "actions";
    redraw();
  };

  const remove = (machine: MachineView) => {
    if (removal.busy) return;
    removedName = machine.name;
    removal.run(
      async () => wire.call("machines", "remove", { machineId: machine.id }),
      () => {
        if (!removal.left) options.onBack();
      },
    );
  };

  const openRemove = (machineId: string) => {
    removal.setError(undefined);
    preview = undefined;
    step = "remove";
    const asked = newCall();
    previewCall = asked;
    asked.run(
      async () =>
        wire.call<MachineRemovePreview>("machines", "removePreview", {
          machineId,
        }),
      (result) => {
        if (previewCall !== asked) return;
        preview = result;
        decisionGuard(ctx.tui).appeared();
        redraw();
      },
    );
  };

  const openApprove = () => {
    let name = "";
    const approving = createHostCall(
      () => ctx.locale,
      redraw,
      (error) => ctx.notify(t("approveFailed", { name, error }), "error"),
    );
    approval = approving;
    step = "approve";
    prompt = new Prompt(ctx, {
      label: () => t("fingerprintLabel"),
      onSubmit: (fingerprint) => {
        const machine = options.machine();
        if (machine === undefined) return;
        name = machine.name;
        approving.run(
          async () =>
            wire.call("machines", "approve", {
              machineId: machine.id,
              fingerprint,
            }),
          () => {
            if (!approving.left) toActions();
          },
        );
      },
      onCancel: () => {
        approving.leave();
        toActions();
      },
      error: () => approving.error,
      busy: () => (approving.busy ? t("approving") : undefined),
    });
  };

  const actions = new List(ctx, {
    items: () => {
      const machine = options.machine();
      if (machine === undefined) return [];
      return [
        ...(machine.status === "pending"
          ? [{ key: "approve", label: t("approve") }]
          : []),
        ...(machine.kind !== "primary"
          ? [{ key: "remove", label: t("remove") }]
          : []),
      ];
    },
    empty: () => t("nothingToDo"),
    onPick: (key) => {
      const machine = options.machine();
      if (machine === undefined) return;
      if (key === "remove") openRemove(machine.id);
      else openApprove();
    },
  });

  const gone = new Lines(() => ctx.styles.muted(t("gone")));
  const facts = new Lines(() => {
    const machine = options.machine();
    if (machine === undefined) return [];
    const lines = [
      t("kind", { kind: t(KIND_KEYS[machine.kind]) }),
      t("status", { status: t(STATUS_KEYS[machine.status]) }),
    ];
    if (machine.os !== null) lines.push(t("system", { os: machine.os }));
    if (machine.version !== null)
      lines.push(t("version", { version: machine.version }));
    if (machine.fingerprint !== null)
      lines.push(
        ctx.styles.muted(
          t("fingerprint", { fingerprint: machine.fingerprint }),
        ),
      );
    return `${lines.join("\n")}\n `;
  });

  const impact = new Lines(() => {
    const { muted, warning } = ctx.styles;
    const lines = [
      t("removeQuestion", { name: options.machine()?.name ?? "" }),
    ];
    if (preview === undefined) return lines.join("\n");
    const { agents, projects, conversations, activeRuns, activeReplies } =
      preview;
    const counted = [
      [agents, "removeAgents", agents.map((a) => `${a.name} (${a.runtime})`)],
      [projects, "removeProjects", projects.map((p) => p.name)],
      [conversations, "removeConversations", conversations.map((c) => c.name)],
    ] as const;
    for (const [, key, names] of counted)
      if (names.length > 0)
        lines.push(
          muted(t(key, { count: names.length, list: names.join(", ") })),
        );
    const active = activeRuns > 0 || activeReplies > 0;
    if (active)
      lines.push(
        warning(
          t("removeActive", { runs: activeRuns, replies: activeReplies }),
        ),
      );
    if (!active && counted.every(([, , names]) => names.length === 0))
      lines.push(muted(t("removeNothing")));
    return lines.join("\n");
  });

  const parts = (): Part[] => {
    if (options.machine() === undefined) return [gone];
    if (step === "approve" && prompt !== undefined) return [facts, prompt];
    return [facts, step === "remove" ? impact : actions];
  };

  return {
    leave: () => {
      approval?.leave();
      removal.leave();
    },
    title: () => options.machine()?.name ?? t("title"),
    footer: () => {
      if (options.machine() === undefined || step === "actions")
        return t("detailFooter");
      if (step === "approve")
        return t(approval?.busy ? "approvingFooter" : "approveFooter");
      if (removal.busy) return t("removingFooter");
      return t(preview === undefined ? "removeWaitFooter" : "removeFooter");
    },
    body: parts,
    waiting: () => {
      if (step !== "remove" || options.machine() === undefined)
        return undefined;
      if (previewCall.busy) return t("removeLoading");
      return removal.busy ? t("removing") : undefined;
    },
    failure: () =>
      step === "remove" && options.machine() !== undefined
        ? (removal.error ?? previewCall.error)
        : undefined,
    key: (data) => {
      const machine = options.machine();
      const escape = matchesKey(data, "escape");
      if (machine === undefined) {
        if (escape) options.onBack();
      } else if (step === "approve") prompt?.handleInput(data);
      else if (step === "remove") {
        if (escape) toActions();
        else if (
          matchesKey(data, "enter") &&
          !removal.busy &&
          preview !== undefined &&
          decisionGuard(ctx.tui).takes()
        )
          remove(machine);
      } else if (escape) options.onBack();
      else actions.handleInput(data);
    },
  };
}
