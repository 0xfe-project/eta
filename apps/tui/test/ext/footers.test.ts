import { describe, expect, it } from "vitest";
import approvals from "../../src/ext/approvals";
import artifacts from "../../src/ext/artifacts";
import machines from "../../src/ext/machines";
import mcp from "../../src/ext/mcp";
import routines from "../../src/ext/routines";
import { layerHarness, target } from "../ext-support/layer-ctx";
import { realDelay } from "../ui-support/render";

const footer = (text: string) =>
  text
    .split("\n")
    .filter((line) => line.includes("Esc"))
    .at(-1)
    ?.replaceAll("│", "")
    .trim();

describe.each([
  [
    "approvals",
    approvals,
    { inbox: target({ approvals: { tools: [] } }) },
    "a add · Esc close",
  ],
  ["artifacts", artifacts, { artifacts: target({ list: [] }) }, "Esc close"],
  [
    "machines",
    machines,
    { machines: target({ list: [] }) },
    "a add · Esc close",
  ],
  ["mcp", mcp, { mcp: target({ list: [] }) }, "Esc close"],
  ["routines", routines, { routines: target({ list: [] }) }, "Esc close"],
] as const)(
  "/%s with nothing in its list",
  (_name, extension, targets, keys) => {
    it("lists only the keys that act", async () => {
      const h = layerHarness({ state: { targets } });
      await h.open(extension.commands![0]!);
      expect(footer(h.text())).toBe(keys);
    });

    it("does so while the list is still being read", async () => {
      const h = layerHarness({ state: { targets: {} } });
      await h.open(extension.commands![0]!);
      await realDelay(200);
      h.screen.draw();
      expect(footer(h.text())).toBe(keys);
    });
  },
);

describe("a list with something in it", () => {
  it("lists the keys for its rows", async () => {
    const h = layerHarness({
      state: {
        targets: { inbox: target({ approvals: { tools: ["alpha"] } }) },
      },
    });
    await h.open(approvals.commands![0]!);
    expect(footer(h.text())).toBe("↑↓ move · a add · d delete · Esc close");
  });
});
