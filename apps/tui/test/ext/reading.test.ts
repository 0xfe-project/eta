import { describe, expect, it } from "vitest";
import approvals from "../../src/ext/approvals";
import mcp from "../../src/ext/mcp";
import { layerHarness, target } from "../ext-support/layer-ctx";
import { realDelay, shown } from "../ui-support/render";

const row = (text: string, needle: string) =>
  text.split("\n").findIndex((line) => line.includes(needle));

describe.each([
  ["approvals", approvals, "inbox", "Loading…"],
  ["mcp", mcp, "mcp", "Loading…"],
] as const)("%s before its data came", (_name, extension, name, loading) => {
  const command = extension.commands![0]!;

  it("leaves the line blank at first, then says it is loading in the same place", async () => {
    const h = layerHarness({ state: { targets: {} } });
    await h.open(command);
    const before = h.text();
    expect(before).not.toContain(loading);
    await shown(() => {
      h.screen.draw();
      return h.text();
    }, loading);
    expect(h.text().split("\n")).toHaveLength(before.split("\n").length);
    expect(row(h.text(), "╰")).toBe(row(before, "╰"));
  });

  it("says why instead of loading for ever when the host has no such thing", async () => {
    const h = layerHarness({
      state: { targets: {}, missing: { [name]: true } },
    });
    await h.open(command);
    await realDelay(250);
    h.screen.draw();
    expect(h.text()).not.toContain(loading);
    expect(h.text()).toContain(`The host has no ${name} to read`);
  });
});

describe("data that is there at once", () => {
  it("never shows the loading words", async () => {
    const h = layerHarness({
      state: {
        targets: { inbox: target({ approvals: { tools: ["alpha"] } }) },
      },
    });
    await h.open(approvals.commands![0]!);
    expect(h.text()).not.toContain("Loading…");
    expect(h.text()).toContain("alpha");
  });
});
