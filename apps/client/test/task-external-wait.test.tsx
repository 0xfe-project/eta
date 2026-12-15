import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/task-external-wait.tsx";

const sizes = [
  ["desktop", 1440, 900],
  ["tablet", 1024, 768],
  ["phone", 390, 844],
] as const;

const has = (texts: string[], text: string) =>
  texts.some((entry) => entry.includes(text));

for (const [name, width, height] of sizes) {
  test(`board and detail show external wait and cancel-wait wakes (${name}, en-US)`, async () => {
    const app = await open(fixture, { width, height, locale: "en-US" });
    await app.waitUntil(() =>
      has(app.texts(), "Waiting externally · Waiting for CI"),
    );
    expect(has(app.texts(), "Running")).toBe(false);

    await app.press("label:Ship external wait UI");
    await app.waitUntil(() => has(app.texts(), "PR #1339 CI checks"));
    expect(has(app.texts(), "Waiting externally · Waiting for CI")).toBe(true);
    expect(has(app.texts(), "queued → ci_running (CI started)")).toBe(true);
    expect(has(app.texts(), "PR #1339 (open) · 2 pass, 1 pending")).toBe(true);
    expect(has(app.texts(), "probe.github_pr · ok · 142ms")).toBe(true);
    expect(
      has(app.texts(), "HANDOFF: merge or fix failing check once CI finishes."),
    ).toBe(true);
    expect(has(app.texts(), "Next check:")).toBe(true);
    expect(has(app.texts(), "Expires:")).toBe(true);

    await app.press("label:Cancel wait");
    await app.waitUntil(() => has(app.texts(), "Cancelled"));
    expect(app.shows("label:Cancel wait")).toBe(false);
  });

  test(`board shows 等待外部 · <phaseLabel> in zh-CN (${name})`, async () => {
    const app = await open(fixture, { width, height, locale: "zh-CN" });
    await app.waitUntil(() => has(app.texts(), "等待外部 · Waiting for CI"));
  });
}
