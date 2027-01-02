import { signal } from "nsh";
import { machinesApi } from "../api/domains/machines";
import { useRead } from "../api/use-read";
import { useHost } from "../services/host";
import { sshHostSelectable } from "./ssh-hosts";

/** Shared by the two Install over SSH forms. Manual entry also works on older hosts. */
export function useSshTargets(active: () => boolean) {
  const host = useHost();
  const destination = signal("");
  const port = signal("");
  const user = signal("");
  const selectedHosts = signal<string[]>([]);
  const config = useRead(machinesApi.queries.sshHosts, {
    errorPolicy: "silent",
    vars: () => (active() && host.can("machines.sshHosts") ? {} : undefined),
  });
  const aliases = () => config.data()?.hosts ?? [];

  function toggleSshHost(alias: string) {
    const item = aliases().find((host) => host.alias === alias);
    if (item !== undefined && !sshHostSelectable(item)) return;
    const current = selectedHosts();
    const picking = !current.includes(alias);
    const next = picking
      ? [...current, alias]
      : current.filter((item) => item !== alias);
    selectedHosts.set(next);
    destination.set(next.at(-1) ?? "");
    if (picking) {
      port.set("");
      user.set("");
    }
  }

  function editTarget(value: string) {
    selectedHosts.set([]);
    destination.set(value);
  }

  /** The picked aliases that are still free to install (not already a machine here). */
  function selectableHosts(): string[] {
    return selectedHosts().filter((alias) => {
      const item = aliases().find((host) => host.alias === alias);
      return item === undefined || sshHostSelectable(item);
    });
  }

  return {
    destination,
    port,
    user,
    selectedHosts,
    toggleSshHost,
    editTarget,
    aliases,
    selectableHosts,
  };
}
