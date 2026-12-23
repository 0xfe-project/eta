/**
 * A layer that a key opens at once only starts its reading time. One that shows up later is a
 * swap under the user: while they are typing it takes neither the words nor the Enters that
 * follow them, until they stop for a second.
 */
import type { UpgradeBusy } from "@eta/client-contracts";
import type { RenderedApp } from "../ui-support/app";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NEW_CONVERSATION_OPS } from "../../src/ext/manage/new/open";
import providers from "../../src/ext/providers";
import { target } from "../ext-support/layer-ctx";
import { renderApp, TEST_URL } from "../ui-support/app";
import { fakeWire } from "../ui-support/fake-wire";
import { flush, KEYS, plain } from "../ui-support/render";

const QUESTION = "Moving to the service stops";
const LETTER_MS = 150;
const READING_MS = 700;
const PAUSE_MS = 1_100;

const open: RenderedApp[] = [];
afterEach(() => {
  for (const r of open.splice(0)) r.unmount();
  vi.restoreAllMocks();
});

async function app(...args: Parameters<typeof renderApp>) {
  const r = await renderApp(...args);
  open.push(r);
  let now = performance.now();
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const later = (ms: number) => {
    now += ms;
  };
  const after = async (ms: number, key: string) => {
    later(ms);
    await r.press(key);
  };
  const type = async (text: string) => {
    for (const char of text) await after(LETTER_MS, char);
  };
  return { r, after, type, later };
}

async function installingService() {
  const h = await app({
    phase: { name: "connected", url: TEST_URL, temporary: true },
    columns: 160,
  });
  let answer: (busy: UpgradeBusy[]) => void = () => {};
  h.r.controller.handoverBusy = () =>
    new Promise<UpgradeBusy[]>((resolve) => {
      answer = resolve;
    });
  await h.type("/install-service");
  await h.after(LETTER_MS, KEYS.enter);
  const respond = async () => {
    answer([{ kind: "task", name: "Build", number: 4 }]);
    await flush();
  };
  const handedOver = () => h.r.controller.calls.includes("handover");
  return { ...h, respond, handedOver };
}

describe("/install-service covering the screen while a message is typed", () => {
  it.each([[[200]], [[400]], [[800]], [[200, 200, 400]]])(
    "takes no Enter pressed again after the sentence (%j ms apart)",
    async (gaps) => {
      const h = await installingService();
      await h.type("now fix");
      await h.respond();
      expect(plain(h.r)).toContain(QUESTION);
      await h.type(" it");
      await h.after(LETTER_MS, KEYS.enter);
      for (const gap of gaps) await h.after(gap, KEYS.enter);
      expect(h.handedOver()).toBe(false);
      await h.after(PAUSE_MS, KEYS.enter);
      expect(h.handedOver()).toBe(true);
    },
  );

  it("takes no Enter when it arrives just after the sentence was sent", async () => {
    const h = await installingService();
    await h.type("now fix it");
    await h.after(LETTER_MS, KEYS.enter);
    h.later(100);
    await h.respond();
    await h.after(READING_MS, KEYS.enter);
    expect(h.handedOver()).toBe(false);
    await h.after(PAUSE_MS, KEYS.enter);
    expect(h.handedOver()).toBe(true);
  });

  it("is answered after its reading time when nothing was being typed", async () => {
    const h = await installingService();
    h.later(PAUSE_MS);
    await h.respond();
    await h.after(READING_MS, KEYS.enter);
    expect(h.handedOver()).toBe(true);
  });
});

describe("a layer the user's own key opens at once", () => {
  it("loses nothing typed into it right away", async () => {
    const h = await app({
      patch: {
        wire: fakeWire({
          ops: [...NEW_CONVERSATION_OPS],
          targets: {
            agents: target({ list: [{ id: "a1", name: "Ada" }] }),
          },
        }),
      },
    });
    await h.type("/new");
    await h.after(LETTER_MS, KEYS.enter);
    await h.type("work");
    expect(plain(h.r)).toContain("› work");
  });
});

const HOST_MS = 300;
const QUICK_MS = 50;

async function addingAKey() {
  const wire = fakeWire({
    ops: [...providers.commands![0]!.requiredOps],
    mounted: [
      { name: "providers", source: "bundled" },
      { name: "llm", source: "bundled" },
    ] as never,
    targets: {
      providers: target({ config: { providers: [], revision: "r" } }),
      llm: target({
        accounts: {
          ready: true,
          connectors: [{ id: "gemini", name: "Gemini", flow: "api_key" }],
          connections: [],
        },
        models: [],
      }),
    },
  });
  const submitted: string[] = [];
  let answer = () => {};
  wire.call = ((_target: string, action: string, args?: unknown) => {
    if (action === "loginStart")
      return Promise.resolve({ login: { id: "l1", status: "pending" } });
    submitted.push((args as { apiKey: string }).apiKey);
    return new Promise<unknown>((resolve) => {
      answer = () => resolve({ login: { id: "l1", status: "succeeded" } });
    });
  }) as typeof wire.call;
  const h = await app({ patch: { wire }, columns: 120 });
  await h.type("/providers");
  await h.after(LETTER_MS, KEYS.enter);
  await h.after(READING_MS, KEYS.enter);
  await h.type("first-key");
  await h.after(LETTER_MS, KEYS.enter);
  const respond = async () => {
    h.later(HOST_MS);
    answer();
    await flush();
  };
  return { ...h, respond, submitted };
}

describe("a step the user's own Enter in a layer asked the host for", () => {
  it("loses nothing typed right after it shows", async () => {
    const h = await addingAKey();
    await h.respond();
    await h.after(QUICK_MS, KEYS.enter);
    await h.type("second-key");
    await h.after(LETTER_MS, KEYS.enter);
    expect(h.submitted).toEqual(["first-key", "second-key"]);
  });

  it("is a swap under the user when they typed on while waiting", async () => {
    const h = await addingAKey();
    await h.type("zz");
    await h.respond();
    await h.after(QUICK_MS, KEYS.enter);
    await h.type("second-key");
    await h.after(LETTER_MS, KEYS.enter);
    expect(h.submitted).toEqual(["first-key"]);
    await h.after(PAUSE_MS, KEYS.enter);
    await h.type("third-key");
    await h.after(LETTER_MS, KEYS.enter);
    expect(h.submitted).toEqual(["first-key", "third-key"]);
  });
});
