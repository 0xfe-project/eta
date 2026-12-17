import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-template-gallery.tsx";

function gallery(
  options: { machines?: 0 | 1 | 2; draft?: "claude-unpinned" } = {},
) {
  return open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    platform: "web",
    storage: {
      machines: String(options.machines ?? 1),
      draft: options.draft ?? "",
    },
  });
}
type App = Awaited<ReturnType<typeof gallery>>;
const screen = (app: App) => app.texts().join("\n");

test("single-machine external draft without machineId imports pinned to the preferred machine", async () => {
  const app = await gallery({ draft: "claude-unpinned" });
  await app.waitFor("id:next-template-import-btn");
  expect(app.shows("id:next-template-machine-select")).toBe(true);
  expect(screen(app)).toContain("Studio");
  await app.press("id:next-template-import-btn");
  await app.waitFor("text:Created: new-agent");
  const sent = screen(app);
  expect(sent).toContain('"runtime":"claude"');
  expect(sent).toContain('"machineId":"studio"');
  expect(sent).not.toContain("must be pinned to a machine");
});

test("switching to an external runtime on a single machine pins the import", async () => {
  const runtimes = [
    ["Claude Code", "claude"],
    ["Codex", "codex"],
    ["Antigravity", "antigravity"],
  ] as const;
  for (const [label, id] of runtimes) {
    const app = await gallery();
    await app.waitFor("id:next-template-runtime-select");
    await app.press("id:next-template:pr-reviewer");
    await app.press("id:next-template-runtime-select");
    await app.press(`label:${label}`);
    await app.press("id:next-template-import-btn");
    await app.waitFor("text:Created: new-agent");
    const sent = screen(app);
    expect(sent).toContain(`"runtime":"${id}"`);
    expect(sent).toContain('"machineId":"studio"');
    expect(sent).not.toContain("must be pinned to a machine");
  }
});

test("multiple machines keep the selector changeable for external imports", async () => {
  const app = await gallery({ draft: "claude-unpinned", machines: 2 });
  await app.waitFor("id:next-template-machine-select");
  await app.press("id:next-template-machine-select");
  await app.press("label:GPU Box");
  await app.press("id:next-template-import-btn");
  await app.waitFor("text:Created: new-agent");
  const sent = screen(app);
  expect(sent).toContain('"runtime":"claude"');
  expect(sent).toContain('"machineId":"gpu-box"');
});

test("an external template with no eligible machine stays blocked", async () => {
  const app = await gallery({ draft: "claude-unpinned", machines: 0 });
  await app.waitFor("id:next-template-import-btn");
  expect(app.enabled("id:next-template-import-btn")).toBe(false);
  expect(screen(app)).not.toContain("agents.create");
});
