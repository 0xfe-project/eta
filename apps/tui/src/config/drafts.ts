import type { AttachmentView } from "@eta/client-contracts";
import type { DraftFs, Saved } from "./draft-file";
import type { Machine, Refusal } from "./draft-owners";
import type { SaveProblem } from "./types";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { DraftFile, draftFs } from "./draft-file";
import {
  CLAIM_STALE_MS,
  CLAIMING,
  draftOwners,
  SIGN_OF_LIFE_MS,
  SUFFIX,
  thisMachine,
} from "./draft-owners";
import { messageOf } from "./write-file";

export interface DraftPart {
  text: string;
  pastes: ReadonlyMap<number, string>;
  files: readonly AttachmentView[];
  clientId?: string | undefined;
  since?: number | undefined;
}

export interface Draft {
  box: DraftPart;
  waiting: readonly DraftPart[];
}

export interface DraftSlot {
  saved: Draft | undefined;
  changed: () => void;
  sending: () => void;
}

export type DraftProblem = SaveProblem & { takingOver?: "busy" | "failed" };

export interface DraftStore {
  open: (
    conversationId: string,
    snapshot: () => Draft | undefined,
  ) => DraftSlot;
  flush: () => void;
  close: () => ReadonlySet<string>;
  onProblem: (listener: (problem: DraftProblem) => void) => () => void;
}

export interface DraftLimits {
  idleMs?: number;
  mostMs?: number;
  keep?: number;
  maxAgeMs?: number;
  signMs?: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_LIMITS: Required<DraftLimits> = {
  idleMs: 500,
  mostMs: 2_000,
  keep: 200,
  maxAgeMs: 90 * DAY_MS,
  signMs: SIGN_OF_LIFE_MS,
};
const ABANDONED_TEMPORARY_MS = DAY_MS;
const FLUSH_WAIT_MS = 500;
const TEMPORARY_SUFFIX = ".tmp";
const KEY_LENGTH = 32;

interface State {
  draft: Draft | undefined;
  contents: string | undefined;
}

interface Conversation {
  key: string;
  id: string;
  file: DraftFile;
  snapshot: () => Draft | undefined;
  taken: Set<string>;
  closedWith: State | undefined;
  timer: ReturnType<typeof setTimeout> | undefined;
  deadline: number;
  saving: boolean;
  again: boolean;
  released: boolean;
}

export const isEmpty = (part: DraftPart) =>
  part.text === "" && part.files.length === 0;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

function pasteOf(value: unknown): [number, string] | undefined {
  if (!Array.isArray(value)) return undefined;
  const [id, content] = value as unknown[];
  return typeof id === "number" &&
    Number.isInteger(id) &&
    typeof content === "string"
    ? [id, content]
    : undefined;
}

function fileOf(value: unknown): AttachmentView | undefined {
  if (!isRecord(value)) return undefined;
  const { id, name, contentType, size } = value;
  return typeof id === "string" &&
    typeof name === "string" &&
    typeof contentType === "string" &&
    typeof size === "number"
    ? { id, name, contentType, size }
    : undefined;
}

function partOf(value: unknown): DraftPart | undefined {
  if (!isRecord(value)) return undefined;
  const { text, pastes, files, clientId, since } = value;
  if (
    typeof text !== "string" ||
    !Array.isArray(pastes) ||
    !Array.isArray(files)
  )
    return undefined;
  return {
    text,
    pastes: new Map(pastes.map(pasteOf).filter((paste) => paste !== undefined)),
    files: files.map(fileOf).filter((file) => file !== undefined),
    ...(typeof clientId === "string" ? { clientId } : {}),
    ...(typeof since === "number" ? { since } : {}),
  };
}

function draftOf(value: unknown, conversationId: string): Draft | undefined {
  if (!isRecord(value) || value.conversationId !== conversationId)
    return undefined;
  const box = partOf(value.box);
  if (box === undefined || !Array.isArray(value.waiting)) return undefined;
  return {
    box,
    waiting: value.waiting.map(partOf).filter((part) => part !== undefined),
  };
}

const storedPart = (part: DraftPart) => ({
  ...part,
  pastes: [...part.pastes],
});

const removeQuietly = (file: string) =>
  rm(file, { force: true }).catch(() => undefined);

async function prune(
  directory: string,
  keep: number,
  maxAgeMs: number,
  isOwned: (name: string) => boolean,
): Promise<void> {
  const names = await readdir(directory).catch(() => []);
  const now = Date.now();
  const drafts: { name: string; file: string; writtenAt: number }[] = [];
  for (const name of names) {
    const file = join(directory, name);
    const writtenAt = await stat(file).then(
      (found) => found.mtimeMs,
      () => undefined,
    );
    if (writtenAt === undefined) continue;
    if (name.endsWith(CLAIMING)) {
      if (now - writtenAt > CLAIM_STALE_MS) await removeQuietly(file);
    } else if (name.endsWith(TEMPORARY_SUFFIX)) {
      if (now - writtenAt > ABANDONED_TEMPORARY_MS) await removeQuietly(file);
    } else if (name.endsWith(SUFFIX)) {
      drafts.push({ name, file, writtenAt });
    }
  }
  drafts.sort((a, b) => b.writtenAt - a.writtenAt);
  for (const [newer, { name, file, writtenAt }] of drafts.entries())
    if ((newer >= keep || now - writtenAt > maxAgeMs) && !isOwned(name))
      await removeQuietly(file);
}

function contentsFor(
  conversationId: string,
  draft: Draft | undefined,
): string | undefined {
  if (draft === undefined) return undefined;
  const stored = {
    conversationId,
    box: storedPart(draft.box),
    waiting: draft.waiting.map(storedPart),
  };
  return `${JSON.stringify(stored)}\n`;
}

function parsed(
  conversationId: string,
  contents: string | undefined,
): Draft | undefined {
  if (contents === undefined) return undefined;
  try {
    return draftOf(JSON.parse(contents), conversationId);
  } catch {
    return undefined;
  }
}

function merged(oldestFirst: readonly Draft[]): Draft | undefined {
  const newest = oldestFirst.at(-1);
  if (newest === undefined) return undefined;
  const same = (part: DraftPart) => JSON.stringify(storedPart(part));
  const seen = new Set([same(newest.box)]);
  const waiting = [
    ...oldestFirst
      .slice(0, -1)
      .flatMap((older) => [...older.waiting, older.box]),
    ...newest.waiting,
  ].filter((part) => {
    if (isEmpty(part) || seen.has(same(part))) return false;
    seen.add(same(part));
    return true;
  });
  return isEmpty(newest.box) && waiting.length === 0
    ? undefined
    : { box: newest.box, waiting };
}

export function createDraftStore(
  directory: string,
  limits: DraftLimits = {},
  fs: DraftFs = draftFs,
  machine: Machine = thisMachine,
): DraftStore {
  const { idleMs, mostMs, keep, maxAgeMs, signMs } = {
    ...DEFAULT_LIMITS,
    ...limits,
  };
  const owners = draftOwners(directory, machine);
  const conversations = new Map<string, Conversation>();
  const listeners = new Set<(problem: DraftProblem) => void>();
  const notTakenOver = new Set<string>();
  let kept: ReadonlySet<string> | undefined;

  const tidy = () =>
    void prune(directory, keep, maxAgeMs, (name) => !owners.abandoned(name));

  const tell = (problem: DraftProblem): void => {
    for (const listener of listeners) listener(problem);
  };

  const report = (file: string, error: unknown): void =>
    tell({ reason: "io", file, detail: messageOf(error) });

  const reportRefusal = (key: string, refused: Refusal): void => {
    if (notTakenOver.has(key)) return;
    notTakenOver.add(key);
    tell({
      reason: "io",
      file: refused.path,
      detail: refused.why === "failed" ? messageOf(refused.error) : "",
      takingOver: refused.why,
    });
  };

  const stateOf = ({ id, snapshot }: Conversation): State => {
    const draft = snapshot();
    return { draft, contents: contentsFor(id, draft) };
  };

  const stopTimer = (conversation: Conversation): void => {
    clearTimeout(conversation.timer);
    conversation.timer = undefined;
  };

  const letGo = (conversation: Conversation): void => {
    conversation.released = true;
    owners.release(conversation.key, conversation.file.path);
  };

  const saved = (conversation: Conversation, hadNoFile: boolean): void => {
    const { file, taken } = conversation;
    for (const path of taken)
      try {
        fs.removeNow(path);
        taken.delete(path);
      } catch (error) {
        report(path, error);
      }
    if (kept !== undefined && file.exists) letGo(conversation);
    else if (hadNoFile && file.exists) tidy();
  };

  const unsaved = (
    { file, taken }: Conversation,
    contents: string | undefined,
  ) => taken.size > 0 || file.needs(contents);

  const saveNow = (conversation: Conversation, deadline: number): void => {
    stopTimer(conversation);
    conversation.again = false;
    const { file, closedWith, released } = conversation;
    if (released) return;
    try {
      const { contents } = closedWith ?? stateOf(conversation);
      if (!unsaved(conversation, contents)) return file.cancel();
      const hadNoFile = !file.exists;
      file.saveNow(contents, deadline);
      saved(conversation, hadNoFile);
    } catch (error) {
      report(file.path, error);
    }
  };

  const saveOnce = async (conversation: Conversation): Promise<void> => {
    const { file } = conversation;
    try {
      const { contents } = stateOf(conversation);
      if (!unsaved(conversation, contents)) return;
      const hadNoFile = !file.exists;
      const outcome: Saved = await file.save(contents);
      if (outcome === "outlasted") conversation.again = true;
      if (outcome === "saved") saved(conversation, hadNoFile);
    } catch (error) {
      report(file.path, error);
    }
  };

  const save = async (conversation: Conversation): Promise<void> => {
    stopTimer(conversation);
    conversation.again = true;
    if (conversation.saving) return;
    conversation.saving = true;
    while (conversation.again && conversation.closedWith === undefined) {
      conversation.again = false;
      await saveOnce(conversation);
    }
    conversation.saving = false;
  };

  const schedule = (conversation: Conversation): void => {
    const now = Date.now();
    if (conversation.timer === undefined) conversation.deadline = now + mostMs;
    else clearTimeout(conversation.timer);
    conversation.timer = setTimeout(
      () => void save(conversation),
      Math.min(idleMs, Math.max(0, conversation.deadline - now)),
    );
  };

  const readClaimed = (paths: readonly string[]) =>
    paths.flatMap((path) => {
      try {
        return [{ path, contents: readFileSync(path, "utf8") }];
      } catch (error) {
        report(path, error);
        return [];
      }
    });

  const takeOver = (conversation: Conversation): Draft | undefined => {
    const { id, key, file } = conversation;
    const { claimed, refused } = owners.claim(key);
    if (refused) reportRefusal(key, refused);
    let own: string | undefined;
    try {
      own = file.read();
    } catch (error) {
      report(file.path, error);
    }
    const mine = parsed(id, own);
    file.adopt(mine && own);
    const read = readClaimed(
      claimed.sort((a, b) => a.writtenAt - b.writtenAt).map(({ path }) => path),
    );
    if (read.length === 0) return mine;
    const draft = merged(
      [mine, ...read.map(({ contents }) => parsed(id, contents))].filter(
        (each) => each !== undefined,
      ),
    );
    for (const { path } of read) conversation.taken.add(path);
    try {
      const hadNoFile = !file.exists;
      file.saveNow(contentsFor(id, draft), fs.now() + FLUSH_WAIT_MS);
      saved(conversation, hadNoFile);
    } catch (error) {
      report(file.path, error);
    }
    return draft;
  };

  const flush = (): void => {
    const deadline = fs.now() + FLUSH_WAIT_MS;
    for (const conversation of conversations.values())
      saveNow(conversation, deadline);
  };

  const sign = setInterval(() => {
    const present: string[] = [];
    for (const conversation of conversations.values())
      if (conversation.file.vanished) void save(conversation);
      else if (conversation.file.exists) present.push(conversation.file.path);
    owners.showLife(present);
  }, signMs);
  sign.unref();

  const close = (): ReadonlySet<string> => {
    if (kept !== undefined) return kept;
    const files: string[] = [];
    for (const conversation of conversations.values())
      try {
        const state = stateOf(conversation);
        conversation.closedWith = state;
        if (state.draft !== undefined)
          files.push(
            ...[state.draft.box, ...state.draft.waiting].flatMap((part) =>
              part.files.map((file) => file.id),
            ),
          );
      } catch (error) {
        report(conversation.file.path, error);
      }
    kept = new Set(files);
    clearInterval(sign);
    const settledBefore = [...conversations.values()].filter(
      ({ file, closedWith }) =>
        closedWith !== undefined &&
        file.exists &&
        !file.needs(closedWith.contents),
    );
    flush();
    for (const conversation of settledBefore) letGo(conversation);
    owners.retire();
    return kept;
  };

  tidy();

  return {
    open(conversationId, snapshot) {
      const known = conversations.get(conversationId);
      if (known) saveNow(known, fs.now() + FLUSH_WAIT_MS);
      const key = createHash("sha256")
        .update(conversationId)
        .digest("hex")
        .slice(0, KEY_LENGTH);
      const conversation: Conversation = known ?? {
        key,
        id: conversationId,
        file: new DraftFile(owners.pathFor(key), fs),
        snapshot,
        taken: new Set(),
        closedWith: undefined,
        timer: undefined,
        deadline: 0,
        saving: false,
        again: false,
        released: false,
      };
      conversations.set(conversationId, conversation);
      conversation.snapshot = snapshot;
      const restored = kept === undefined ? takeOver(conversation) : undefined;
      const current = () =>
        kept === undefined && conversation.snapshot === snapshot;
      return {
        saved: restored,
        changed: () => {
          if (current()) schedule(conversation);
        },
        sending: () => {
          if (current()) void save(conversation);
        },
      };
    },
    flush,
    close,
    onProblem(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
