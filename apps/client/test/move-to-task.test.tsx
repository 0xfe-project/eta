import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/reply-collapse.tsx";
const call = "conv-collapse/a-stream";

for (const [skin, width, locale, label, pending, failure] of [
  [
    "next",
    1280,
    "en-US",
    "Move to task",
    "Handing off…",
    "Handoff ended without creating a task.",
  ],
  ["legacy", 390, "zh-CN", "转为任务", "正在交接…", "交接未完成，未创建任务。"],
] as const) {
  test(`${skin} sends one reply ID and delivery alone stays pending`, async () => {
    const app = await open(fixture, {
      width,
      height: 844,
      locale,
      urlScheme: `eta://stream/${skin}`,
    });
    await app.press("id:test-mode-streaming");
    await app.waitFor(`label:${label}`);
    const action = `id:${skin === "next" ? "next-" : ""}move-to-task-a-stream`;
    const stop = skin === "next" ? "id:next-process-stop-btn" : "label:停止";
    const box = app.layout(action)!;
    expect(box.x + box.width).toBeLessThanOrEqual(app.layout(stop)!.x);
    await app.press(action);
    await app.waitFor(`text:${call}`);
    expect(app.texts()).toContain(pending);
    expect(app.accessibility(action)?.disabled).toBe(true);
    await app.press(action).catch(() => undefined);
    await app.press("id:test-finish-stream");
    await app.waitFor(`text:${failure}`);
    expect(app.shows(action)).toBe(false);
    expect(app.texts()).toContain(call);
  });
}

test("a refused steer can be tried again", async () => {
  const app = await open(fixture, { urlScheme: "eta://stream/next/refused" });
  await app.press("id:test-mode-streaming");
  await app.press("label:Move to task");
  await app.waitFor(`text:${call}`);
  await app.waitFor("label:Move to task");
  await app.press("label:Move to task");
  await app.waitFor(`text:${call},${call}`);
});

for (const unavailable of ["queued", "stopping", "captain", "no-tasks"]) {
  test(`no handoff for ${unavailable}`, async () => {
    const app = await open(fixture, {
      urlScheme: `eta://stream/next/${unavailable}`,
    });
    await app.press("id:test-mode-streaming");
    await app.waitFor("id:next-process-stop-btn");
    expect(app.shows("id:next-move-to-task-a-stream")).toBe(false);
  });
}
