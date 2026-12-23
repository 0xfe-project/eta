import type { AttachmentView } from "@eta/client-contracts";
import type {
  Draft,
  DraftPart,
  DraftSlot,
  DraftStore,
} from "../../../config/drafts";
import { isEmpty } from "../../../config/drafts";

export interface Written {
  text: string;
  pastes: ReadonlyMap<number, string>;
  files: readonly AttachmentView[];
  clientId?: string | undefined;
  unansweredSince?: number | undefined;
}

export interface Box {
  typed: () => string;
  fileIds: () => readonly string[];
  content: () => DraftPart;
  filesOf: (entry: string) => readonly AttachmentView[];
  discardFiles: (entry: string, ids: readonly string[]) => boolean;
  insert: (parts: readonly DraftPart[]) => void;
  empty: (fileIds: readonly string[]) => void;
}

interface Unanswered {
  clientId: string;
  since: number;
  text: string;
  files: readonly string[];
}

const CLIENT_ID_KEPT_MS = 5 * 60_000;

const idsOf = (files: readonly AttachmentView[]) =>
  files.map((file) => file.id);

export class Undelivered {
  private readonly box: Box;
  private readonly sending = new Map<Written, number>();
  private readonly held = new Map<string, ReadonlyMap<number, string>>();
  private restored: readonly DraftPart[] = [];
  private readonly unanswered = new Map<string, Unanswered>();
  private carried: Unanswered | undefined;
  private slot: DraftSlot | undefined;

  constructor(box: Box) {
    this.box = box;
  }

  persist(drafts: DraftStore, conversationId: string): void {
    const slot = drafts.open(conversationId, () => this.draft());
    this.slot = slot;
    const saved = slot.saved;
    this.restored = saved?.waiting ?? [];
    if (saved && !isEmpty(saved.box)) this.box.insert([saved.box]);
  }

  changed(): void {
    if (this.carried && !this.matches(this.carried)) this.carried = undefined;
    this.slot?.changed();
  }

  holds(entry: string): boolean {
    return this.held.has(entry);
  }

  carriedFor(arrived: (clientId: string) => boolean) {
    const { carried } = this;
    return carried &&
      Date.now() - carried.since < CLIENT_ID_KEPT_MS &&
      !arrived(carried.clientId)
      ? carried
      : undefined;
  }

  get carrying() {
    return this.carried;
  }

  carry(record: Unanswered | undefined): void {
    this.carried = record && this.matches(record) ? record : undefined;
  }

  carryLoaded(part: DraftPart): void {
    const { clientId, since } = part;
    if (clientId === undefined || since === undefined) return;
    this.carry({
      clientId,
      since,
      text: this.box.typed(),
      files: idsOf(part.files),
    });
  }

  carryRecalled(entry: string): void {
    const record = this.unanswered.get(entry);
    this.carry(record && { ...record, text: entry });
  }

  send(message: Written): void {
    const entry = message.text.trim();
    if (this.box.filesOf(entry).length === 0) this.held.delete(entry);
    this.unanswered.delete(entry);
    this.sending.set(message, message.unansweredSince ?? Date.now());
    this.slot?.sending();
  }

  sent(message: Written): void {
    this.sending.delete(message);
    this.slot?.changed();
  }

  returned(message: Written): Unanswered | undefined {
    const { clientId, text } = message;
    const record = clientId
      ? {
          clientId,
          since: message.unansweredSince ?? Date.now(),
          text,
          files: idsOf(message.files),
        }
      : undefined;
    if (record) this.unanswered.set(text.trim(), record);
    else this.unanswered.delete(text.trim());
    return record;
  }

  hold(message: Written): void {
    this.held.set(message.text.trim(), message.pastes);
    this.slot?.changed();
  }

  release(entry: string): void {
    if (this.held.delete(entry)) this.slot?.changed();
  }

  reconcile(
    arrived: (clientId: string) => boolean,
    loaded: boolean,
  ): "nothing" | "dropped" {
    const carried =
      this.carried && arrived(this.carried.clientId) ? this.carried : undefined;
    const answered = [...this.unanswered].filter(([, record]) =>
      arrived(record.clientId),
    );
    const restored = loaded ? this.restored : [];
    if (!carried && answered.length === 0 && restored.length === 0)
      return "nothing";
    let dropped = false;
    if (carried) {
      this.carried = undefined;
      this.box.empty(carried.files);
      dropped = true;
    }
    for (const [entry, record] of answered) {
      this.unanswered.delete(entry);
      this.held.delete(entry);
      if (this.box.discardFiles(entry, record.files)) dropped = true;
    }
    if (restored.length > 0) {
      const missing = restored.filter(
        ({ clientId }) => clientId === undefined || !arrived(clientId),
      );
      if (missing.length < restored.length) dropped = true;
      this.restored = [];
      if (missing.length > 0) this.box.insert(missing);
    }
    this.slot?.changed();
    return dropped ? "dropped" : "nothing";
  }

  private matches(record: Unanswered): boolean {
    return (
      this.box.typed() === record.text &&
      this.box.fileIds().join() === record.files.join()
    );
  }

  private part(message: Written, since: number): DraftPart {
    return {
      text: message.text,
      pastes: message.pastes,
      files: message.files,
      clientId: message.clientId,
      since,
    };
  }

  private draft(): Draft | undefined {
    const held = [...this.held].map(([entry, pastes]): DraftPart => {
      const record = this.unanswered.get(entry);
      return {
        text: entry,
        pastes,
        files: this.box.filesOf(entry),
        clientId: record?.clientId,
        since: record?.since,
      };
    });
    const waiting = [
      ...this.restored,
      ...held,
      ...[...this.sending].map(([message, since]) => this.part(message, since)),
    ].filter((part) => !isEmpty(part));
    const box = this.box.content();
    return isEmpty(box) && waiting.length === 0 ? undefined : { box, waiting };
  }
}
