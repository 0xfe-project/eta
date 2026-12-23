import type { LayerHarness } from "../ext-support/layer-ctx";
import { describe, expect, it } from "vitest";
import approvals from "../../src/ext/approvals";
import { layerHarness, refused, target } from "../ext-support/layer-ctx";
import { KEYS, realDelay } from "../ui-support/render";

const command = approvals.commands![0]!;

async function leftWhileSaving(): Promise<LayerHarness> {
  const h = layerHarness({
    state: { targets: { inbox: target({ approvals: { tools: ["alpha"] } }) } },
  });
  await h.open(command);
  await h.press("a", ..."beta", KEYS.enter);
  expect(h.calls.map((call) => call.args)).toEqual([
    { tools: ["alpha", "beta"] },
  ]);
  expect(h.text()).toContain("Esc to go back");
  expect(h.text()).not.toContain("Enter to add");
  await h.press(KEYS.escape);
  expect(h.text()).not.toContain("Tool name");
  expect(h.text()).toContain("↑↓ move · Esc close");
  expect(h.text()).not.toContain("a add");
  expect(h.text()).toContain("Saving…");
  return h;
}

describe("/approvals left while a tool is being saved", () => {
  it("opens no new input until the host answers, so the answer closes none", async () => {
    const h = await leftWhileSaving();
    await h.press("a");
    expect(h.text()).not.toContain("Tool name");
    await h.calls[0]!.answer();
    expect(h.text()).not.toContain("Saving…");
    await h.press("a");
    expect(h.text()).toContain("Tool name");
  });

  it("tells a refusal as a notice, not on the list", async () => {
    const h = await leftWhileSaving();
    await h.calls[0]!.fail(refused("the list is locked"));
    expect(h.errors).toEqual([
      "The list of tools was not saved: the list is locked",
    ]);
    expect(h.text()).not.toContain("the list is locked");
    expect(h.text()).toContain("alpha");
  });

  it("tells a refusal of a removal that arrives after Esc", async () => {
    const h = layerHarness({
      state: {
        targets: { inbox: target({ approvals: { tools: ["alpha"] } }) },
      },
    });
    await h.open(command);
    await realDelay(700);
    await h.press("d", KEYS.escape);
    expect(h.closed()).toBe(1);
    await h.calls[0]!.fail(refused("the list is locked"));
    expect(h.errors).toEqual([
      "The list of tools was not saved: the list is locked",
    ]);
  });

  it("tells a refusal that arrives after the layer closed", async () => {
    const h = await leftWhileSaving();
    await h.press(KEYS.escape);
    expect(h.closed()).toBe(1);
    await h.calls[0]!.fail(refused("the list is locked"));
    expect(h.errors).toEqual([
      "The list of tools was not saved: the list is locked",
    ]);
  });
});
