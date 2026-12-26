import type { AppOptions, RenderedApp } from "./ui-support/app";
import type { Probe } from "./ui-support/probe";
import { afterEach, describe, expect, it } from "vitest";
import { LayerView } from "../src/ui/components/layer-view";
import { Lines } from "../src/ui/components/lines";
import { renderApp, TEST_URL } from "./ui-support/app";
import { loaded, testConfig } from "./ui-support/config";
import { fakeWire } from "./ui-support/fake-wire";
import { probeFeature } from "./ui-support/probe";
import { flush, KEYS, plain, realDelay } from "./ui-support/render";

const READ_MS = 650;

const open: { unmount: () => void }[] = [];
afterEach(() => {
  for (const r of open.splice(0)) r.unmount();
});

async function settle(): Promise<void> {
  await flush();
  await realDelay(40);
  await flush();
}

async function start(options: AppOptions = {}) {
  const probe = probeFeature();
  const r = await renderApp({ extensions: [probe.extension], ...options });
  open.push(r);
  return { r, probe };
}

async function run(r: RenderedApp, line: string) {
  await r.press(KEYS.paste(line));
  await r.press(KEYS.enter);
  await settle();
}

const CTRL_R = "\u0012";
const wheel = (button: 64 | 65, x: number, y: number) =>
  `\u001B[<${button};${x};${y}M`;

const givenUp = {
  name: "unreachable",
  url: TEST_URL,
  reason: "timeout",
  output: undefined,
} as const;

const connected = {
  name: "connected",
  url: TEST_URL,
  temporary: false,
} as const;

function layerOf(probe: Probe, at = 0) {
  return probe.layers[at]!;
}

describe("a view in a layer", () => {
  it("receives each key once, as the terminal sent it", async () => {
    const { r, probe } = await start();
    await run(r, "/view a");
    const lines = Array.from({ length: 10_000 }, (_, i) => `line ${i}`);
    for (const data of [
      "a",
      "中",
      KEYS.escape,
      KEYS.alt("x"),
      KEYS.up,
      KEYS.tab,
      KEYS.paste(lines.join("\n")),
      "z",
    ])
      await r.press(data);
    expect(layerOf(probe).inputs).toEqual([
      "a",
      "中",
      KEYS.escape,
      KEYS.alt("x"),
      KEYS.up,
      KEYS.tab,
      KEYS.paste(lines.join("\n")),
      "z",
    ]);
  });

  it("receives a paste split across reads as one paste", async () => {
    const { r, probe } = await start();
    await run(r, "/view a");
    await r.press("\u001B[200~first half ");
    await r.press("second half\u001B[201~");
    expect(layerOf(probe).inputs).toEqual([
      KEYS.paste("first half second half"),
    ]);
  });

  it("gets two Escapes read at once as two, also across two layers", async () => {
    const { r, probe } = await start();
    await run(r, "/view a");
    await r.press(KEYS.escape + KEYS.escape);
    await settle();
    expect(layerOf(probe).inputs).toEqual([KEYS.escape, KEYS.escape]);
    probe.handles[0]!.close();
    await settle();
    await realDelay(READ_MS);
    await run(r, "/view esc1");
    probe.stack("esc2");
    await settle();
    await realDelay(READ_MS);
    await r.press(KEYS.escape + KEYS.escape);
    await settle();
    expect(probe.layers.slice(1).map((v) => v.disposals)).toEqual([1, 1]);
    expect(plain(r)).not.toContain("probe esc");
  });

  it("leaves the quit key to eta", async () => {
    const { r, probe } = await start();
    await run(r, "/view a");
    await r.press(KEYS.ctrlC);
    await settle();
    expect(layerOf(probe).inputs).toEqual([]);
    expect(plain(r)).toContain("Ctrl+C again to quit");
    await r.press(KEYS.ctrlC);
    expect(r.quits()).toBe(1);
  });

  it("is as large as the main area, also after the window changes", async () => {
    const { r } = await start({ columns: 70, rows: 20 });
    await run(r, "/view a");
    expect(plain(r).split("\n")).toHaveLength(20);
    expect(plain(r)).toContain("probe a 70x20");
    r.resize(50, 12);
    await settle();
    expect(plain(r)).toContain("probe a 50x12");
  });

  it("writes nothing when its screen stays the same", async () => {
    const { r, probe } = await start();
    await run(r, "/view a");
    await settle();
    const written = r.terminal.written.length;
    const renders = layerOf(probe).renders;
    probe.tui().requestRender();
    await settle();
    expect(layerOf(probe).renders).toBeGreaterThan(renders);
    expect(r.terminal.written.slice(written)).not.toContain("probe");
  });

  it("is disposed once when closed, the ones under it staying", async () => {
    const { r, probe } = await start();
    await run(r, "/view a");
    probe.stack("b");
    await settle();
    expect(plain(r)).toContain("probe b");
    expect(plain(r)).not.toContain("probe a");
    await realDelay(READ_MS);
    await r.press("q");
    await settle();
    expect(probe.layers.map((v) => v.disposals)).toEqual([0, 1]);
    expect(plain(r)).toContain("probe a");
    await r.press("x");
    expect(layerOf(probe).inputs).toEqual(["x"]);
    await r.press("q");
    probe.handles[0]!.close();
    await settle();
    expect(probe.layers.map((v) => v.disposals)).toEqual([1, 1]);
  });

  it("is disposed once when the shell goes, every layer of it", async () => {
    const { r, probe } = await start();
    await run(r, "/view a");
    probe.stack("b");
    r.controller.patch({ phase: givenUp, wire: undefined });
    await settle();
    expect(probe.layers.map((v) => v.disposals)).toEqual([1, 1]);
    probe.handles[0]!.close();
    r.unmount();
    expect(probe.layers.map((v) => v.disposals)).toEqual([1, 1]);
  });

  it("is disposed when the interface is taken down", async () => {
    const { r, probe } = await start();
    await run(r, "/view a");
    r.unmount();
    await settle();
    expect(layerOf(probe).disposals).toBe(1);
  });

  it("stays on screen and takes keys while a lost connection is retried", async () => {
    const { r, probe } = await start();
    await run(r, "/view a");
    r.controller.setPhase({
      name: "reconnecting",
      url: TEST_URL,
      temporary: false,
      since: Date.now(),
      hadConnection: true,
      stillRetryingEveryMs: undefined,
    });
    await settle();
    expect(plain(r)).toContain("probe a");
    await r.press("x");
    r.controller.setPhase(connected);
    await settle();
    expect(plain(r)).toContain("probe a");
    expect(layerOf(probe).inputs).toEqual(["x"]);
  });

  it("changes under the user when the settings are reloaded while it is open", async () => {
    const { r, probe } = await start({
      loadConfig: async () => loaded({ ...testConfig(), locale: "zh" }),
    });
    await run(r, "/view a");
    await probe.ctx().reloadConfig();
    await settle();
    expect(plain(r)).toContain("你好 got=0");
  });

  it("scrolls three lines for each wheel step", async () => {
    const { r, probe } = await start({ rows: 12 });
    await run(r, "/view a");
    probe.ctx().openLayer(
      () =>
        new LayerView(probe.ctx(), {
          title: () => "long",
          footer: () => "footer",
          body: () => [
            new Lines(() =>
              Array.from({ length: 40 }, (_, i) => `row${i}.`).join("\n"),
            ),
          ],
        }),
    );
    await settle();
    expect(plain(r)).toContain("row0.");
    await r.press(wheel(65, 3, 3));
    await settle();
    expect(plain(r)).not.toContain("row2.");
    expect(plain(r)).toContain("row3.");
    await r.press(wheel(64, 3, 3));
    await settle();
    expect(plain(r)).toContain("row0.");
  });
});

describe("a view in a tab", () => {
  it("is created when first shown, kept while away, and disposed with its tab", async () => {
    const { r, probe } = await start();
    await run(r, "/probe-tab one");
    expect(plain(r)).toContain("probe tab-one");
    await r.press("h");
    await r.press(KEYS.altLeft);
    await settle();
    probe.ctx().openTab({ kind: "probe", id: "two" });
    await settle();
    expect(plain(r)).toContain("probe tab-two");
    await r.press(KEYS.altLeft);
    await settle();
    expect(plain(r)).toContain("probe tab-one");
    expect(probe.tabs.map((v) => v.name)).toEqual(["tab-one", "tab-two"]);
    expect(probe.tabs[0]!.visibility).toEqual([false, true]);
    expect(probe.tabs[1]!.visibility).toEqual([false]);
    expect(probe.tabs[0]!.inputs).toEqual(["h"]);
    await r.press(KEYS.ctrlW);
    await settle();
    expect(probe.tabs.map((v) => v.disposals)).toEqual([1, 0]);
    r.controller.patch({ phase: givenUp, wire: undefined });
    await settle();
    expect(probe.tabs.map((v) => v.disposals)).toEqual([1, 1]);
  });

  it("names its tab and the pinned entry from their sources", async () => {
    const { r, probe } = await start();
    await run(r, "/probe-tab one");
    expect(plain(r)).toContain("1:one");
    expect(plain(r)).toContain("Pinned");
    probe.titles("one", "Renamed");
    await settle();
    expect(plain(r)).toContain("1:Renamed");
    probe.titles("pinned", "Waiting 2");
    await settle();
    expect(plain(r)).toContain("Waiting 2");
  });

  it("gets no key of the shell's, and no key while a layer covers it", async () => {
    const { r, probe } = await start();
    await run(r, "/probe-tab one");
    await r.press(CTRL_R);
    expect(probe.bound).toEqual(["review"]);
    probe.stack("cover");
    await settle();
    await r.press(KEYS.ctrlW);
    await r.press(CTRL_R);
    await realDelay(READ_MS);
    await r.press("k");
    await settle();
    expect(probe.bound).toEqual(["review"]);
    expect(layerOf(probe).inputs).toEqual([KEYS.ctrlW, CTRL_R, "k"]);
    expect(probe.tabs[0]!.inputs).toEqual([]);
    expect(probe.tabs[0]!.visibility).toEqual([]);
    expect(plain(r)).toContain("1:one");
  });

  it("follows a rebound action at once", async () => {
    const config = testConfig();
    const { r, probe } = await start({
      loadConfig: async () =>
        loaded({
          ...config,
          keybindings: {
            ...config.keybindings,
            "review.open": [{ key: "y", ctrl: true, alt: false, shift: false }],
          },
        }),
    });
    await run(r, "/probe-tab one");
    await probe.ctx().reloadConfig();
    await settle();
    await r.press(CTRL_R);
    expect(probe.bound).toEqual([]);
    await r.press("\u0019");
    expect(probe.bound).toEqual(["review"]);
    expect(probe.tabs[0]!.inputs).toEqual([CTRL_R]);
  });

  it("has its extension active while the shell shows", async () => {
    const { r, probe } = await start();
    expect(probe.activations).toEqual(["on"]);
    r.controller.patch({ phase: givenUp, wire: undefined });
    await settle();
    expect(probe.activations).toEqual(["on", "off"]);
    r.controller.patch({ phase: connected, wire: fakeWire() });
    await settle();
    expect(probe.activations).toEqual(["on", "off", "on"]);
  });
});
