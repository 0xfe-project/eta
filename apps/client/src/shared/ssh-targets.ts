import { signal } from "nsh";
import { machinesApi } from "../api/domains/machines";
import { useRead } from "../api/use-read";
import { useHost } from "../services/host";

/** Shared by the two Install over SSH forms. Manual entry also works on older hosts. */
export function useSshTargets(active: () => boolean) {
  const host = useHost();
  const destination = signal("");
  const selectedHosts = signal<string[]>([]);
  const config = useRead(machinesApi.queries.sshHosts, {
    errorPolicy: "silent",
    vars: () => (active() && host.can("machines.sshHosts") ? {} : undefined),
  });

  function toggleSshHost(alias: string) {
    const current = selectedHosts();
    const next = current.includes(alias)
      ? current.filter((item) => item !== alias)
      : [...current, alias];
    selectedHosts.set(next);
    destination.set(next.at(-1) ?? "");
  }

  function editTarget(value: string) {
    selectedHosts.set([]);
    destination.set(value);
  }

  return {
    destination,
    selectedHosts,
    toggleSshHost,
    editTarget,
    aliases: () => config.data()?.hosts ?? [],
  };
}
