import type { WireSocketEvents } from "@eta/client-contracts/wire";
import type { HostAddress } from "../src/services/host";
import { WireError } from "@eta/client-contracts/wire";
import { expect, test } from "nsh/test";
import { syncLocalSessionAuth } from "../src/pages/settings/machines/remote-access";
import { createHost, deliverFrame } from "../src/services/host";
import {
  conversationUploads,
  createUploadQueue,
} from "../src/services/upload-queue";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function createTestHost() {
  const sockets: WireSocketEvents[] = [];
  const host = createHost({
    openSocket: (_address, events) => {
      sockets.push(events);
      return {
        send: () => {},
        close: () => {},
      };
    },
  });
  const greet = (index = -1) => {
    host.reconnect();
    sockets.at(index)?.message(
      JSON.stringify({
        type: "hello",
        ops: ["upgrade.check"],
        mounted: [],
        state: {},
      }),
    );
  };
  return { host, sockets, greet };
}

test("host.setToken updates address and subsequent reconnects open with the new token", async () => {
  const opened: HostAddress[] = [];
  let lastEvents: WireSocketEvents | undefined;

  const host = createHost({
    openSocket: (address, events) => {
      opened.push({ ...address });
      lastEvents = events;
      return {
        send: () => {},
        close: () => {},
      };
    },
  });

  host.start({ origin: "http://127.0.0.1:8787" });
  expect(opened).toEqual([{ origin: "http://127.0.0.1:8787" }]);
  expect(host.address()).toEqual({ origin: "http://127.0.0.1:8787" });

  // Setting the token updates host.address() without tearing down the live wire.
  host.setToken("tok-1");
  expect(host.address()).toEqual({
    origin: "http://127.0.0.1:8787",
    token: "tok-1",
  });
  expect(opened).toHaveLength(1);

  // When the socket later drops and reconnects, openSocket receives the updated token.
  lastEvents?.close();
  host.reconnect();
  expect(opened).toEqual([
    { origin: "http://127.0.0.1:8787" },
    { origin: "http://127.0.0.1:8787", token: "tok-1" },
  ]);

  // syncLocalSessionAuth on non-web routes through host.setToken for future reconnects too.
  const synced = await syncLocalSessionAuth(host, "tok-2", { os: "macos" });
  expect(synced).toBe(true);
  expect(host.address()).toEqual({
    origin: "http://127.0.0.1:8787",
    token: "tok-2",
  });

  lastEvents?.close();
  host.reconnect();
  expect(opened.at(-1)).toEqual({
    origin: "http://127.0.0.1:8787",
    token: "tok-2",
  });

  host.start(null);
});

test("dropping the socket across > 2s and repeated reconnect cycles keeps host.disconnected() false", async () => {
  const { host, sockets, greet } = createTestHost();
  host.start({ origin: "http://127.0.0.1:8787" });
  greet();
  expect(host.state().status).toBe("open");
  expect(host.disconnected()).toBe(false);

  sockets.at(-1)?.close();
  expect(host.state().status).toBe("reconnecting");
  expect(host.disconnected()).toBe(false);

  for (let i = 0; i < 3; i++) {
    host.reconnect();
    sockets.at(-1)?.close();
    expect(host.disconnected()).toBe(false);
  }

  await wait(2_100);
  expect(host.state().status).toBe("reconnecting");
  expect(host.disconnected()).toBe(false);

  greet();
  expect(host.state().status).toBe("open");
  expect(host.disconnected()).toBe(false);

  host.start(null);
});

test("host.noteBlocked only sets disconnected when not open or paused and resets on hello or start", () => {
  const { host, sockets, greet } = createTestHost();
  host.start({ origin: "http://127.0.0.1:8787" });
  greet();
  expect(host.state().status).toBe("open");

  host.noteBlocked();
  expect(host.disconnected()).toBe(false);

  sockets.at(-1)?.close();
  expect(host.state().status).toBe("reconnecting");
  expect(host.disconnected()).toBe(false);

  host.noteBlocked();
  expect(host.disconnected()).toBe(true);

  greet();
  expect(host.state().status).toBe("open");
  expect(host.disconnected()).toBe(false);

  sockets.at(-1)?.close();
  host.noteBlocked();
  expect(host.disconnected()).toBe(true);

  host.start({ origin: "http://127.0.0.1:8787" });
  expect(host.disconnected()).toBe(false);

  // Five failed attempts in a row after a drop pause automatic retries.
  greet();
  sockets.at(-1)?.close();
  for (let i = 0; i < 5; i++) {
    host.reconnect();
    sockets.at(-1)?.close();
  }
  expect(host.paused()).toBe(true);
  host.noteBlocked();
  expect(host.disconnected()).toBe(true);

  host.start(null);
  expect(host.paused()).toBe(false);
  expect(host.disconnected()).toBe(false);
});

test("host.action marks disconnected only for connection WireErrors while not open", async () => {
  const { host, sockets, greet } = createTestHost();
  host.start({ origin: "http://127.0.0.1:8787" });
  greet();

  // Timeout while open does not mark disconnected.
  await host.action(() => host.call("tasks", "update", {}, { timeoutMs: 20 }));
  expect(host.disconnected()).toBe(false);

  sockets.at(-1)?.close();
  expect(host.state().status).toBe("reconnecting");

  // Server refusal while reconnecting does not mark disconnected.
  await host.action(async () => {
    throw new WireError("server", "task not found");
  });
  expect(host.disconnected()).toBe(false);

  // Disconnected WireError while not open marks blocked and clears on hello.
  await host.action(() => host.call("tasks", "update", {}));
  expect(host.disconnected()).toBe(true);
  greet();
  expect(host.disconnected()).toBe(false);

  // Timeout WireError while socket opened handshake but before hello (status !== "open").
  sockets.at(-1)?.close();
  host.reconnect();
  sockets.at(-1)?.open();
  expect(host.state().status).toBe("reconnecting");
  await host.action(() => host.call("tasks", "update", {}, { timeoutMs: 20 }));
  expect(host.disconnected()).toBe(true);

  greet();
  expect(host.disconnected()).toBe(false);
  host.start(null);
});

test("non-silent host.call and host.optimistic mark disconnected, while switching wires does not", async () => {
  const { host, sockets, greet } = createTestHost();
  host.start({ origin: "http://127.0.0.1:8787" });
  greet();

  sockets.at(-1)?.close();
  await expect(host.call("tasks", "update", {})).rejects.toThrow();
  expect(host.disconnected()).toBe(true);

  greet();
  expect(host.disconnected()).toBe(false);

  sockets.at(-1)?.close();
  await expect(
    host.optimistic("t1", { status: "done" }, () =>
      host.call("tasks", "update", {}),
    ),
  ).rejects.toThrow();
  expect(host.disconnected()).toBe(true);

  greet();
  expect(host.disconnected()).toBe(false);

  // In-flight call rejected when host.start() switches wires must not mark the new wire blocked.
  const pending = host.call("tasks", "update", {}).catch(() => {});
  host.start({ origin: "http://127.0.0.1:8788" });
  await pending;
  expect(host.disconnected()).toBe(false);

  host.start(null);
});

test("background calls (checkUpgrade and silent host.call) fail silently while disconnected", async () => {
  const { host, sockets, greet } = createTestHost();
  host.start({ origin: "http://127.0.0.1:8787" });
  greet();
  sockets.at(-1)?.close();
  expect(host.state().status).toBe("reconnecting");

  await host.checkUpgrade().catch(() => {});
  await host
    .call("sessions", "resync", { session: "s1" }, { silent: true })
    .catch(() => {});
  expect(host.disconnected()).toBe(false);

  host.start(null);
});

test("upload-queue attach marks disconnected on connection failure while unattach stays silent", async () => {
  const { host, sockets, greet } = createTestHost();
  host.start({ origin: "http://127.0.0.1:8787" });
  greet();
  sockets.at(-1)?.close();
  expect(host.state().status).toBe("reconnecting");

  const target = conversationUploads(host, "g1");
  await target.unattach("a1").catch(() => {});
  expect(host.disconnected()).toBe(false);

  let resolveIdle!: () => void;
  const idle = new Promise<void>((resolve) => {
    resolveIdle = resolve;
  });
  const queue = createUploadQueue({
    onIdle: () => resolveIdle(),
  });
  const uploads = queue.uploads(host, target);
  const file = {
    name: "note.txt",
    type: "text/plain",
    size: 4,
    arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
  } as unknown as File;
  uploads.start("u1", file);
  await idle;

  expect(queue.states().u1?.state).toBe("failed");
  expect(host.disconnected()).toBe(true);

  greet();
  expect(host.disconnected()).toBe(false);

  host.start(null);
});

// #1367: a frame handler that throws while the native socket loop is reading (a page render
// error surfacing through wire setState) must not look like a transport failure — the socket
// stays open and later frames still arrive.
test("deliverFrame isolates a throwing message handler and keeps later frames", () => {
  const received: string[] = [];
  let closed = 0;
  const warnings: unknown[] = [];
  const warn = console.warn;
  console.warn = (...args: unknown[]) => warnings.push(args);
  try {
    const events: WireSocketEvents = {
      open: () => {},
      message: (text) => {
        if (text === "bad") throw new Error("render blew up");
        received.push(text);
      },
      close: () => closed++,
    };

    deliverFrame(events, "bad");
    expect(closed).toBe(0);
    expect(warnings.flat().join(" ")).toContain("render blew up");

    deliverFrame(events, "good");
    expect(received).toEqual(["good"]);
    expect(closed).toBe(0);
  } finally {
    console.warn = warn;
  }
});
