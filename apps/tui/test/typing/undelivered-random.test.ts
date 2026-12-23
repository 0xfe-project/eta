import type { AttachmentView, MessageView } from "@eta/client-contracts";
import type { DraftFs } from "../../src/config/draft-file";
import type { DraftStore } from "../../src/config/drafts";
import type { Extension } from "../../src/extensions/types";
import { readdir, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createDraftStore } from "../../src/config/drafts";
import { WireError } from "../../src/connection/wire";
import { CONVERSATION_VIEW } from "../../src/ext/conversation/kind";
import { ID, row } from "../conversation/pane";
import { tempDir, until } from "../support/temp";
import { draftRuns } from "../ui-support/draft-runs";
import { eagerDraftFs } from "../ui-support/eager-draft-fs";
import { flush, KEYS, plain } from "../ui-support/render";
import { callsOf, inputBox, settle, typingApp } from "./world";

interface Call {
  clientId: string;
  text: string;
  items: string[];
  answered: boolean;
  resolve: () => void;
  reject: (error: unknown) => void;
}

type State =
  | "pending"
  | "delivered"
  | "cleared"
  | "uncounted"
  | { sentIn: Call };

const OPS = [
  "conversations.send",
  "conversations.attach",
  "conversations.unattach",
];
const ITEM = /w\d+\b|f\d+\.att/g;
const HOUR_MS = 60 * 60 * 1_000;
const STARTED_AGO_MS = 100 * HOUR_MS;

const reopener: Extension = {
  id: "zz-reopen",
  commands: [
    {
      name: "reopenit",
      args: [],
      summary: { en: "Reopen", zh: "重开" },
      examples: [],
      requiredOps: [],
      run: (ctx) => ctx.openTab({ kind: CONVERSATION_VIEW, id: ID }),
    },
  ],
};

const times = (name: string, count: number): string[] =>
  Array.from<string>({ length: count }).fill(name);

function random(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state * 48271) % 2147483647;
    return state % below;
  };
}

async function world(seed: number) {
  const directory = await tempDir("eta-random-");
  const drafts = join(directory, "tui-drafts");
  const names = new Map<string, string>();
  const uploaded = new Set<string>();
  const items = new Map<string, State>();
  const calls: Call[] = [];
  const arrived: MessageView[] = [];
  const log: string[] = [];
  let counter = 0;
  let online = true;
  let diskFails = false;
  const refusing =
    <Args extends string[]>(real: (...args: Args) => Promise<void>) =>
    async (...args: Args): Promise<void> => {
      if (diskFails) {
        diskFails = false;
        throw Object.assign(new Error("full"), { code: "ENOSPC" });
      }
      await real(...args);
    };
  const fs: DraftFs = {
    ...eagerDraftFs,
    rename: refusing(eagerDraftFs.rename),
    rm: refusing(eagerDraftFs.rm),
  };
  const next = random(seed);
  const sleeps = seed % 2 === 0;

  const answers = {
    "conversations.attach": (args: Record<string, unknown>) => {
      const id = args.uploadId as string;
      const name = args.name as string;
      names.set(id, name);
      uploaded.add(name);
      const attachment: AttachmentView = {
        id,
        name,
        contentType: "text/plain",
        size: 1,
      };
      return { attachment };
    },
    "conversations.send": (args: Record<string, unknown>) =>
      new Promise((resolve, reject) => {
        const attached = (args.attachments ?? []) as string[];
        const call: Call = {
          clientId: args.clientId as string,
          text: args.text as string,
          items: [
            ...((args.text as string).match(ITEM) ?? []),
            ...attached.map((id) => names.get(id)!),
          ],
          answered: false,
          resolve: () => resolve({ message: { seq: 1_000 }, nobody: false }),
          reject,
        };
        calls.push(call);
        for (const item of call.items) items.set(item, { sentIn: call });
      }),
  };

  const runs = draftRuns();
  const window = () => {
    const machine = runs.beside();
    const started = Date.now() - STARTED_AGO_MS;
    const clock = vi.spyOn(Date, "now").mockReturnValue(started);
    let dead = false;
    const whileAlive =
      <Args extends unknown[]>(real: (...args: Args) => Promise<void>) =>
      async (...args: Args): Promise<void> => {
        if (!dead) await real(...args);
      };
    const own: DraftFs = {
      ...fs,
      writeFile: whileAlive(fs.writeFile),
      rename: whileAlive(fs.rename),
      rm: whileAlive(fs.rm),
      replaceNow: (path, contents) => {
        if (!dead) fs.replaceNow(path, contents);
      },
      removeNow: (path) => {
        if (!dead) fs.removeNow(path);
      },
    };
    const store = createDraftStore(
      drafts,
      { idleMs: 10, signMs: 200 },
      own,
      machine,
    );
    clock.mockRestore();
    const die = () => {
      dead = true;
    };
    return { machine, store, die };
  };
  const start = (store: DraftStore) =>
    typingApp(
      { messages: [...arrived], ops: OPS },
      {
        extensions: [reopener],
        drafts: store,
        answers,
        rows: 60,
        columns: 120,
      },
    );
  let own = window();
  let app = await start(own.store);
  type Peer = ReturnType<typeof window> & { app: typeof app };
  let peer: Peer | undefined;
  const beside = async (): Promise<Peer> => {
    if (peer) return peer;
    const opened = window();
    peer = { ...opened, app: await start(opened.store) };
    await settle(40);
    return peer;
  };

  const shown = (from = app) => {
    const files = plain(from)
      .split("\n")
      .filter((line) => line.startsWith("+ "))
      .join(" ");
    return [...(`${inputBox(from)} ${files}`.match(ITEM) ?? [])];
  };
  const onScreen = (text: string) =>
    until(
      async () => {
        await flush();
        return plain(app).includes(text);
      },
      20_000,
      `the screen to show ${text}`,
    );
  const revive = (from = app) => {
    for (const item of shown(from)) items.set(item, "pending");
  };
  const afterClearing = (item: string): State => {
    const carrying = calls.filter((call) => call.items.includes(item));
    const flying = carrying.filter((call) => !call.answered).at(-1);
    if (flying) return { sentIn: flying };
    return carrying.length <= 1 ? "cleared" : "uncounted";
  };
  const clearBox = async (from = app) => {
    const before = shown(from).filter((item) => !item.endsWith(".att"));
    if (inputBox(from).startsWith("Write a message")) return;
    await from.press(KEYS.ctrlC);
    for (const item of before) items.set(item, afterClearing(item));
  };

  const settleCall = (call: Call) => {
    call.answered = true;
    for (const item of call.items) {
      const state = items.get(item);
      if (typeof state === "object" && state.sentIn === call)
        items.set(item, "delivered");
    }
  };
  const arrive = (call: Call) => {
    const id = call.clientId;
    if (arrived.some((message) => message.id === id)) return;
    arrived.push(row(arrived.length + 1, { id, text: call.text }));
  };
  const open = () => calls.filter((call) => !call.answered);
  const openFrom = (from: typeof app) => {
    const made = new Set(
      callsOf(from.calls, "conversations.send").map((args) => args.clientId),
    );
    return open().filter((call) => made.has(call.clientId));
  };
  const undelivered = (call: Call) => {
    for (const item of call.items) {
      const state = items.get(item);
      if (typeof state === "object" && state.sentIn === call)
        items.set(item, "pending");
    }
  };
  const lose = (
    call: Call,
    reached: boolean,
    code: "disconnected" | "timeout",
  ) => {
    if (reached) arrive(call);
    call.answered = true;
    call.reject(new WireError(code, "no answer"));
    if (reached) settleCall(call);
    else undelivered(call);
  };

  const close = async (from: typeof app, held: ReturnType<typeof window>) => {
    const flying = openFrom(from);
    from.controller.setPhase({ name: "stopped" });
    from.status("reconnecting");
    const reachedLater: Call[] = [];
    for (const call of flying) {
      const reached = next(2) === 0;
      if (reached) reachedLater.push(call);
      call.answered = true;
      call.reject(new WireError("disconnected", "closed"));
      if (!reached) undelivered(call);
    }
    for (const call of reachedLater) {
      arrive(call);
      settleCall(call);
    }
    await settle(40);
    held.store.flush();
    from.unmount();
    runs.end(held.machine);
  };

  const steps: Record<string, () => Promise<void>> = {
    sleep: async () => {
      const slept = (next(2) === 0 ? 7 : 25) * HOUR_MS;
      const then = new Date(Date.now() - slept);
      for (const name of await readdir(drafts).catch(() => []))
        await utimes(join(drafts, name), then, then).catch(() => undefined);
      runs.bootedAgo(slept / 2);
    },
    type: async () => {
      const word = `w${++counter}`;
      items.set(word, "pending");
      await app.type(` ${word} `);
      revive();
    },
    attach: async () => {
      const name = `f${++counter}.att`;
      const path = join(directory, name);
      await writeFile(path, "x");
      await app.press(KEYS.paste(path));
      await onScreen(`Attach ${name}?`);
      await app.press(KEYS.alt("a"));
      await until(
        () => uploaded.has(name) || plain(app).includes("at most 10 files"),
        20_000,
        `${name} to be uploaded`,
      );
      await settle(30);
      if (shown().includes(name)) items.set(name, "pending");
      revive();
    },
    enter: async () => {
      await app.press(KEYS.enter);
    },
    offline: async () => {
      online = false;
      app.status("reconnecting");
      for (const call of open()) lose(call, false, "disconnected");
    },
    online: async () => {
      online = true;
      app.status("open");
    },
    deliver: async () => {
      const [call] = open();
      if (!call) return;
      arrive(call);
      settleCall(call);
      call.resolve();
      app.push([...arrived]);
    },
    fail: async () => {
      const [call] = open();
      if (!call) return;
      call.answered = true;
      call.reject(new Error("refused"));
      undelivered(call);
    },
    silent: async () => {
      const [call] = open();
      if (call) lose(call, false, "timeout");
    },
    up: async () => {
      await app.press(KEYS.up);
      for (const item of shown())
        if (items.get(item) === "cleared") items.set(item, "pending");
    },
    clear: async () => {
      await clearBox();
    },
    reopen: async () => {
      await app.press(KEYS.ctrlW);
      await app.press("\u0010");
      await app.type("reopenit");
      await app.press(KEYS.enter);
      await settle(700);
    },
    restart: async () => {
      await close(app, own);
      online = true;
      own = window();
      app = await start(own.store);
    },
    peerType: async () => {
      const other = await beside();
      const word = `w${++counter}`;
      items.set(word, "pending");
      await other.app.type(` ${word} `);
      revive(other.app);
    },
    peerEnter: async () => {
      const other = await beside();
      await other.app.press(KEYS.enter);
    },
    peerClear: async () => {
      await clearBox((await beside()).app);
    },
    peerClose: async () => {
      if (!peer) return;
      await close(peer.app, peer);
      peer = undefined;
    },
    peerKill: async () => {
      if (!peer) return;
      await settle(40);
      peer.store.flush();
      for (const call of openFrom(peer.app)) {
        call.answered = true;
        if (next(2) === 0) {
          arrive(call);
          settleCall(call);
        } else undelivered(call);
      }
      peer.die();
      peer.app.unmount();
      runs.end(peer.machine);
      peer = undefined;
    },
    diskfail: async () => {
      diskFails = true;
    },
  };

  const weighted: string[] = [
    ...times("type", 6),
    ...times("enter", 5),
    ...times("attach", 2),
    ...times("offline", 2),
    ...times("online", 3),
    ...times("deliver", 2),
    "fail",
    "silent",
    ...times("up", 2),
    "clear",
    "reopen",
    "restart",
    ...times("peerType", 3),
    "peerEnter",
    "peerClear",
    "peerClose",
    "peerKill",
    "diskfail",
    ...(sleeps ? times("sleep", 2) : []),
  ];

  return {
    log,
    async run(length: number) {
      for (let i = 0; i < length; i++) {
        const name = weighted[next(weighted.length)]!;
        await steps[name]!();
        await settle(15);
        log.push(
          `${name}${online ? "" : "*"}: ${JSON.stringify(inputBox(app))}`,
        );
      }
      await steps[next(2) === 0 ? "peerClose" : "peerKill"]!();
      await steps.restart!();
      await settle(80);
      const expected = new Map(items);
      const before = callsOf(app.calls, "conversations.send").length;
      await app.press(KEYS.enter);
      await settle(40);
      const [sent] = callsOf(app.calls, "conversations.send").slice(before);
      const found = [
        ...(((sent?.text as string | undefined) ?? "").match(ITEM) ?? []),
        ...((sent?.attachments ?? []) as string[]).map((id) => names.get(id)!),
      ];
      app.unmount();
      const sentAs = (item: string) =>
        new Set(
          calls
            .filter((call) => call.items.includes(item))
            .map((call) => call.clientId),
        ).size;
      const allArrived = (item: string) =>
        calls
          .filter((call) => call.items.includes(item))
          .every((call) =>
            arrived.some((message) => message.id === call.clientId),
          );
      return { expected, found, sentAs, allArrived, sleeps };
    },
  };
}

describe("what has not been delivered", () => {
  it.each(Array.from({ length: 40 }, (_, i) => i + 1))(
    "is in the box once after a restart, and what arrived is not (seed %i)",
    async (seed) => {
      const w = await world(seed);
      const { expected, found, sentAs, allArrived, sleeps } = await w.run(30);
      const lost = [...expected]
        .filter(([item, state]) => state === "pending" && !found.includes(item))
        .map(([item]) => item);
      const stale = found.filter(
        (item) => expected.get(item) === "delivered" && allArrived(item),
      );
      const twice = found.filter(
        (item) =>
          found.filter((other) => other === item).length >
          Math.max(1, sentAs(item)),
      );
      const back = found.filter((item) => expected.get(item) === "cleared");
      const checked = sleeps ? { lost } : { lost, stale, twice, back };
      expect(checked, w.log.join("\n")).toEqual(
        sleeps ? { lost: [] } : { lost: [], stale: [], twice: [], back: [] },
      );
    },
    120_000,
  );
});
