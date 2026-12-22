import type { WireState } from "../../src/connection/types";
import { describe, expect, it } from "vitest";
import { createSetupExtension } from "../../src/ext/setup";
import { layerHarness, target } from "../ext-support/layer-ctx";

const MODEL_LABEL = "Codex / GPT 5.6 Luna";

async function agentsStepLines(
  columns: number,
  locale: "en" | "zh",
): Promise<string[]> {
  const h = layerHarness({
    columns,
    locale,
    state: {
      mounted: [
        { name: "providers", source: "bundled" },
      ] as WireState["mounted"],
      targets: {
        providers: target({
          config: {
            providers: [
              {
                id: "codex",
                kind: "openai-codex",
                hasApiKey: false,
                models: [{ id: "gpt-5.6-luna", name: "GPT 5.6 Luna" }],
              },
            ],
            revision: "r",
          },
        }),
        personas: target({ cards: [] }),
        agents: target({ list: [] }),
      },
    },
  });
  await h.open(createSetupExtension().commands![0]!);
  return h.text().replaceAll("\u00A0", " ").split("\n");
}

describe("the agents step's intro", () => {
  it("moves the whole model name to the next line when it does not fit on this one", async () => {
    const lines = await agentsStepLines(54, "zh");
    const intro = lines.findIndex((line) => line.includes("每张 persona 卡"));
    expect(intro).toBeGreaterThanOrEqual(0);
    expect(lines[intro]).not.toContain("Codex");
    expect(lines[intro + 1]).toContain(`${MODEL_LABEL}。`);
  });
});
