import type { MachineRemovePreview, MachineView } from "@eta/client-contracts";
import type { LayerHarness } from "../ext-support/layer-ctx";
import { describe, expect, it } from "vitest";
import machines from "../../src/ext/machines";
import { layerHarness, refused, target } from "../ext-support/layer-ctx";
import { KEYS, realDelay } from "../ui-support/render";

const read = () => realDelay(700);

const command = machines.commands![0]!;
const END = "\u001B[F";

const machine = (id: string, extra: Partial<MachineView> = {}): MachineView =>
  ({
    id,
    kind: "daemon",
    name: id,
    status: "offline",
    fingerprint: null,
    os: "linux",
    version: null,
    ...extra,
  }) as MachineView;

async function opened(
  list: MachineView[] | undefined,
  options: Parameters<typeof layerHarness>[0] = {},
): Promise<LayerHarness> {
  const h = layerHarness({
    state: {
      targets: list === undefined ? {} : { machines: target({ list }) },
    },
    ...options,
  });
  await h.open(command);
  return h;
}

const ENROLLMENT = {
  code: "CODE-1",
  expiresAt: Date.UTC(2030, 0, 1),
  url: "http://box:1",
  command: "eta-host join CODE-1",
};

const PREVIEW: MachineRemovePreview = {
  machine: { id: "box", name: "box" },
  agents: [],
  projects: [],
  conversations: [],
  activeRuns: 0,
  activeReplies: 0,
};

const marked = (h: LayerHarness) =>
  h
    .text()
    .split("\n")
    .find((line) => line.includes("❯")) ?? "";

describe("/machines view", () => {
  it.each([
    ["en", "No machines", "a add"],
    ["zh", "没有机器", "a 添加"],
  ] as const)("says there are none, in %s", async (locale, empty, footer) => {
    const h = await opened([], { locale });
    expect(h.text()).toContain(empty);
    expect(h.text()).toContain(footer);
    await h.press(KEYS.escape);
    expect(h.closed()).toBe(1);
  });

  it("says it is loading until the list comes, then lists it", async () => {
    const h = await opened(undefined);
    expect(h.text()).toContain("Loading…");
    await h.push({ machines: { list: [machine("box")] } });
    expect(h.text()).toMatch(/❯ box\s+daemon · offline · linux/);
  });

  it("waits visibly for an install code, keeps a failure on screen, and asks again", async () => {
    const h = await opened([]);
    await h.press("a");
    expect(h.text()).toContain("Getting an install code…");
    await h.calls[0]!.fail(refused("tailscale is broken"));
    expect(h.text()).toContain("tailscale is broken");
    expect(h.text()).not.toContain("Getting an install code…");
    await h.press(KEYS.escape);
    await h.press("a");
    expect(h.calls.map((c) => c.op)).toEqual([
      "machines.addresses",
      "machines.addresses",
    ]);
    expect(h.text()).not.toContain("tailscale is broken");
    await h.calls[1]!.answer({ tailnet: null });
    await h.calls[2]!.answer(ENROLLMENT);
    expect(h.text()).toContain("Install code: CODE-1");
  });

  it("does not jump to a code that comes after the user went back", async () => {
    const h = await opened([machine("box")]);
    await h.press("a");
    await h.press(KEYS.escape);
    await h.calls[0]!.answer({ tailnet: null });
    await h.calls[1]!.answer(ENROLLMENT);
    expect(h.text()).not.toContain("CODE-1");
    expect(marked(h)).toContain("box");
  });

  it("asks for the fingerprint, waits, shows a refusal, and ignores keys meanwhile", async () => {
    const h = await opened([machine("box", { status: "pending" })]);
    await h.press(KEYS.enter, KEYS.enter);
    await h.press(KEYS.paste("abc"), KEYS.enter);
    expect(h.text()).toContain("Approving…");
    await h.press("zz", KEYS.enter);
    expect(h.calls.map((c) => [c.op, c.args])).toEqual([
      ["machines.approve", { machineId: "box", fingerprint: "abc" }],
    ]);
    await h.calls[0]!.fail(refused("wrong fingerprint"));
    expect(h.text()).toContain("wrong fingerprint");
    expect(h.text()).toContain("abc");
    await h.press(KEYS.escape);
    expect(marked(h)).toContain("Approve");
    expect(h.text()).not.toContain("wrong fingerprint");
  });

  const approving = async () => {
    const h = await opened([machine("box", { status: "pending" })]);
    await h.press(KEYS.enter, KEYS.enter);
    await h.press(KEYS.paste("abc"), KEYS.enter);
    expect(h.text()).toContain("Approving…");
    expect(h.text()).toContain("Esc to go back");
    expect(h.text()).not.toContain("Enter to approve");
    await h.press(KEYS.escape);
    expect(marked(h)).toContain("Approve");
    return h;
  };

  it("leaves a running approval on Esc, and reports its failure without drawing it on the next screen", async () => {
    const h = await approving();
    await h.press(KEYS.down, KEYS.enter);
    await h.calls[1]!.answer(PREVIEW);
    await h.calls[0]!.fail(refused("wrong fingerprint"));
    expect(h.errors).toEqual(["box was not approved: wrong fingerprint"]);
    expect(h.text()).not.toContain("wrong fingerprint");
    expect(h.text()).not.toContain("Removing…");
    expect(h.text()).toContain("No pinned agents");
    await read();
    await h.press(KEYS.enter);
    expect(h.calls[2]!.op).toBe("machines.remove");
  });

  it("does not pull the user off the screen when an approval they left succeeds", async () => {
    const h = await approving();
    await h.press(KEYS.down, KEYS.enter);
    await h.calls[1]!.answer(PREVIEW);
    await h.calls[0]!.answer();
    expect(h.text()).toContain("No pinned agents");
    expect(h.errors).toEqual([]);
  });

  it("reports the failure of an approval whose layer was closed", async () => {
    const h = await approving();
    await h.closeFromOutside();
    await h.calls[0]!.fail(refused("wrong fingerprint"));
    expect(h.errors).toEqual(["box was not approved: wrong fingerprint"]);
  });

  const removing = async () => {
    const h = await opened([machine("box")]);
    await h.press(KEYS.enter, KEYS.enter);
    expect(h.text()).toContain("Esc to cancel");
    expect(h.text()).not.toContain("Enter to remove");
    await h.calls[0]!.answer(PREVIEW);
    expect(h.text()).toContain("Enter to remove");
    await read();
    await h.press(KEYS.enter);
    expect(h.text()).toContain("Removing…");
    expect(h.text()).toContain("Esc to go back");
    expect(h.text()).not.toContain("Enter to remove");
    return h;
  };

  it("tells the failure of a removal left with Esc as a notice", async () => {
    const h = await removing();
    await h.press(KEYS.escape);
    await h.calls[1]!.fail(refused("it is busy"));
    expect(h.errors).toEqual(["box was not removed: it is busy"]);
    expect(h.text()).not.toContain("it is busy");
    await h.press(KEYS.enter);
    expect(h.text()).not.toContain("it is busy");
  });

  it("tells the failure of a removal whose layer was closed", async () => {
    const h = await removing();
    await h.closeFromOutside();
    await h.calls[1]!.fail(refused("it is busy"));
    expect(h.errors).toEqual(["box was not removed: it is busy"]);
  });

  it("tells an install code that failed after the user went back, and asks afresh next time", async () => {
    const h = await opened([]);
    await h.press("a");
    await h.press(KEYS.escape);
    await h.press("a");
    expect(h.calls).toHaveLength(2);
    await h.calls[0]!.fail(refused("no tailnet"));
    expect(h.errors).toEqual(["Getting an install code failed: no tailnet"]);
    expect(h.text()).not.toContain("no tailnet");
    expect(h.text()).toContain("Getting an install code…");
  });

  it("removes only once the preview is in, and stays on a failure", async () => {
    const h = await opened([machine("box")]);
    await h.press(KEYS.enter, KEYS.enter);
    expect(h.text()).toContain("Checking what will be deleted…");
    await h.press(KEYS.enter);
    expect(h.calls.map((c) => c.op)).toEqual(["machines.removePreview"]);
    await h.calls[0]!.answer(PREVIEW);
    expect(h.text()).toContain("No pinned agents");
    await read();
    await h.press(KEYS.enter);
    expect(h.text()).toContain("Removing…");
    await read();
    await h.press(KEYS.enter);
    expect(h.calls).toHaveLength(2);
    await h.calls[1]!.fail(refused("it is busy"));
    expect(h.text()).toContain("it is busy");
    await read();
    await h.press(KEYS.enter);
    await h.calls[2]!.answer();
    expect(h.text()).not.toContain("Remove box?");
    expect(marked(h)).toContain("box");
  });

  it("shows a failed preview, never removes on it, and can go back and try again", async () => {
    const h = await opened([machine("box")]);
    await h.press(KEYS.enter, KEYS.enter);
    await h.calls[0]!.fail(refused("cannot say"));
    expect(h.text()).toContain("cannot say");
    await h.press(KEYS.enter);
    expect(h.calls).toHaveLength(1);
    await h.press(KEYS.escape, KEYS.enter);
    expect(h.calls.map((c) => c.op)).toEqual([
      "machines.removePreview",
      "machines.removePreview",
    ]);
  });

  it("says a machine removed by someone else is gone, and goes back on Esc", async () => {
    const h = await opened([machine("box"), machine("other")]);
    await h.press(KEYS.enter);
    await h.push({ machines: { list: [machine("other")] } });
    expect(h.text()).toContain("This machine is no longer on the host.");
    await h.press(KEYS.escape);
    expect(marked(h)).toContain("other");
  });

  it("a removal that finishes after the user went to another machine leaves them there", async () => {
    const h = await opened([machine("box"), machine("other")]);
    await h.press(KEYS.enter, KEYS.enter);
    await h.calls[0]!.answer(PREVIEW);
    await read();
    await h.press(KEYS.enter, KEYS.escape, KEYS.escape);
    await h.press(KEYS.down, KEYS.enter);
    await h.calls[1]!.answer();
    expect(h.text()).toContain("Kind: daemon");
    expect(h.text()).toContain("other");
  });

  it("a failure after the layer closed is told as a notice and draws nothing", async () => {
    const h = await opened([]);
    await h.press("a");
    await h.closeFromOutside();
    await h.calls[0]!.fail(refused("late"));
    expect(h.text()).not.toContain("late");
    expect(h.errors).toEqual(["Getting an install code failed: late"]);
  });

  it.each([
    [80, 24],
    [40, 10],
  ])(
    "keeps the list's mark and the input visible at %ix%i",
    async (columns, rows) => {
      const list = Array.from({ length: 20 }, (_, i) =>
        machine(`m${String(i).padStart(2, "0")}`, {
          status: "pending",
          fingerprint: "ab".repeat(32),
        }),
      );
      const h = await opened(list, { columns, rows });
      await h.press(END);
      expect(marked(h)).toContain("m19");
      await h.press(KEYS.enter, KEYS.enter);
      await h.press("zz");
      expect(h.text()).toContain("› zz");
    },
  );
});
