import type { SshConfigDiscovery } from "./ssh-config";
import type { MachineRecord, MachineStore } from "./store";

/** The names an existing machine may carry for an SSH target (alias, HostName, typed name). */
export function sshTargetNames(
  host: string,
  name?: string | undefined,
  config?: SshConfigDiscovery | undefined,
): string[] {
  const keys = new Set<string>();
  const add = (value: string | null | undefined): void => {
    const text = value?.trim().toLowerCase();
    if (text === undefined || text === "") return;
    const bare = text.replace(/^.*@/, "");
    for (const candidate of [text, bare, bare.split(".")[0]]) {
      if (candidate !== undefined && candidate !== "") keys.add(candidate);
    }
  };
  add(host);
  add(name);
  if (config?.available === true) {
    const bare = host.replace(/^.*@/, "").trim().toLowerCase();
    const target = config.hosts.find(
      (entry) =>
        entry.alias.toLowerCase() === bare ||
        (entry.hostname !== null && entry.hostname.toLowerCase() === bare),
    );
    if (target !== undefined) {
      add(target.alias);
      add(target.hostname);
    }
  }
  return [...keys];
}

const priority = { online: 3, offline: 2, pending: 1 } as const;

/** The machine this SSH target already is, preferring an approved one over a pending one. */
export async function existingMachineForSshTarget(input: {
  machines: Pick<MachineStore, "list">;
  sshConfig?: (() => Promise<SshConfigDiscovery>) | undefined;
  host: string;
  name?: string | undefined;
}): Promise<MachineRecord | undefined> {
  let config: SshConfigDiscovery | undefined;
  try {
    config = await input.sshConfig?.();
  } catch {
    config = undefined;
  }
  const keys = new Set(sshTargetNames(input.host, input.name, config));
  const matches = input.machines
    .list()
    .filter(
      (machine) =>
        machine.kind === "daemon" &&
        keys.has(machine.name.trim().toLowerCase()),
    )
    .sort((a, b) => priority[b.status] - priority[a.status]);
  return matches[0];
}
