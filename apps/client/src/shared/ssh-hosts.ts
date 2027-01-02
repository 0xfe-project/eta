import type { SshConfigHostView } from "@eta/client-contracts";
import { uiText } from "../i18n";

export type SshHostState = "available" | "pending" | "installed";

/** What an SSH config host is here already: available to deploy, waiting approval, or installed. */
export function sshHostState(
  host: Pick<SshConfigHostView, "machineId" | "machineStatus">,
): SshHostState {
  if (host.machineId === null) return "available";
  return host.machineStatus === "pending" ? "pending" : "installed";
}

/** Only a host that is not a machine here yet can be chosen for a new install. */
export function sshHostSelectable(
  host: Pick<SshConfigHostView, "machineId" | "machineStatus">,
): boolean {
  return sshHostState(host) === "available";
}

/** Chip text: pending says so; an installed daemon is ticked; a free host is just its alias. */
export function sshHostLabel(
  host: Pick<SshConfigHostView, "alias" | "machineId" | "machineStatus">,
): string {
  const state = sshHostState(host);
  if (state === "pending") return `${host.alias} · ${uiText("machinePending")}`;
  if (state === "installed")
    return `${host.alias} · ${uiText("sshHostInstalled")} ✓`;
  return host.alias;
}

export function sshHostByAlias(
  hosts: readonly SshConfigHostView[] | undefined,
  alias: string,
): SshConfigHostView | undefined {
  return hosts?.find((host) => host.alias === alias);
}
