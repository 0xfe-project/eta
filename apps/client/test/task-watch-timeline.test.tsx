import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/task-watch-timeline.tsx";

const watchRowIds = [
  "id:next-task-event-w-parked",
  "id:next-task-event-w-parked-event",
  "id:next-task-event-w-woken",
  "id:next-task-event-w-timed-out",
  "id:next-task-event-w-blocked",
  "id:next-task-event-w-failed",
  "id:next-task-event-w-cancelled",
] as const;

test("Next UI renders structured watch events as localized status lines in en-US and zh-CN", async () => {
  const en = await open(fixture, { width: 900, height: 900, locale: "en-US" });
  await en.waitFor("id:next-task-timeline");
  for (const row of watchRowIds) {
    await en.waitFor(row);
    // Compact status line: no card/bubble background fill.
    expect(en.viewStyle(row)?.backgroundColor ?? null).toBeNull();
  }
  const enJoined = en.texts().join("\n");
  expect(enJoined).toContain("waiting on “CI checks”");
  expect(enJoined).toContain("waiting for a reply from Bea: “review feedback”");
  expect(enJoined).toContain(
    "wait on “CI checks” ended in “passed” · executor woken",
  );
  expect(enJoined).toContain(
    "wait on “staging deploy” timed out · executor woken",
  );
  expect(enJoined).toContain(
    "wait on “approval gate” timed out in “pending” and blocked the task",
  );
  expect(enJoined).toContain(
    "wait on “health probe” stopped after 3 failed checks (502 Bad Gateway) · executor woken",
  );
  expect(enJoined).toContain(
    "cancelled the wait on “PR merge” · executor woken",
  );
  expect(en.texts().some((t) => /^\d+ updates?$/.test(t))).toBe(false);

  const zh = await open(fixture, { width: 900, height: 900, locale: "zh-CN" });
  await zh.waitFor("id:next-task-timeline");
  const zhJoined = zh.texts().join("\n");
  expect(zhJoined).toContain("正在等待「CI checks」");
  expect(zhJoined).toContain("正在等待a reply from Bea：「review feedback」");
  expect(zhJoined).toContain(
    "对「CI checks」的等待已结束（状态：passed） · 已唤醒执行者",
  );
  expect(zhJoined).toContain("对「staging deploy」的等待已超时 · 已唤醒执行者");
  expect(zhJoined).toContain(
    "对「approval gate」的等待在「pending」超时，任务已阻塞并等待用户处理",
  );
  expect(zhJoined).toContain(
    "对「health probe」的等待已停止：连续检查失败 3 次（502 Bad Gateway） · 已唤醒执行者",
  );
  expect(zhJoined).toContain("取消了对「PR merge」的等待 · 已唤醒执行者");
});

test("Legacy UI renders structured watch events as localized status lines in en-US and zh-CN", async () => {
  const en = await open(fixture, { width: 900, height: 900, locale: "en-US" });
  await en.press("id:switch-legacy");
  await en.waitFor("id:legacy-timeline");
  const enJoined = en.texts().join("\n");
  expect(enJoined).toContain("waiting on “CI checks”");
  expect(enJoined).toContain(
    "wait on “CI checks” ended in “passed” · executor woken",
  );
  expect(enJoined).toContain(
    "wait on “staging deploy” timed out · executor woken",
  );
  expect(enJoined).toContain(
    "wait on “approval gate” timed out in “pending” and blocked the task",
  );
  expect(enJoined).toContain(
    "wait on “health probe” stopped after 3 failed checks (502 Bad Gateway) · executor woken",
  );
  expect(enJoined).toContain(
    "cancelled the wait on “PR merge” · executor woken",
  );

  const zh = await open(fixture, { width: 900, height: 900, locale: "zh-CN" });
  await zh.press("id:switch-legacy");
  await zh.waitFor("id:legacy-timeline");
  const zhJoined = zh.texts().join("\n");
  expect(zhJoined).toContain("正在等待「CI checks」");
  expect(zhJoined).toContain(
    "对「CI checks」的等待已结束（状态：passed） · 已唤醒执行者",
  );
  expect(zhJoined).toContain("对「staging deploy」的等待已超时 · 已唤醒执行者");
  expect(zhJoined).toContain(
    "对「approval gate」的等待在「pending」超时，任务已阻塞并等待用户处理",
  );
  expect(zhJoined).toContain(
    "对「health probe」的等待已停止：连续检查失败 3 次（502 Bad Gateway） · 已唤醒执行者",
  );
  expect(zhJoined).toContain("取消了对「PR merge」的等待 · 已唤醒执行者");
});
