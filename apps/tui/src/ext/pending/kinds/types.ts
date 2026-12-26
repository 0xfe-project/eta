import type { BoardTaskStatus } from "@eta/client-contracts";
import type { WireState } from "../../../connection/types";
import type { Translate } from "../../../i18n/messages";
import type { PendingMessageKey } from "../messages";
import type { ItemMode } from "../rules";

export type KindId =
  | "question"
  | "task"
  | "task-draft"
  | "proposal"
  | "routine-draft"
  | "routine-failure";

export type Targets = Pick<WireState, "targets">;

export interface Line {
  name: string;
  status?: BoardTaskStatus;
  after?: string;
}

export interface Block {
  heading?: string;
  text: string;
  tone?: "bold" | "muted" | "error";
}

export interface Entered {
  checked: ReadonlySet<number>;
  text: string;
}

export interface Row {
  key: string;
  label: string;
  hotkey?: { key: "y" | "n"; hint: PendingMessageKey };
  check?: number;
  input?: "freeform" | "comment" | "note";
  leavesWords?: boolean;
  run: (entered: Entered) => void;
}

export interface Card {
  title: Line;
  blocks: Block[];
  rows: Row[];
  verb: "keyAnswer" | "keyChoose";
  step: string;
  loading: boolean;
  asksInBlocks?: true;
  cut?: boolean;
  conversationId: string | undefined;
}

export interface SendOptions {
  leaves: boolean;
  refusal?: (result: unknown) => string | undefined;
  receipt?: (result: unknown) => string | undefined;
  onLanded?: (result: unknown) => void;
}

export interface ItemEnv {
  t: Translate<PendingMessageKey>;
  state: () => WireState;
  can: (op: string) => boolean;
  send: (op: string, args: unknown, options: SendOptions) => void;
  call: <T>(op: string, args: unknown) => Promise<T>;
  ask: (op: string, args: unknown, answered: (result: unknown) => void) => void;
  notify: (text: string, tone: "info" | "error") => void;
  changed: () => void;
  alive: () => boolean;
  webAddress: () => string;
}

export interface Item {
  targets: readonly string[];
  waiting: () => boolean;
  card: () => Card | undefined;
  gone: () => string | undefined;
  back: () => boolean;
  focus?: (row: Row | undefined) => void;
  hint?: (row: Row | undefined) => string | undefined;
}

export interface Waiting {
  id: string;
  since: number;
  conversationId?: string | null | undefined;
}

export interface ItemKind {
  id: KindId;
  source: string;
  targets: readonly string[];
  waiting: (state: Targets) => Waiting[];
  line: (
    id: string,
    state: Targets,
    t: Translate<PendingMessageKey>,
  ) => Line | undefined;
  open: (id: string, env: ItemEnv, mode: ItemMode) => Item;
}
