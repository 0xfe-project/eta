import type { DaemonServiceRemoval, MachineView } from "@eta/client-contracts";
import { uiText } from "../i18n";

/** Whether removing this machine offers to stop the daemon service on it. */
export function canStopDaemonService(
  machine: Pick<MachineView, "kind" | "install">,
): boolean {
  return machine.kind === "daemon" && machine.install === "service";
}

/** Whether the machine is online now, so the stop request can reach it. */
export function canReachDaemonService(
  machine: Pick<MachineView, "status">,
): boolean {
  return machine.status === "online";
}

/** What to tell the user about stopping the target machine's daemon service. */
export function daemonServiceRemovalNotice(
  outcome: DaemonServiceRemoval,
): string {
  switch (outcome.status) {
    case "disabled":
      return uiText("removeMachineStopServiceDisabled");
    case "unsupported":
      return uiText("removeMachineStopServiceUnsupported");
    case "unreachable":
      return uiText("removeMachineStopServiceUnreachable");
    case "failed":
      return uiText("removeMachineStopServiceFailed", {
        reason: outcome.reason,
      });
  }
}

export function daemonServiceRemovalTone(
  outcome: DaemonServiceRemoval,
): "muted" | "warning" | "red" {
  switch (outcome.status) {
    case "disabled":
      return "muted";
    case "unsupported":
    case "unreachable":
      return "warning";
    case "failed":
      return "red";
  }
}

/** A short title for a toast reporting the outcome. */
export function daemonServiceRemovalTitle(
  outcome: DaemonServiceRemoval,
): string {
  switch (outcome.status) {
    case "disabled":
      return uiText("removeMachineStopServiceDisabledTitle");
    case "unsupported":
    case "unreachable":
      return uiText("removeMachineStopServiceNotStopped");
    case "failed":
      return uiText("removeMachineStopServiceFailedTitle");
  }
}

export function daemonServiceRemovalToastTone(
  outcome: DaemonServiceRemoval,
): "green" | "warning" | "red" {
  switch (outcome.status) {
    case "disabled":
      return "green";
    case "unsupported":
    case "unreachable":
      return "warning";
    case "failed":
      return "red";
  }
}
