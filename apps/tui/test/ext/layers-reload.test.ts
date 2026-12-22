import type { SlashCommand } from "../../src/extensions/types";
import { describe, expect, it } from "vitest";
import { editHostConfigExtension } from "../../src/ext/edit-host-config";
import machines from "../../src/ext/machines";
import mcp from "../../src/ext/mcp";
import plugins from "../../src/ext/plugins";
import providers from "../../src/ext/providers";
import { createSetupExtension } from "../../src/ext/setup";
import { layerHarness, target } from "../ext-support/layer-ctx";

const hostFiles = editHostConfigExtension({
  env: {},
  platform: "linux",
  isLocal: () => false,
});

const LAYERS: [string, SlashCommand, string, string][] = [
  [
    "/providers",
    providers.commands![0]!,
    "not running the model gateway",
    "没有在跑模型网关",
  ],
  ["/machines", machines.commands![0]!, "No machines", "没有机器"],
  ["/mcp", mcp.commands![0]!, "No MCP servers", "没有 MCP 服务器"],
  [
    "/plugins",
    plugins.commands![0]!,
    "No plugins on this host",
    "这台 host 上没有插件",
  ],
  [
    "/setup",
    createSetupExtension().commands![0]!,
    "has no providers plugin",
    "providers 插件",
  ],
  ["/edit-host-config", hostFiles.commands![0]!, "Esc to close", "Esc 关闭"],
];

describe("an open layer after the settings are reloaded", () => {
  it.each(LAYERS)(
    "%s is redrawn in the new language",
    async (_, command, en, zh) => {
      const h = layerHarness({
        columns: 100,
        state: {
          mounted: [],
          targets: {
            machines: target({ list: [] }),
            mcp: target({ list: [] }),
            plugins: target({ list: [] }),
            agents: target({ list: [] }),
          },
        },
      });
      await h.open(command);
      expect(h.text()).toContain(en);
      h.screen.settings.locale = "zh";
      await h.settle();
      expect(h.text()).toContain(zh);
      expect(h.text()).not.toContain(en);
    },
  );
});
