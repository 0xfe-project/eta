import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-automations-calendar.tsx";

test("desktop opens the full-page week calendar: schedules draw blocks, the rail counts states, and the toolbar steps weeks", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  await app.waitFor("id:next-auto-calendar");
  // Daily schedule occupies its hour slots on all seven days.
  expect(app.shows("id:next-auto-block-r1")).toBe(true);
  // Paused weekly still occupies its slot.
  expect(app.shows("id:next-auto-block-r3")).toBe(true);

  // Rail counts and upcoming exist; only routines with a nextRunAt are listed there.
  expect(app.shows("id:next-auto-upcoming-r1")).toBe(true);
  expect(app.shows("id:next-auto-upcoming-r3")).toBe(false);
  const labels = app.texts();
  expect(labels.some((text) => text.includes("执行中"))).toBe(true);
  expect(labels.some((text) => text.includes("已暂停"))).toBe(true);
  expect(labels.some((text) => text.includes("即将执行"))).toBe(true);

  // Toolbar: month line, today, step buttons, local clock.
  expect(app.shows("id:next-auto-cal-today")).toBe(true);
  expect(app.shows("id:next-auto-cal-prev")).toBe(true);
  expect(app.shows("id:next-auto-cal-next")).toBe(true);

  // Step back and forward keeps the calendar mounted.
  await app.press("id:next-auto-cal-prev");
  await app.waitFor("id:next-auto-dayhead-0");
  await app.press("id:next-auto-cal-next");
  await app.waitFor("id:next-auto-dayhead-0");
});

test("high-frequency cron and trigger-only routines land in the events band and never in the hour grid", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  await app.waitFor("id:next-auto-calendar");
  await app.waitFor("id:next-auto-band-r2");
  await app.waitFor("id:next-auto-band-r4");
  expect(app.shows("id:next-auto-block-r2")).toBe(false);
  expect(app.shows("id:next-auto-block-r4")).toBe(false);
});

test("a status count works as a block filter and the time ruler stays put", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  await app.waitFor("id:next-auto-block-r3");
  await app.press("id:next-auto-count-paused");
  expect(app.shows("id:next-auto-block-r3")).toBe(false);
  // The ruler (day headers and hour labels) survives the filter.
  expect(app.shows("id:next-auto-dayhead-0")).toBe(true);
  await app.press("id:next-auto-count-paused");
  await app.waitFor("id:next-auto-block-r3");
});

test("pressing a block opens the report and leaves the roster's controls on a selection strip", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  await app.waitFor("id:next-auto-block-r1");
  // The daily routine draws one block per day; today's is the first match.
  await app.press("id:next-auto-block-r1 >> nth=0");
  await app.waitFor("id:next-auto-report-modal");
  await app.press("label:Close");

  await app.waitFor("id:next-auto-calendar-strip");
  expect(app.shows("id:next-auto-strip-toggle-r1")).toBe(true);
  expect(app.shows("id:next-auto-strip-run-r1")).toBe(true);
  expect(app.shows("id:next-auto-strip-settings-r1")).toBe(true);

  // Pausing from the strip flips the block to paused without leaving the calendar.
  await app.press("id:next-auto-strip-toggle-r1");
  await app.waitFor("text:2 运行中");
  await app.waitFor("id:next-auto-block-r1");
});

test("the 列表 switch shows the duty roster; 周 switches back to the calendar", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  await app.waitFor("id:next-auto-calendar");
  await app.press("label:列表");
  await app.waitFor("id:next-auto-active-sec");
  expect(app.texts()).toContain("值班中");
  await app.press("label:周");
  await app.waitFor("id:next-auto-calendar");
});
