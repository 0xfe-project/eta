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
  test(`board and detail show external wait collapsed by default, direct CI link, expand/collapse, and cancel-wait (${name}, en-US)`, async () => {
    const opened: string[] = [];
    const app = await open(fixture, {
      width,
      height,
      locale: "en-US",
      modules: {
        nsh: {
          openUrl: (url: string) => {
            opened.push(url);
            return { opened: true };
          },
        },
      },
    });
    await app.waitUntil(() =>
      has(app.texts(), "Waiting externally · Waiting for CI"),
    );
    expect(has(app.texts(), "Running")).toBe(false);

    await app.press("label:Ship external wait UI");
    await app.waitFor("id:legacy-task-watch-panel");
    expect(has(app.texts(), "Waiting externally · Waiting for CI")).toBe(true);
    expect(has(app.texts(), "PR #1339 CI ↗")).toBe(true);
    // Collapsed by default: detail sections are hidden until toggled.
    expect(has(app.texts(), "PR #1339 CI checks")).toBe(false);
    expect(has(app.texts(), "queued → ci_running (CI started)")).toBe(false);
    expect(has(app.texts(), "PR #1339 (open) · 2 pass, 1 pending")).toBe(false);
    expect(has(app.texts(), "probe.github_pr · ok · 142ms")).toBe(false);
    expect(
      has(app.texts(), "HANDOFF: merge or fix failing check once CI finishes."),
    ).toBe(false);
    expect(has(app.texts(), "Next check:")).toBe(false);
    expect(has(app.texts(), "Expires:")).toBe(false);

    // Clicking the CI link opens it directly without expanding the card.
    await app.press("id:legacy-task-watch-link");
    expect(opened).toEqual([
      "https://github.com/0xfe-project/eta/pull/1339/checks",
    ]);
    expect(app.shows("id:legacy-task-watch-details")).toBe(false);

    // Expand reveals full summary, timestamps, trail, probe, and handoff.
    await app.press("id:legacy-task-watch-toggle");
    await app.waitFor("id:legacy-task-watch-details");
    expect(has(app.texts(), "PR #1339 CI checks")).toBe(true);
    expect(has(app.texts(), "queued → ci_running (CI started)")).toBe(true);
    expect(has(app.texts(), "PR #1339 (open) · 2 pass, 1 pending")).toBe(true);
    expect(has(app.texts(), "probe.github_pr · ok · 142ms")).toBe(true);
    expect(
      has(app.texts(), "HANDOFF: merge or fix failing check once CI finishes."),
    ).toBe(true);
    expect(has(app.texts(), "Next check:")).toBe(true);
    expect(has(app.texts(), "Expires:")).toBe(true);

    // Collapse hides details again.
    await app.press("id:legacy-task-watch-toggle");
    await app.waitFor("id:legacy-task-watch-details", { state: "gone" });

    await app.press("label:Cancel wait");
    await app.waitUntil(() => has(app.texts(), "Cancelled"));
    expect(app.shows("label:Cancel wait")).toBe(false);
  });

  test(`board shows 等待外部 · <phaseLabel> in zh-CN (${name})`, async () => {
    const app = await open(fixture, { width, height, locale: "zh-CN" });
    await app.waitUntil(() => has(app.texts(), "等待外部 · Waiting for CI"));
  });
}

test("PanelTask renders compact active external wait strip directly above the comment box (en-US & cancel hides strip)", async () => {
  const opened: string[] = [];
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    modules: {
      nsh: {
        openUrl: (url: string) => {
          opened.push(url);
          return { opened: true };
        },
      },
    },
  });
  await app.waitFor("id:test-open-panel-task");
  await app.press("id:test-open-panel-task");
  await app.waitFor("id:legacy-task-watch-panel");

  expect(has(app.texts(), "Waiting externally · Waiting for CI")).toBe(true);
  expect(has(app.texts(), "CI ↗")).toBe(true);
  expect(has(app.texts(), "PR #1339 CI checks")).toBe(false);
  expect(has(app.texts(), "Next check:")).toBe(false);

  expect(
    app.layout("id:legacy-task-watch-toggle")!.width,
  ).toBeGreaterThanOrEqual(150);
  const watchRect = app.layout("id:legacy-task-watch-panel")!;
  const commentBoxRect = app.layout("label:Comment")!;
  expect(watchRect.y + watchRect.height).toBeLessThanOrEqual(commentBoxRect.y);

  await app.press("id:legacy-task-watch-link");
  expect(opened).toEqual([
    "https://github.com/0xfe-project/eta/pull/1339/checks",
  ]);
  expect(app.shows("id:legacy-task-watch-details")).toBe(false);

  await app.press("id:legacy-task-watch-toggle");
  await app.waitFor("id:legacy-task-watch-details");
  expect(has(app.texts(), "PR #1339 CI checks")).toBe(true);
  expect(has(app.texts(), "Next check:")).toBe(true);
  expect(has(app.texts(), "Expires:")).toBe(true);
  expect(has(app.texts(), "PR #1339 (open) · 2 pass, 1 pending")).toBe(true);

  await app.press("id:legacy-task-watch-toggle");
  await app.waitFor("id:legacy-task-watch-details", { state: "gone" });

  await app.press("id:legacy-task-watch-cancel");
  await app.waitFor("id:legacy-task-watch-panel", { state: "gone" });
});
