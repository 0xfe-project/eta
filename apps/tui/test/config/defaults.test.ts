import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../../src/config/defaults";
import { ACTION_NAMES } from "../../src/config/types";

describe("the default config", () => {
  it("frames agents in colours the warnings, errors and muted lines do not use, no two neighbours the same", () => {
    const { agents } = DEFAULT_CONFIG.theme;
    expect(agents.length).toBeGreaterThan(1);
    for (const colour of agents) {
      expect(colour).not.toMatch(/^(?:red|yellow|gray|grey)/);
      expect(colour).not.toBe("default");
    }
    agents.forEach((colour, index) => {
      expect(colour).not.toBe(agents[(index + 1) % agents.length]);
    });
  });

  it("binds a key to every action", () => {
    expect(Object.keys(DEFAULT_CONFIG.keybindings).sort()).toEqual(
      [...ACTION_NAMES].sort(),
    );
  });
});
