import type { ShellContext } from "../../src/extensions/types";
import { describe, expect, it, vi } from "vitest";
import config from "../../src/ext/config";
import { editHostConfigExtension } from "../../src/ext/edit-host-config";
import { layerHarness } from "../ext-support/layer-ctx";
import { KEYS } from "../ui-support/render";

const PAGE_DOWN = "\u001B[6~";

const PROBLEMS = [
  {
    file: "/x/tui.json",
    key: "theme",
    reason: "wrong-type" as const,
    detail: "number",
  },
];

function remote() {
  const extension = editHostConfigExtension({
    env: {},
    platform: "linux",
    isLocal: () => false,
  });
  return extension.commands![0]!;
}

describe("/edit-host-config views", () => {
  it.each(["en", "zh"] as const)(
    "lists the two files with their hints and closes on Esc, in %s",
    async (locale) => {
      const h = layerHarness({ locale });
      await h.open(remote());
      expect(h.text()).toContain("❯ 1. config.json");
      expect(h.text()).toContain("2. mcp.json");
      expect(h.text()).toContain(locale === "en" ? "Esc to close" : "Esc 关闭");
      await h.press(KEYS.escape);
      expect(h.closed()).toBe(1);
    },
  );

  it("picks a file by its digit, closing the question first", async () => {
    const h = layerHarness();
    await h.open(remote());
    await h.press("2");
    expect(h.text()).toContain("mcp.json is on the host's computer");
    expect(h.closed()).toBe(1);
  });

  it.each([
    ["any letter", "x"],
    ["an arrow", KEYS.down],
    ["PageDown", PAGE_DOWN],
    ["Enter", KEYS.enter],
    ["Esc", KEYS.escape],
  ])("closes the remote file's note on %s", async (_, key) => {
    const h = layerHarness({ columns: 40, rows: 10 });
    await h.open(remote(), "mcp.json");
    expect(h.text()).toContain("~/.eta/mcp.json");
    expect(h.text()).toContain("Any key closes");
    await h.press(key);
    expect(h.closed()).toBe(1);
  });
});

describe("/config's list of unused settings", () => {
  it.each(["en", "zh"] as const)(
    "shows each unused key and closes on any key, in %s",
    async (locale) => {
      for (const key of ["x", KEYS.up]) {
        const h = layerHarness({ locale, columns: 100 });
        const ctx: Partial<ShellContext> = h.ctx;
        Object.defineProperties(ctx, {
          paths: { value: { config: "/x/tui.json" } },
          ensureConfigFile: { value: vi.fn(async () => undefined) },
          editFile: { value: async () => ({ exitCode: 0 }) },
          reloadConfig: { value: async () => PROBLEMS },
        });
        await h.open(config.commands![0]!);
        expect(h.text()).toContain(
          locale === "en"
            ? "/x/tui.json · theme: wrong type (number)"
            : "/x/tui.json · theme：类型不对（number）",
        );
        await h.press(key);
        expect(h.closed()).toBe(1);
      }
    },
  );
});
