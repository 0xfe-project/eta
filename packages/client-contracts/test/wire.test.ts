/**
 * The shared wire across reconnects: what is subscribed again, what is kept on screen meanwhile,
 * what is rejected, and how long it waits. Both kinds of socket: one that reports its handshake
 * (the page's and the TUI's WebSocket) and one that does not (the phone's).
 */
import type { ClientFrame } from "@eta/client-wire-proto";
import type { WireSocketEvents, WireState } from "../src/wire";
import { afterEach, beforeEach, describe, expect, it } from "xmas:test";
import { initialWireState, Wire, WireError } from "../src/wire";

function createFakeTimers() {
  let now = 0;
  let nextId = 1_000_000;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const fakeIds = new WeakMap<object, number>();

  const makeHandle = (id: number): ReturnType<typeof setTimeout> => {
    const handle = {
      ref() {
        return handle;
      },
      unref() {
        return handle;
      },
      hasRef() {
        return true;
      },
      refresh() {
        return handle;
      },
      close() {
        timers.delete(id);
        return handle;
      },
      [Symbol.toPrimitive]() {
        return id;
      },
    };
    fakeIds.set(handle, id);
    return handle as unknown as ReturnType<typeof setTimeout>;
  };

  const install = (): void => {
    now = 0;
    timers.clear();
    globalThis.setTimeout = ((
      callback: (...args: unknown[]) => void,
      delay = 0,
      ...args: unknown[]
    ): ReturnType<typeof setTimeout> => {
      const id = nextId++;
      const ms = Math.max(0, Number(delay) || 0);
      timers.set(id, { at: now + ms, fn: () => callback(...args) });
      return makeHandle(id);
    }) as typeof setTimeout;
    globalThis.clearTimeout = ((
      handle?: ReturnType<typeof setTimeout> | number | null,
    ): void => {
      if (handle === undefined || handle === null) return;
      const id =
        typeof handle === "number"
          ? handle
          : typeof handle === "object"
            ? fakeIds.get(handle)
            : undefined;
      if (id === undefined || !timers.delete(id)) realClearTimeout(handle);
    }) as typeof clearTimeout;
  };

  const restore = (): void => {
    timers.clear();
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
  };

  const advance = (ms: number): void => {
    const target = now + ms;
    for (;;) {
      let nextKey: number | undefined;
      let nextEntry: { at: number; fn: () => void } | undefined;
      for (const [id, entry] of timers) {
        if (
          entry.at <= target &&
          (nextEntry === undefined || entry.at < nextEntry.at)
        ) {
          nextKey = id;
          nextEntry = entry;
        }
      }
      if (nextKey === undefined || nextEntry === undefined) break;
      timers.delete(nextKey);
      now = nextEntry.at;
      nextEntry.fn();
    }
    now = target;
  };

  return { install, restore, advance };
}

const fakeTimers = createFakeTimers();

class Socket {
  readonly sent: ClientFrame[] = [];
  closed = false;
  readonly events: WireSocketEvents;
  constructor(events: WireSocketEvents) {
    this.events = events;
  }
  send(text: string): void {
    this.sent.push(JSON.parse(text) as ClientFrame);
  }
  close(): void {
    this.closed = true;
  }
  receive(frame: object): void {
    this.events.message(JSON.stringify(frame));
  }
  subscribed(): string[] {
    return this.sent.flatMap((frame) =>
      frame.op === "subscribe" ? [frame.target] : [],
    );
  }
}

const hello = (
  state: Record<string, object> = {},
  extra: { heartbeat?: true; build?: string } = {},
) => ({
  type: "hello",
  ops: [{ name: "a.go", target: "a", action: "go" }],
  mounted: [],
  state,
  ...extra,
});

const snapshot = (value: unknown, revision = "1") => ({
  sections: { s: value },
  revisions: { s: revision },
});

function setup(
  timing: { heartbeatMs?: number; heartbeatTimeoutMs?: number } = {},
) {
  let state = initialWireState();
  const store = {
    getState: () => state,
    setState: (
      update: Partial<WireState> | ((s: WireState) => Partial<WireState>),
    ) => {
      state = {
        ...state,
        ...(typeof update === "function" ? update(state) : update),
      };
    },
  };
  const sockets: Socket[] = [];
  const seen: string[] = [];
  const wire = new Wire({
    store,
    initialRetryMs: 100,
    maxRetryMs: 400,
    ...timing,
    open: (events) => {
      const socket = new Socket(events);
      sockets.push(socket);
      return socket;
    },
    observer: {
      hello: () => seen.push("hello"),
      attemptFailed: () => seen.push("failed"),
      dropped: () => seen.push("dropped"),
    },
  });
  wire.connect();
  const last = () => sockets.at(-1)!;
  return { wire, sockets, seen, last, state: () => state };
}

beforeEach(() => {
  fakeTimers.install();
});

afterEach(() => {
  fakeTimers.restore();
});

describe("a dropped connection", () => {
  it("subscribes again to what still has users, and keeps it on screen until the snapshot", () => {
    const { wire, sockets, last, state } = setup();
    last().events.open();
    last().receive(hello());
    wire.subscribe("kept");
    const release = wire.subscribe("released");
    last().receive({
      type: "state",
      target: "kept",
      version: 1,
      snapshot: snapshot("old"),
    });
    release();

    last().events.close();
    expect(state().status).toBe("reconnecting");
    fakeTimers.advance(100);
    expect(sockets).toHaveLength(2);
    last().events.open();
    expect(last().subscribed()).toEqual(["kept"]);

    last().receive(hello());
    expect(state().status).toBe("open");
    expect(state().targets.kept?.sections.s).toBe("old");
    last().receive({
      type: "state",
      target: "kept",
      version: 1,
      snapshot: snapshot("new", "2"),
    });
    expect(state().targets.kept?.sections.s).toBe("new");
    // Subscribed once on the new socket, not again at hello.
    expect(last().subscribed()).toEqual(["kept"]);
  });

  it("rejects the calls waiting on it, and does not send them again", async () => {
    const { wire, last } = setup();
    last().events.open();
    last().receive(hello());
    const waiting = wire.call("a", "go").catch((error: unknown) => error);
    last().events.close();
    const failure = await waiting;
    expect(failure).toBeInstanceOf(WireError);
    expect((failure as WireError).code).toBe("disconnected");
    await expect(wire.call("a", "go")).rejects.toMatchObject({
      code: "disconnected",
      message: "not connected",
    });
    fakeTimers.advance(100);
    last().events.open();
    expect(last().sent.filter((frame) => frame.op === "call")).toEqual([]);
  });

  it("waits a doubling pause up to the cap, back to the first one after a hello", () => {
    const { sockets, last, seen } = setup();
    const gaps: number[] = [];
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const before = sockets.length;
      last().events.close();
      let waited = 0;
      while (sockets.length === before) {
        fakeTimers.advance(50);
        waited += 50;
      }
      gaps.push(waited);
    }
    expect(gaps).toEqual([100, 200, 400, 400]);
    expect(seen).toEqual(["failed", "failed", "failed", "failed"]);

    last().events.open();
    last().receive(hello());
    last().events.close();
    expect(seen.slice(-2)).toEqual(["hello", "dropped"]);
    fakeTimers.advance(99);
    const count = sockets.length;
    fakeTimers.advance(1);
    expect(sockets.length).toBe(count + 1);
  });

  it("can be retried at once", () => {
    const { wire, sockets, last } = setup();
    last().events.close();
    wire.retryNow();
    expect(sockets).toHaveLength(2);
    // The pending pause was cancelled: no third socket when it would have run out.
    fakeTimers.advance(1_000);
    expect(sockets).toHaveLength(2);
  });

  it("is not retried once closed, and a closed socket's frames are ignored", () => {
    const { wire, sockets, last, state } = setup();
    const socket = last();
    socket.events.open();
    socket.receive(hello());
    wire.close();
    expect(socket.closed).toBe(true);
    socket.receive({
      type: "event",
      target: "x",
      name: "target:missing",
      data: null,
    });
    socket.events.close();
    fakeTimers.advance(10_000);
    expect(sockets).toHaveLength(1);
    expect(state().missing).toEqual({});
  });
});

describe("a socket that does not report its handshake", () => {
  it("sends nothing before hello, then subscribes again to what has users", async () => {
    const { wire, last } = setup();
    wire.subscribe("t");
    await expect(wire.call("a", "go")).rejects.toMatchObject({
      code: "disconnected",
    });
    expect(last().sent).toEqual([]);

    last().receive(hello());
    expect(last().subscribed()).toEqual(["t"]);

    last().events.close();
    fakeTimers.advance(100);
    expect(last().sent).toEqual([]);
    last().receive(hello());
    expect(last().subscribed()).toEqual(["t"]);
  });
});

describe("hello", () => {
  it("replaces the eager targets, forgets the missing ones, and keeps a released eager target unfollowed", () => {
    const { wire, last, state } = setup();
    last().events.open();
    last().receive(hello({ settings: snapshot("a") }));
    wire.subscribe("gone");
    last().receive({
      type: "event",
      target: "gone",
      name: "target:missing",
      data: null,
    });
    expect(state().missing).toEqual({ gone: true });

    const missing = state().missing;
    const release = wire.subscribe("settings");
    last().receive({
      type: "state",
      target: "settings",
      version: 3,
      snapshot: snapshot("b", "2"),
    });
    // State for another target leaves the missing ones as they were, the same object.
    expect(state().missing).toBe(missing);
    release();
    expect(state().targets.settings).toMatchObject({
      version: 0,
      sections: { s: "b" },
    });

    last().events.close();
    fakeTimers.advance(100);
    last().events.open();
    last().receive(hello({ settings: snapshot("c", "3") }));
    expect(state().missing).toEqual({});
    expect(state().targets.settings?.sections.s).toBe("c");
  });
});

describe("state for a target", () => {
  it("forgets a target's missing mark once state for it arrives", () => {
    const { wire, last, state } = setup();
    last().events.open();
    last().receive(hello());
    wire.subscribe("t");
    last().receive({
      type: "event",
      target: "t",
      name: "target:missing",
      data: null,
    });
    expect(state().missing).toEqual({ t: true });
    last().receive({
      type: "state",
      target: "t",
      version: 1,
      snapshot: snapshot("found"),
    });
    expect(state().missing).toEqual({});
    expect(state().targets.t?.sections.s).toBe("found");
  });

  it("keeps a released eager target still against a frame already on its way, and follows it again on a new subscription", () => {
    const { wire, last, state } = setup();
    last().events.open();
    last().receive(hello({ eager: snapshot("a") }));
    const release = wire.subscribe("eager");
    last().receive({
      type: "state",
      target: "eager",
      version: 3,
      snapshot: snapshot("b", "2"),
    });
    release();
    // The frame the host sent before it heard the unsubscribe.
    last().receive({
      type: "state",
      target: "eager",
      version: 4,
      snapshot: snapshot("late", "9"),
    });
    expect(state().targets.eager).toMatchObject({
      version: 0,
      sections: { s: "b" },
    });

    wire.subscribe("eager");
    last().receive({
      type: "state",
      target: "eager",
      version: 1,
      snapshot: snapshot("c", "3"),
    });
    expect(state().targets.eager).toMatchObject({
      version: 1,
      sections: { s: "c" },
    });
  });
});

const pings = (socket: Socket) =>
  socket.sent.filter((frame) => frame.op === "ping").length;

describe("the heartbeat", () => {
  function greeted() {
    const world = setup({ heartbeatMs: 1_000, heartbeatTimeoutMs: 500 });
    world.last().events.open();
    world.last().receive(hello({}, { heartbeat: true }));
    return world;
  }

  it("pings a host that answers pings, and an answer keeps the connection", () => {
    const { sockets, last, state } = greeted();
    fakeTimers.advance(1_000);
    expect(pings(last())).toBe(1);
    last().receive({ type: "pong" });
    fakeTimers.advance(1_000);
    expect(pings(last())).toBe(2);
    // Any frame is an answer, not only a pong.
    fakeTimers.advance(400);
    last().receive({ type: "event", target: "a", name: "x", data: null });
    fakeTimers.advance(600);
    expect(pings(last())).toBe(3);
    expect(state().status).toBe("open");
    expect(sockets).toHaveLength(1);
  });

  it("counts a connection that stops answering as dropped, and reconnects", async () => {
    const { wire, sockets, last, state, seen } = greeted();
    const socket = last();
    const waiting = wire.call("a", "go").catch((error: unknown) => error);
    fakeTimers.advance(1_000);
    expect(pings(socket)).toBe(1);
    fakeTimers.advance(499);
    expect(state().status).toBe("open");
    fakeTimers.advance(1);
    expect(state().status).toBe("reconnecting");
    expect(socket.closed).toBe(true);
    expect(seen.at(-1)).toBe("dropped");
    // The call it was waiting on is rejected, not sent again.
    expect(await waiting).toMatchObject({ code: "disconnected" });
    // Its late close changes nothing.
    socket.events.close();
    fakeTimers.advance(100);
    expect(sockets).toHaveLength(2);
    expect(last().sent.filter((frame) => frame.op === "call")).toEqual([]);
  });

  it("never pings a host whose hello does not offer it, so its silence is no drop", () => {
    const { sockets, last, state } = setup({
      heartbeatMs: 1_000,
      heartbeatTimeoutMs: 500,
    });
    last().events.open();
    last().receive(hello());
    fakeTimers.advance(60_000);
    expect(pings(last())).toBe(0);
    expect(state().status).toBe("open");
    expect(sockets).toHaveLength(1);
  });
});

describe("an attempt that never hears hello", () => {
  it("is given up on and retried", () => {
    const { sockets, last, state, seen } = setup({ heartbeatTimeoutMs: 500 });
    const stuck = last();
    stuck.events.open();
    fakeTimers.advance(499);
    expect(sockets).toHaveLength(1);
    fakeTimers.advance(1);
    expect(stuck.closed).toBe(true);
    expect(state().status).toBe("reconnecting");
    expect(seen).toEqual(["failed"]);
    fakeTimers.advance(100);
    expect(sockets).toHaveLength(2);
    last().receive(hello());
    fakeTimers.advance(60_000);
    expect(state().status).toBe("open");
  });
});

describe("waking", () => {
  it("reconnects at once instead of waiting out a long pause", () => {
    const { wire, sockets, last } = setup();
    // In the background: every attempt fails, and the pause grows to its cap.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const before = sockets.length;
      last().events.close();
      while (sockets.length === before) fakeTimers.advance(50);
    }
    last().events.close();
    const before = sockets.length;
    wire.wake();
    expect(sockets).toHaveLength(before + 1);
    // And the pause starts over from the first one.
    last().events.close();
    fakeTimers.advance(100);
    expect(sockets).toHaveLength(before + 2);
  });

  it("checks a connection that looks open at once, and replaces it when nobody answers", () => {
    const { wire, sockets, last, state } = setup({
      heartbeatMs: 15_000,
      heartbeatTimeoutMs: 500,
    });
    last().events.open();
    last().receive(hello({}, { heartbeat: true }));
    wire.wake();
    expect(pings(last())).toBe(1);
    fakeTimers.advance(500);
    expect(state().status).toBe("reconnecting");
    fakeTimers.advance(100);
    expect(sockets).toHaveLength(2);
  });
});

describe("the host's build", () => {
  it("is what the last hello said, and gone after a hello from a host that says none", () => {
    const { last, state } = setup();
    last().events.open();
    last().receive(hello({}, { build: "0.5.0" }));
    expect(state().build).toBe("0.5.0");

    last().events.close();
    fakeTimers.advance(100);
    last().events.open();
    last().receive(hello());
    expect(state().build).toBeUndefined();
  });
});
