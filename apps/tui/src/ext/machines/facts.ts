import type { MachineKind, MachineStatus } from "@eta/client-contracts";

export const KIND_KEYS = {
  primary: "kindPrimary",
  daemon: "kindDaemon",
  ssh: "kindSsh",
} as const satisfies Record<MachineKind, string>;

export const STATUS_KEYS = {
  online: "statusOnline",
  offline: "statusOffline",
  pending: "statusPending",
} as const satisfies Record<MachineStatus, string>;
