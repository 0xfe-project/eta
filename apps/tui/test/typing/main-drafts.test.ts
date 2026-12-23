import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import process from "node:process";
import { describe, it } from "vitest";
import { say } from "../../../eta/test/support/models";
import { CONVERSATION_VIEW } from "../../src/ext/conversation/kind";
import { hostWorld } from "../conversation/view-host-world";
import { baseUrl } from "../support/host";
import { tempDir, until } from "../support/temp";

const MAIN = resolve(import.meta.dirname, "../../src/main.ts");
const ESC_AGAIN_MS = 500;

async function started() {
  const world = await hostWorld(() => say("on it"));
  const ada = await world.agent("Ada");
  const project = await world.project();
  const conversation = await world.conversation(project.id, [ada.id], "Notes");
  const home = await tempDir("eta-tui-main-drafts-");
  await mkdir(join(home, "settings"));
  const config = join(home, "settings", "tui.json");
  await writeFile(
    config,
    JSON.stringify({
      connection: { mode: "resident", url: baseUrl(world.host) },
    }),
  );
  await writeFile(
    join(home, "settings", "tui-state.json"),
    JSON.stringify({
      tabs: [{ kind: CONVERSATION_VIEW, id: conversation.id }],
      activeTab: 0,
    }),
  );
  let screen = "";
  const decoder = new TextDecoder();
  const child = Bun.spawn([process.execPath, MAIN], {
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      HOME: home,
      USERPROFILE: home,
      APPDATA: join(home, "AppData"),
      LOCALAPPDATA: join(home, "LocalAppData"),
      XDG_CONFIG_HOME: join(home, "xdg"),
      ETA_TUI_CONFIG: config,
      LANG: "C",
    },
    terminal: {
      cols: 80,
      rows: 24,
      data: (_terminal, data) => {
        screen += decoder.decode(data, { stream: true });
      },
    },
  });
  return {
    directory: join(home, "settings", "tui-drafts"),
    screen: () => screen,
    type: (text: string) => child.terminal!.write(text),
    stop: async () => {
      child.kill(9);
      await child.exited;
    },
  };
}

describe("the program as it is started", () => {
  it("writes what is typed beside its settings", async () => {
    const eta = await started();
    try {
      await until(
        () => eta.screen().includes("Esc close"),
        30_000,
        "the setup layer a host without models opens",
      );
      const covered = eta.screen().length;
      let pressed = Number.NEGATIVE_INFINITY;
      await until(
        () => {
          if (eta.screen().slice(covered).includes("rite a message"))
            return true;
          if (Date.now() - pressed >= ESC_AGAIN_MS) {
            pressed = Date.now();
            eta.type("\u001B");
          }
          return false;
        },
        30_000,
        "the input box once Esc is taken",
      );
      eta.type("kept by the program itself");
      const saved = async () => {
        const name = (await readdir(eta.directory).catch(() => [])).find(
          (entry) => entry.endsWith(".json"),
        );
        return name === undefined
          ? ""
          : readFile(join(eta.directory, name), "utf8");
      };
      await until(
        async () => (await saved()).includes("kept by the program itself"),
        15_000,
        "the draft on disk",
      );
    } finally {
      await eta.stop();
    }
  });
});
