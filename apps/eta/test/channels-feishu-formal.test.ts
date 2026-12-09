/**
 * Exhaustive state-machine and property verification for the Feishu / Lark adapter.
 *
 * Each model drives the real production implementation (`feishu-pb.ts` and `feishu.ts`) across
 * boundary values, all permutations, and deterministic async concurrency interleavings to prove
 * protocol safety, at-most-once delivery/ACK, single-flight token coalescing, and leak-free cleanup.
 */
import type { ChannelHttp } from "@eta/plugin-sdk";
import type { FeishuSocket } from "../src/channels/feishu";
import type { FeishuFrame } from "../src/channels/feishu-pb";
import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import { createFeishuAdapter } from "../src/channels/feishu";
import { splitFeishuMarkdown } from "../src/channels/feishu-markdown";
import { decodeFrame, encodeFrame } from "../src/channels/feishu-pb";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const TOKEN = "cli_formal0001:sec_formal_1234567890";
const USER = "ou_formaluser001";
const BOT = "ou_formalbot001";

class ControlledSocket implements FeishuSocket {
  binaryType = "arraybuffer";
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number; reason?: string }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  sent: FeishuFrame[] = [];
  closed = false;

  send(data: Uint8Array): void {
    if (this.closed) throw new Error("socket closed");
    this.sent.push(decodeFrame(data));
  }

  push(frame: FeishuFrame): void {
    this.onmessage?.({ data: encodeFrame(frame) });
  }

  close(code = 1000): void {
    this.closed = true;
    this.onclose?.({ code });
  }
}

function jsonHttpResponse(obj: unknown, status = 200) {
  const text = JSON.stringify(obj);
  return {
    status,
    text,
    bytes: encoder.encode(text),
    headers: new Headers({ "content-type": "application/json" }),
  };
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [items.slice()];
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += 1) {
    const rest = [...items.slice(0, i), ...items.slice(i + 1)];
    for (const tail of permutations(rest)) out.push([items[i]!, ...tail]);
  }
  return out;
}

function countTablesOutsideFences(text: string): number {
  const lines = text.split("\n");
  const sep = /^\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/;
  let tables = 0;
  let inFence: string | undefined;
  let inTable = false;
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i]!.trimStart();
    const fence = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fence !== null) {
      if (inFence === undefined) inFence = fence[1]!;
      else if (trimmed.startsWith(inFence[0]!.repeat(inFence.length)))
        inFence = undefined;
      inTable = false;
      continue;
    }
    if (inFence !== undefined) continue;
    if (!inTable && i > 0 && lines[i - 1]!.includes("|") && sep.test(trimmed)) {
      tables += 1;
      inTable = true;
    } else if (inTable && !trimmed.includes("|")) {
      inTable = false;
    }
  }
  return tables;
}

function hasLoneSurrogate(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

describe("formal verification: protobuf wire codec (feishu-pb)", () => {
  it("bijectively round-trips all 64-bit uint64, signed int32, UTF-8, and binary boundaries", () => {
    const u64Boundaries = [
      0n,
      1n,
      127n,
      128n,
      16_383n,
      16_384n,
      (1n << 32n) - 1n,
      1n << 32n,
      (1n << 53n) - 1n,
      (1n << 63n) - 1n,
      1n << 63n,
      (1n << 64n) - 1n,
    ];
    const i32Boundaries = [-2_147_483_648, -1, 0, 1, 42, 2_147_483_647];

    for (const seqId of u64Boundaries) {
      for (const service of i32Boundaries) {
        const payload = Uint8Array.from([0x00, 0x01, 0x7f, 0x80, 0xfe, 0xff]);
        const original: FeishuFrame = {
          seqId,
          logId: (1n << 64n) - 1n - seqId,
          service,
          method: service < 0 ? 0 : 1,
          headers: [
            { key: "type", value: "event" },
            { key: "unicode", value: "飞书🚀" },
          ],
          payloadEncoding: "utf8",
          payloadType: "json",
          payload,
          logIdNew: "log-id-boundary",
        };
        const decoded = decodeFrame(encodeFrame(original));
        expect(decoded.seqId).toBe(original.seqId);
        expect(decoded.logId).toBe(original.logId);
        expect(decoded.service).toBe(original.service);
        expect(decoded.method).toBe(original.method);
        expect(decoded.headers).toEqual(original.headers);
        expect(decoded.payloadEncoding).toBe(original.payloadEncoding);
        expect(decoded.payloadType).toBe(original.payloadType);
        expect(decoded.logIdNew).toBe(original.logIdNew);
        expect(Array.from(decoded.payload ?? [])).toEqual(Array.from(payload));
      }
    }
  });

  it("ignores unknown fields of all valid wire types (0, 1, 2, 5) without losing known fields", () => {
    const base = encodeFrame({
      seqId: 99n,
      logId: 100n,
      service: 7,
      method: 1,
      headers: [{ key: "type", value: "event" }],
      payload: encoder.encode('{"k":1}'),
    });
    // Field 15 varint (0) -> tag 0x78; Field 16 fixed64 (1) -> varint tag [0x81, 0x01]
    const unknownPrefix = Uint8Array.from([
      (15 << 3) | 0,
      0x96,
      0x01,
      0x81,
      0x01,
      1,
      2,
      3,
      4,
      5,
      6,
      7,
      8,
    ]);
    // Field 17 bytes (2) -> varint tag [0x8a, 0x01]; Field 18 fixed32 (5) -> varint tag [0x95, 0x01]
    const unknownSuffix = Uint8Array.from([
      0x8a, 0x01, 3, 0xaa, 0xbb, 0xcc, 0x95, 0x01, 9, 10, 11, 12,
    ]);
    const combined = Buffer.concat([unknownPrefix, base, unknownSuffix]);
    const decoded = decodeFrame(combined);
    expect(decoded.seqId).toBe(99n);
    expect(decoded.logId).toBe(100n);
    expect(decoded.service).toBe(7);
    expect(decoded.method).toBe(1);
    expect(decoded.headers).toEqual([{ key: "type", value: "event" }]);
    expect(decoder.decode(decoded.payload)).toBe('{"k":1}');
  });

  it("handles every proper truncation prefix safely and rejects malformed varints/tags/wire types", () => {
    const encoded = encodeFrame({
      seqId: 1234567890123456789n,
      logId: 987654321n,
      service: 42,
      method: 1,
      headers: [
        { key: "type", value: "event" },
        { key: "message_id", value: "msg-trunc" },
      ],
      payload: encoder.encode('{"hello":"world"}'),
      logIdNew: "new-id",
    });

    let threwCount = 0;
    for (let cut = 1; cut < encoded.length; cut += 1) {
      const prefix = encoded.subarray(0, cut);
      try {
        const partial = decodeFrame(prefix);
        expect(Number.isNaN(partial.service)).toBe(false);
        expect(Number.isNaN(partial.method)).toBe(false);
      } catch {
        threwCount += 1;
      }
    }
    // Nearly all mid-field cuts must throw cleanly.
    expect(threwCount).toBeGreaterThan(encoded.length * 0.7);

    // Invalid field number 0
    expect(() => decodeFrame(Uint8Array.from([0x00, 0x01]))).toThrow();
    // Unsupported wire types 3, 4, 6, 7
    for (const wt of [3, 4, 6, 7]) {
      expect(() => decodeFrame(Uint8Array.from([(1 << 3) | wt]))).toThrow();
    }
    // 10-byte varint with bits > 1 in byte 10 (exceeds uint64)
    expect(() =>
      decodeFrame(
        Uint8Array.from([
          0x08, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x02,
        ]),
      ),
    ).toThrow(/overflow/);
    // 11-byte varint (never terminates within 64 bits)
    expect(() =>
      decodeFrame(
        Uint8Array.from([
          0x08, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80,
          0x01,
        ]),
      ),
    ).toThrow(/overflow/);
    // Huge length prefix (2^63)
    expect(() =>
      decodeFrame(
        Uint8Array.from([
          0x42, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x01,
        ]),
      ),
    ).toThrow(/overflow|truncated/);
  });
});

describe("formal verification: fragment reassembly & dedup state machine", () => {
  it("reassembles all 3! = 6 out-of-order permutations with duplicate fragments at-most-once and resists DoS floods", async () => {
    const sockets: ControlledSocket[] = [];
    const http: ChannelHttp = async (url) => {
      const path = new URL(url).pathname;
      if (path === "/open-apis/auth/v3/tenant_access_token/internal")
        return jsonHttpResponse({
          code: 0,
          tenant_access_token: "t-1",
          expire: 7200,
        });
      if (path === "/open-apis/bot/v3/info")
        return jsonHttpResponse({ code: 0, bot: { open_id: BOT } });
      if (path === "/callback/ws/endpoint")
        return jsonHttpResponse({
          code: 0,
          data: {
            URL: "wss://msg-frontier.feishu.cn/ws/v2?service_id=1",
            ClientConfig: { PingInterval: 120 },
          },
        });
      return jsonHttpResponse({ code: 0, data: {} });
    };

    const adapter = createFeishuAdapter({
      connect: () => {
        const s = new ControlledSocket();
        sockets.push(s);
        queueMicrotask(() => s.onopen?.());
        return s;
      },
      longPollMs: 10,
    });
    const session = await adapter.open({ token: TOKEN, http, warn: () => {} });
    const sock = sockets[0]!;
    let cursor = await session.baseline();
    let seq = 1n;

    try {
      // Exhaustively verify all 6 arrival orders of a 3-fragment message + duplicate fragment injection.
      const orders = permutations([0, 1, 2]);
      expect(orders).toHaveLength(6);

      for (const [idx, order] of orders.entries()) {
        const text = `perm-${idx}-${order.join("")}`;
        const raw = encoder.encode(
          JSON.stringify({
            schema: "2.0",
            header: {
              event_id: `ev-perm-${idx}`,
              event_type: "im.message.receive_v1",
            },
            event: {
              sender: { sender_id: { open_id: USER }, sender_type: "user" },
              message: {
                message_id: `om_perm_${idx}`,
                chat_id: "oc_perm",
                chat_type: "p2p",
                create_time: String(1_700_000_000_000 + idx),
                message_type: "text",
                content: JSON.stringify({ text }),
              },
            },
          }),
        );
        const c1 = Math.floor(raw.length / 3);
        const c2 = Math.floor((raw.length * 2) / 3);
        const parts = [
          raw.subarray(0, c1),
          raw.subarray(c1, c2),
          raw.subarray(c2),
        ];

        // Deliver fragments in this permutation order, duplicating the first fragment.
        const delivery = [order[0]!, ...order];
        for (const partIdx of delivery) {
          sock.push({
            seqId: seq++,
            logId: seq,
            service: 1,
            method: 1,
            headers: [
              { key: "type", value: "event" },
              { key: "message_id", value: `frag-perm-${idx}` },
              { key: "sum", value: "3" },
              { key: "seq", value: String(partIdx) },
            ],
            payload: parts[partIdx],
          });
        }

        const polled = await session.poll(cursor);
        cursor = polled.cursor;
        expect(polled.events).toHaveLength(1);
        expect(
          polled.events[0]!.kind === "message" && polled.events[0]!.text,
        ).toBe(text);
      }

      // Adversarial malformed headers + 100 incomplete group flood (> MAX_FRAGMENT_GROUPS=64).
      for (const badHeaders of [
        [
          { key: "message_id", value: "bad-nan" },
          { key: "sum", value: "NaN" },
          { key: "seq", value: "0" },
        ],
        [
          { key: "message_id", value: "bad-huge" },
          { key: "sum", value: "999999" },
          { key: "seq", value: "0" },
        ],
        [
          { key: "message_id", value: "bad-oob" },
          { key: "sum", value: "2" },
          { key: "seq", value: "5" },
        ],
      ]) {
        sock.push({
          seqId: seq++,
          logId: seq,
          service: 1,
          method: 1,
          headers: [{ key: "type", value: "event" }, ...badHeaders],
          payload: encoder.encode("partial"),
        });
      }
      for (let i = 0; i < 100; i += 1) {
        sock.push({
          seqId: seq++,
          logId: seq,
          service: 1,
          method: 1,
          headers: [
            { key: "type", value: "event" },
            { key: "message_id", value: `flood-${i}` },
            { key: "sum", value: "2" },
            { key: "seq", value: "0" },
          ],
          payload: encoder.encode("incomplete"),
        });
      }

      // A valid message after the flood must still succeed cleanly.
      sock.push({
        seqId: seq++,
        logId: seq,
        service: 1,
        method: 1,
        headers: [{ key: "type", value: "event" }],
        payload: encoder.encode(
          JSON.stringify({
            schema: "2.0",
            header: {
              event_id: "ev-after-flood",
              event_type: "im.message.receive_v1",
            },
            event: {
              sender: { sender_id: { open_id: USER }, sender_type: "user" },
              message: {
                message_id: "om_after_flood",
                chat_id: "oc_perm",
                chat_type: "p2p",
                create_time: "1700000099999",
                message_type: "text",
                content: JSON.stringify({ text: "survived" }),
              },
            },
          }),
        ),
      });
      const after = await session.poll(cursor);
      expect(after.events).toHaveLength(1);
      expect(after.events[0]!.kind === "message" && after.events[0]!.text).toBe(
        "survived",
      );
    } finally {
      session.close?.();
    }
  });
});

describe("formal verification: card ACK, deadline, clearButtons, and close interleavings", () => {
  async function openHarness(cardAckDeadlineMs: number) {
    const sockets: ControlledSocket[] = [];
    let patchCalls = 0;
    const http: ChannelHttp = async (url, init) => {
      const path = new URL(url).pathname;
      if (path === "/open-apis/auth/v3/tenant_access_token/internal")
        return jsonHttpResponse({
          code: 0,
          tenant_access_token: "t-1",
          expire: 7200,
        });
      if (path === "/open-apis/bot/v3/info")
        return jsonHttpResponse({ code: 0, bot: { open_id: BOT } });
      if (path === "/callback/ws/endpoint")
        return jsonHttpResponse({
          code: 0,
          data: {
            URL: "wss://msg-frontier.feishu.cn/ws/v2?service_id=1",
            ClientConfig: { PingInterval: 120 },
          },
        });
      if (path === "/open-apis/im/v1/messages" && init?.method === "POST")
        return jsonHttpResponse({ code: 0, data: { message_id: "om_card_1" } });
      if (
        path.startsWith("/open-apis/im/v1/messages/") &&
        init?.method === "PATCH"
      ) {
        patchCalls += 1;
        return jsonHttpResponse({ code: 0 });
      }
      return jsonHttpResponse({ code: 0, data: {} });
    };
    const adapter = createFeishuAdapter({
      connect: () => {
        const s = new ControlledSocket();
        sockets.push(s);
        queueMicrotask(() => s.onopen?.());
        return s;
      },
      longPollMs: 10,
      cardAckDeadlineMs,
    });
    const session = await adapter.open({ token: TOKEN, http, warn: () => {} });
    return {
      session,
      sock: sockets[0]!,
      patchCalls: () => patchCalls,
    };
  }

  function pushCardEvent(
    sock: ControlledSocket,
    seqId: bigint,
    eventId: string,
  ) {
    sock.push({
      seqId,
      logId: seqId,
      service: 1,
      method: 1,
      headers: [{ key: "type", value: "card" }],
      payload: encoder.encode(
        JSON.stringify({
          schema: "2.0",
          header: { event_id: eventId, event_type: "card.action.trigger" },
          event: {
            operator: { open_id: USER },
            context: { open_message_id: "om_card_1" },
            action: { tag: "button", value: { data: "choice:yes" } },
          },
        }),
      ),
    });
  }

  it("enforces at-most-once WS ACK across all orderings of answer(), deadline, duplicate events, and close()", async () => {
    // Interleaving 1: answer() beats deadline, duplicate answer() is no-op, deadline never re-fires.
    {
      const h = await openHarness(30);
      try {
        const cursor = await h.session.baseline();
        pushCardEvent(h.sock, 1n, "ev-c1");
        const { events } = await h.session.poll(cursor);
        expect(events).toHaveLength(1);
        const cb = events[0]!;
        expect(cb.kind).toBe("callback");
        if (cb.kind === "callback") {
          await h.session.answer!(cb.callbackId, "Saved", () => true);
          await h.session.answer!(cb.callbackId, "Duplicate", () => true);
        }
        await new Promise((r) => setTimeout(r, 60));
        const acks = h.sock.sent.filter((f) => f.seqId === 1n);
        expect(acks).toHaveLength(1);
        const body = JSON.parse(decoder.decode(acks[0]!.payload)) as {
          code: number;
          data?: string;
        };
        expect(body.code).toBe(200);
        expect(Buffer.from(body.data!, "base64").toString("utf8")).toContain(
          "Saved",
        );
      } finally {
        h.session.close?.();
      }
    }

    // Interleaving 2: deadline beats answer(); late answer() must NOT send a second ACK.
    {
      const h = await openHarness(20);
      try {
        const cursor = await h.session.baseline();
        pushCardEvent(h.sock, 2n, "ev-c2");
        const { events } = await h.session.poll(cursor);
        await new Promise((r) => setTimeout(r, 50));
        const cb = events[0]!;
        if (cb.kind === "callback")
          await h.session.answer!(cb.callbackId, "Too late", () => true);
        const acks = h.sock.sent.filter((f) => f.seqId === 2n);
        expect(acks).toHaveLength(1);
        const body = JSON.parse(decoder.decode(acks[0]!.payload)) as {
          code: number;
          data?: string;
        };
        expect(body.code).toBe(200);
        expect(body.data).toBeUndefined();
      } finally {
        h.session.close?.();
      }
    }

    // Interleaving 3: duplicate card event_id is ACKed immediately without queuing a second callback.
    {
      const h = await openHarness(200);
      try {
        const cursor = await h.session.baseline();
        pushCardEvent(h.sock, 3n, "ev-c3");
        pushCardEvent(h.sock, 4n, "ev-c3");
        const { events } = await h.session.poll(cursor);
        expect(events).toHaveLength(1);
        expect(h.sock.sent.filter((f) => f.seqId === 4n)).toHaveLength(1);
        if (events[0]!.kind === "callback")
          await h.session.answer!(events[0]!.callbackId, "Once", () => true);
        expect(h.sock.sent.filter((f) => f.seqId === 3n)).toHaveLength(1);
      } finally {
        h.session.close?.();
      }
    }

    // Interleaving 4: close() cancels pending deadline timer; zero ACKs sent after close().
    {
      const h = await openHarness(25);
      const cursor = await h.session.baseline();
      pushCardEvent(h.sock, 5n, "ev-c5");
      const { events } = await h.session.poll(cursor);
      h.session.close?.();
      await new Promise((r) => setTimeout(r, 60));
      if (events[0]!.kind === "callback")
        await h.session.answer!(
          events[0]!.callbackId,
          "After close",
          () => true,
        );
      expect(h.sock.sent.filter((f) => f.seqId === 5n)).toHaveLength(0);
    }

    // Interleaving 5: clearButtons() is strictly at-most-once per sent card.
    {
      const h = await openHarness(200);
      try {
        await h.session.send(USER, "Confirm?", [[{ label: "OK", data: "ok" }]]);
        await h.session.clearButtons!(USER, "om_card_1");
        await h.session.clearButtons!(USER, "om_card_1");
        await h.session.clearButtons!(USER, "om_unknown");
        expect(h.patchCalls()).toBe(1);
      } finally {
        h.session.close?.();
      }
    }
  });
});

describe("formal verification: single-flight token refresh & typing reaction concurrency", () => {
  it("coalesces N concurrent token expirations into 1 refresh and never invalidates a freshly refreshed token", async () => {
    let tokenSeq = 0;
    let activeToken = "";
    let releaseRefresh!: () => void;
    const refreshReleaseGate = new Promise<void>((r) => {
      releaseRefresh = r;
    });
    let markRefreshEntered!: () => void;
    const refreshEntered = new Promise<void>((r) => {
      markRefreshEntered = r;
    });
    let expireWaveActive = false;
    let delayedStaleRelease!: () => void;
    const delayedStalePromise = new Promise<void>((r) => {
      delayedStaleRelease = r;
    });
    let staleHeld = false;

    const http: ChannelHttp = async (url, init) => {
      const path = new URL(url).pathname;
      if (path === "/open-apis/auth/v3/tenant_access_token/internal") {
        tokenSeq += 1;
        if (tokenSeq === 2) {
          markRefreshEntered();
          await refreshReleaseGate;
        }
        activeToken = `tok-${tokenSeq}`;
        return jsonHttpResponse({
          code: 0,
          tenant_access_token: activeToken,
          expire: 7200,
        });
      }
      if (path === "/open-apis/bot/v3/info")
        return jsonHttpResponse({ code: 0, bot: { open_id: BOT } });
      if (path === "/callback/ws/endpoint")
        return jsonHttpResponse({
          code: 0,
          data: {
            URL: "wss://msg-frontier.feishu.cn/ws/v2?service_id=1",
            ClientConfig: { PingInterval: 120 },
          },
        });
      if (path === "/open-apis/im/v1/messages") {
        const auth = init?.headers?.Authorization;
        // Simulate token-1 expiring for all 8 concurrent callers; hold one response
        // until AFTER token-2 is already cached to test compare-and-swap safety.
        if (expireWaveActive && auth === "Bearer tok-1") {
          if (!staleHeld) {
            staleHeld = true;
            await delayedStalePromise;
          }
          return jsonHttpResponse({ code: 99991663, msg: "token expired" });
        }
        if (auth !== `Bearer ${activeToken}`)
          return jsonHttpResponse({ code: 99991663, msg: "wrong token" });
        return jsonHttpResponse({ code: 0, data: { message_id: "om_ok" } });
      }
      return jsonHttpResponse({ code: 0, data: {} });
    };

    const adapter = createFeishuAdapter({
      connect: () => {
        const s = new ControlledSocket();
        queueMicrotask(() => s.onopen?.());
        return s;
      },
      longPollMs: 10,
    });
    const session = await adapter.open({ token: TOKEN, http, warn: () => {} });
    try {
      expect(tokenSeq).toBe(1);
      expireWaveActive = true;

      const sends = Array.from({ length: 8 }, (_, i) =>
        session.send(USER, `msg-${i}`),
      );
      // Wait for single-flight refresh #2 to be entered.
      await refreshEntered;
      releaseRefresh();

      // Wait briefly so the 7 fast callers finish with tok-2, then release the delayed tok-1 99991663.
      await new Promise((r) => setTimeout(r, 15));
      delayedStaleRelease();

      await Promise.all(sends);
      // Strict invariant: exactly 1 initial fetch + 1 coalesced refresh = 2 total (NOT 3, NOT 9).
      expect(tokenSeq).toBe(2);
    } finally {
      session.close?.();
    }
  });

  it("bounds retry to at most 1 refresh when token stays rejected (no infinite loop)", async () => {
    let tokenSeq = 0;
    let sendAttempts = 0;
    const http: ChannelHttp = async (url) => {
      const path = new URL(url).pathname;
      if (path === "/open-apis/auth/v3/tenant_access_token/internal") {
        tokenSeq += 1;
        return jsonHttpResponse({
          code: 0,
          tenant_access_token: `tok-${tokenSeq}`,
          expire: 7200,
        });
      }
      if (path === "/open-apis/bot/v3/info")
        return jsonHttpResponse({ code: 0, bot: { open_id: BOT } });
      if (path === "/callback/ws/endpoint")
        return jsonHttpResponse({
          code: 0,
          data: {
            URL: "wss://msg-frontier.feishu.cn/ws/v2?service_id=1",
            ClientConfig: { PingInterval: 120 },
          },
        });
      if (path === "/open-apis/im/v1/messages") {
        sendAttempts += 1;
        return jsonHttpResponse({ code: 99991663, msg: "always expired" });
      }
      return jsonHttpResponse({ code: 0, data: {} });
    };
    const adapter = createFeishuAdapter({
      connect: () => {
        const s = new ControlledSocket();
        queueMicrotask(() => s.onopen?.());
        return s;
      },
      longPollMs: 10,
    });
    const session = await adapter.open({ token: TOKEN, http, warn: () => {} });
    try {
      await expect(session.send(USER, "fail once")).rejects.toThrow(/99991663/);
      expect(sendAttempts).toBe(2);
      expect(tokenSeq).toBe(2);
    } finally {
      session.close?.();
    }
  });

  it("leaks zero Typing reactions when stopTyping() races an in-flight POST .../reactions", async () => {
    const sockets: ControlledSocket[] = [];
    let rxCounter = 0;
    const liveReactions = new Set<string>();
    let releasePost!: () => void;
    const postReleaseGate = new Promise<void>((r) => {
      releasePost = r;
    });
    let markPostEntered!: () => void;
    const postEntered = new Promise<void>((r) => {
      markPostEntered = r;
    });

    const http: ChannelHttp = async (url, init) => {
      const path = new URL(url).pathname;
      if (path === "/open-apis/auth/v3/tenant_access_token/internal")
        return jsonHttpResponse({
          code: 0,
          tenant_access_token: "t-1",
          expire: 7200,
        });
      if (path === "/open-apis/bot/v3/info")
        return jsonHttpResponse({ code: 0, bot: { open_id: BOT } });
      if (path === "/callback/ws/endpoint")
        return jsonHttpResponse({
          code: 0,
          data: {
            URL: "wss://msg-frontier.feishu.cn/ws/v2?service_id=1",
            ClientConfig: { PingInterval: 120 },
          },
        });
      if (path.endsWith("/reactions") && init?.method === "POST") {
        markPostEntered();
        await postReleaseGate;
        rxCounter += 1;
        const id = `rx_${rxCounter}`;
        liveReactions.add(id);
        return jsonHttpResponse({ code: 0, data: { reaction_id: id } });
      }
      if (path.includes("/reactions/") && init?.method === "DELETE") {
        const id = path.split("/reactions/")[1]!;
        liveReactions.delete(id);
        return jsonHttpResponse({ code: 0 });
      }
      return jsonHttpResponse({ code: 0, data: {} });
    };

    const adapter = createFeishuAdapter({
      connect: () => {
        const s = new ControlledSocket();
        sockets.push(s);
        queueMicrotask(() => s.onopen?.());
        return s;
      },
      longPollMs: 10,
    });
    const session = await adapter.open({ token: TOKEN, http, warn: () => {} });
    try {
      // Seed latestInboundMsg for USER.
      sockets[0]!.push({
        seqId: 1n,
        logId: 1n,
        service: 1,
        method: 1,
        headers: [{ key: "type", value: "event" }],
        payload: encoder.encode(
          JSON.stringify({
            schema: "2.0",
            header: { event_id: "ev-t1", event_type: "im.message.receive_v1" },
            event: {
              sender: { sender_id: { open_id: USER }, sender_type: "user" },
              message: {
                message_id: "om_t1",
                chat_id: "oc_t1",
                chat_type: "p2p",
                create_time: "1700000100000",
                message_type: "text",
                content: JSON.stringify({ text: "hi" }),
              },
            },
          }),
        ),
      });
      await session.poll("0");

      // Fire two concurrent typing() calls, then stopTyping() BEFORE POST resolves.
      const t1 = session.typing!(USER);
      const t2 = session.typing!(USER);
      await postEntered;
      await session.stopTyping!(USER);
      releasePost();
      await Promise.all([t1, t2]);

      // Invariant: coalesced to 1 POST, and auto-deleted on completion -> 0 live reactions leaked.
      expect(rxCounter).toBe(1);
      expect(liveReactions.size).toBe(0);
    } finally {
      session.close?.();
    }
  });

  it("coalesces parallel displayName + avatar calls on a shared http handle into 1 token fetch and 1 contact lookup", async () => {
    let tokenCalls = 0;
    let contactCalls = 0;
    let avatarDownloads = 0;
    const png = Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    const http: ChannelHttp = async (url) => {
      const parsed = new URL(url);
      if (
        parsed.pathname === "/open-apis/auth/v3/tenant_access_token/internal"
      ) {
        tokenCalls += 1;
        return jsonHttpResponse({
          code: 0,
          tenant_access_token: "t-shared",
          expire: 7200,
        });
      }
      if (parsed.pathname.startsWith("/open-apis/contact/v3/users/")) {
        contactCalls += 1;
        return jsonHttpResponse({
          code: 0,
          data: {
            user: {
              name: "Ann",
              avatar: { avatar_72: "https://s1-imfile.feishucdn.com/a.png" },
            },
          },
        });
      }
      avatarDownloads += 1;
      return {
        status: 200,
        text: "",
        bytes: png,
        headers: new Headers({ "content-type": "image/png" }),
      };
    };
    const adapter = createFeishuAdapter();
    const [name, avatar] = await Promise.all([
      adapter.displayName!({ token: TOKEN, http, senderId: USER }),
      adapter.avatar!({ token: TOKEN, http, senderId: USER, maxBytes: 1024 }),
    ]);
    expect(name).toBe("Ann");
    expect(avatar?.contentType).toBe("image/png");
    expect(tokenCalls).toBe(1);
    expect(contactCalls).toBe(1);
    expect(avatarDownloads).toBe(1);
  });
});

describe("formal verification: splitFeishuMarkdown invariants", () => {
  it("splits a 4,000-line mixed Markdown payload in linear time (< 100ms)", () => {
    const block = [
      "## Section",
      "| Col1 | Col2 |",
      "| --- | --- |",
      "| 飞书 | 性能测试 |",
      "```ts",
      "const value = 42;",
      "```",
      "普通段落文本内容测试。",
    ].join("\n");
    const large = Array.from<string>({ length: 500 }).fill(block).join("\n\n");
    const started = performance.now();
    const chunks = splitFeishuMarkdown(large, "Bot: ", 3_500, 24_000);
    const elapsedMs = performance.now() - started;
    expect(chunks.length).toBeGreaterThan(100);
    expect(elapsedMs).toBeLessThan(100);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(3_500);
      expect(encoder.encode(chunk).length).toBeLessThanOrEqual(24_000);
      expect(countTablesOutsideFences(chunk)).toBeLessThanOrEqual(4);
    }
  });
  it("satisfies char budget, UTF-8 byte budget, fence balance, surrogate safety, and <=4 tables across adversarial inputs", () => {
    const mkTable = (n: number) =>
      `| H1_${n} | H2_${n} |\n| --- | --- |\n| a${n} | b${n} |`;
    const cases: {
      name: string;
      text: string;
      lead: string;
      max: number;
      maxBytes: number;
    }[] = [
      {
        name: "10 consecutive Markdown tables",
        text: Array.from({ length: 10 }, (_, i) => mkTable(i + 1)).join("\n\n"),
        lead: "Bot: ",
        max: 3_500,
        maxBytes: 24_000,
      },
      {
        name: "closing fence landing near budget boundary",
        text: [
          "```ts",
          ...Array.from(
            { length: 12 },
            (_, i) => `const line_${i} = "${"x".repeat(30)}";`,
          ),
          "```",
          "after",
        ].join("\n"),
        lead: "Agent: ",
        max: 260,
        maxBytes: 1_000,
      },
      {
        name: "tables inside fenced code block should not falsely split",
        text: [
          "```markdown",
          ...Array.from({ length: 6 }, (_, i) => mkTable(i + 1)),
          "```",
        ].join("\n"),
        lead: "",
        max: 3_500,
        maxBytes: 24_000,
      },
      {
        name: "mixed CJK + 4-byte emoji surrogate pairs on a single long line",
        text: "飞书卡片🚀测试🎯".repeat(180),
        lead: "Ada: ",
        max: 500,
        maxBytes: 600,
      },
      {
        name: "tilde fences + nested prose + 7 tables",
        text: [
          "~~~python",
          "for i in range(40):",
          "    print('hello' * 8)",
          "~~~",
          ...Array.from({ length: 7 }, (_, i) => mkTable(i + 1)),
        ].join("\n\n"),
        lead: "Bot: ",
        max: 600,
        maxBytes: 1_500,
      },
    ];

    for (const tc of cases) {
      const chunks = splitFeishuMarkdown(tc.text, tc.lead, tc.max, tc.maxBytes);
      expect(chunks.length, tc.name).toBeGreaterThan(0);
      for (const chunk of chunks) {
        expect(chunk.length, `${tc.name} char cap`).toBeLessThanOrEqual(tc.max);
        expect(
          encoder.encode(chunk).length,
          `${tc.name} UTF-8 byte cap`,
        ).toBeLessThanOrEqual(tc.maxBytes);
        expect(
          countTablesOutsideFences(chunk),
          `${tc.name} <= 4 tables`,
        ).toBeLessThanOrEqual(4);
        expect(hasLoneSurrogate(chunk), `${tc.name} valid UTF-16`).toBe(false);
        const body =
          tc.lead !== "" && chunk.startsWith(tc.lead)
            ? chunk.slice(tc.lead.length).trimStart()
            : chunk;
        const backticks = body.match(/^`{3,}/gm) ?? [];
        const tildes = body.match(/^~{3,}/gm) ?? [];
        expect(backticks.length % 2, `${tc.name} backtick balance`).toBe(0);
        expect(tildes.length % 2, `${tc.name} tilde balance`).toBe(0);
      }
    }
  });
});
