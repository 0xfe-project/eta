import type { MachineView } from "@eta/client-contracts";
import type { ProgressHandle } from "./progress-store";
import { effect, signal, untracked } from "nsh";
import { uiText } from "../i18n";
import { useHost } from "../services/host";
import { problemText } from "../services/problem-text";
import { startProgress } from "./progress-store";
import { showToast } from "./toast-store";

/** The build each machine was on when this window saw its update begin. */
const before = signal<Record<string, string | null>>({});
const progressHandles = new Map<string, ProgressHandle>();

function remember(item: MachineView) {
  before.update((all) => ({ ...all, [item.id]: item.version }));
}

export type MachineUpdateState = "updating" | "updated" | "failed";

/** Track and trigger remote daemon upgrades with global progress notifications and completion toasts. */
export function useMachineUpdate(item: () => MachineView) {
  const host = useHost();
  const pressed = signal(false);
  effect(() => {
    const now = item();
    if (now.build === "updating" && !(now.id in untracked(before)))
      remember(now);
  });
  const state = (): MachineUpdateState | undefined => {
    const now = item();
    if (pressed() || now.build === "updating") return "updating";
    if (now.status === "online" && now.updateError) return "failed";
    const was = before()[now.id];
    if (
      was !== undefined &&
      now.build === "current" &&
      now.version !== null &&
      now.version !== was
    )
      return "updated";
    return undefined;
  };
  // Mirror daemon upgrade into cross-page ProgressNotification while running, and complete or fail it.
  effect(() => {
    const current = state();
    const now = untracked(item);
    if (current === "updating") {
      const target = host.upgradeCheck()?.version;
      const detail = target
        ? uiText("machineUpdatingTo", { version: target })
        : uiText("updating");
      const existing = progressHandles.get(now.id);
      if (existing) {
        existing.update({ title: now.name, detail });
      } else {
        progressHandles.set(
          now.id,
          startProgress({
            id: `machine-update-${now.id}`,
            icon: "arrowCircleUp",
            title: now.name,
            detail,
          }),
        );
      }
      return;
    }
    const existing = progressHandles.get(now.id);
    if (!existing) return;
    progressHandles.delete(now.id);
    if (current === "updated") {
      existing.complete({
        title: uiText("machineUpdatedToast", {
          name: now.name,
          version: now.version ?? "",
        }),
        detail: undefined,
      });
    } else if (current === "failed") {
      existing.fail({
        title: now.name,
        detail: now.updateError ?? uiText("machineUpdateFailed"),
        onRetry: () => void start(),
      });
    } else {
      existing.dismiss();
    }
  });
  // Back on another build: a toast says so once and the row is an ordinary row again.
  effect(() => {
    if (state() !== "updated") return;
    const now = untracked(item);
    // A row and its detail both watch the machine: one toast between them.
    if (!(now.id in untracked(before))) return;
    before.update((all) => {
      const { [now.id]: _, ...rest } = all;
      return rest;
    });
    showToast({
      title: uiText("machineUpdatedToast", {
        name: now.name,
        version: now.version ?? "",
      }),
    });
  });
  const label = () => {
    const now = item();
    switch (state()) {
      case "updating": {
        const target = host.upgradeCheck()?.version;
        return target
          ? uiText("machineUpdatingTo", { version: target })
          : uiText("updating");
      }
      case "updated":
        return uiText("machineUpdatedTo", { version: now.version ?? "" });
      case "failed":
        return uiText("machineUpdateFailed");
      default:
        return undefined;
    }
  };
  const tone = () => {
    switch (state()) {
      case "updating":
        return "blue" as const;
      case "updated":
        return "green" as const;
      case "failed":
        return "red" as const;
      default:
        return undefined;
    }
  };
  /** Ask the Host to replace the daemon now; the row says so at once. */
  async function start() {
    if (pressed()) return;
    pressed.set(true);
    remember(item());
    try {
      await host.call("machines", "upgrade", { machineId: item().id });
    } catch (problem) {
      // A reason the Host keeps is on the row already; anything else is said once, app-wide.
      const message =
        problem instanceof Error ? problem.message : String(problem);
      if (untracked(item).updateError !== message)
        host.error.set(problemText(message));
    } finally {
      pressed.set(false);
    }
  }
  return { state, label, tone, pressed, start };
}
