import { expect, open, test } from "nsh/test";

const note = "I'll check config.json first.";
const answer = "The baseUrl is missing /v1.";

for (const width of [1440, 390]) {
  test(`a reply at work is all in the page, words too; once over its words are the answer (${width}px)`, async () => {
    const app = await open("./fixtures/live-reply.tsx", {
      reducedMotion: true,
      width,
      height: 900,
    });
    // At work: the thought, the note, the call and the words written after it are all steps. Nobody
    // can tell yet whether those last words are the answer.
    expect(app.shows("id:process-status")).toBe(true);
    expect(app.shows("Process · 4 steps")).toBe(true);
    expect(app.enabled("Stop")).toBe(true);
    expect(app.shows(note)).toBe(true);
    expect(app.shows(answer)).toBe(true);
    expect(app.shows("id:reply-answer")).toBe(false);
    expect(app.shows("label:Thinking")).toBe(true);
    // A thought starts folded; its words open on a press.
    expect(app.shows("Look at the provider config.")).toBe(false);
    expect(app.shows("label:Read config.json")).toBe(true);

    // Folding the steps leaves one line, and keeps Stop.
    await app.press("label:Thinking process");
    expect(app.shows(note)).toBe(false);
    // The line left is the newest step.
    expect(app.count(`text:${answer}`)).toBe(1);
    expect(app.enabled("Stop")).toBe(true);

    await app.press("Finish");
    // Over: the steps fold to one row and the words at the end are the answer.
    expect(app.shows("id:process-status")).toBe(false);
    expect(app.shows("label:Thinking process")).toBe(true);
    expect(app.shows("Thinking process · 3 steps")).toBe(true);
    expect(app.shows("id:reply-answer")).toBe(true);
    expect(app.count(`text:${answer}`)).toBe(1);
    expect(app.shows(note)).toBe(false);
    expect(app.shows("label:Copy")).toBe(true);
    expect(app.shows("label:Retry")).toBe(true);
    const finished = app.texts();

    // Afresh from the saved row, it reads the same.
    await app.press("Reload");
    expect(app.texts()).toEqual(finished);
  });
}

test("a call says what it is doing, then what it did", async () => {
  const app = await open("./fixtures/live-reply.tsx", {
    reducedMotion: true,
    width: 1440,
    height: 900,
  });
  await app.press("Running tool");
  expect(app.shows("label:Reading config.json")).toBe(true);

  await app.press("Complete tool");
  expect(app.shows("label:Reading config.json")).toBe(false);
  expect(app.shows("label:Read config.json")).toBe(true);
});

test("Copy and Retry actions work on completed and failed replies", async () => {
  const app = await open("./fixtures/live-reply.tsx", {
    reducedMotion: true,
    width: 1440,
    height: 900,
  });
  await app.press("Finish");
  await app.press("label:Copy");
  expect(app.shows("id:toast")).toBe(true);
  expect(app.texts()).toContain("Copied");

  await app.press("label:Retry");
  expect(app.texts()).toContain("Retried: 1");

  await app.press("End failed");
  expect(app.shows("label:Retry")).toBe(true);
  await app.press("label:Retry");
  expect(app.texts()).toContain("Retried: 2");
});

test("an insert leaves a trace in the steps", async () => {
  const app = await open("./fixtures/live-reply.tsx", {
    reducedMotion: true,
    width: 1440,
    height: 900,
  });
  expect(app.shows("— Received your insert —")).toBe(true);
  expect(app.shows("Also check the key.")).toBe(false);
});

test("a reply that only writes is a step while it writes, and a plain message once over", async () => {
  const app = await open("./fixtures/live-reply.tsx", {
    reducedMotion: true,
    width: 1440,
    height: 900,
  });
  await app.press("Start waiting");
  expect(app.shows("id:process-status")).toBe(true);
  expect(app.shows("Working…")).toBe(true);
  await app.press("Write without tools");
  expect(app.shows("id:process-status")).toBe(true);
  expect(app.shows("Process · 1 step")).toBe(true);
  expect(app.shows("Nothing to look up: the answer is 42.")).toBe(true);
  expect(app.shows("id:reply-answer")).toBe(false);
  expect(app.enabled("Stop")).toBe(true);
  await app.press("Finish");
  // Over: no steps and no process row, its words alone.
  expect(app.shows("id:process-status")).toBe(false);
  expect(app.shows("label:Thinking process")).toBe(false);
  expect(app.shows("id:reply-answer")).toBe(true);
  expect(app.count("text:Nothing to look up: the answer is 42.")).toBe(1);
});

test("words written before a call stay where they are when the call comes", async () => {
  const app = await open("./fixtures/live-reply.tsx", {
    reducedMotion: true,
    width: 1440,
    height: 900,
  });
  await app.press("Write a note");
  expect(app.shows("id:process-status")).toBe(true);
  expect(app.shows("Process · 1 step")).toBe(true);
  expect(app.shows(note)).toBe(true);
  expect(app.shows("id:reply-answer")).toBe(false);

  await app.press("Call after the note");
  expect(app.shows("Process · 3 steps")).toBe(true);
  expect(app.count(`text:${note}`)).toBe(1);
  expect(app.count(`text:${answer}`)).toBe(1);
  expect(app.shows("id:reply-answer")).toBe(false);
});

test("a reply stopped while it writes keeps the words it wrote as its answer", async () => {
  const app = await open("./fixtures/live-reply.tsx", {
    reducedMotion: true,
    width: 1440,
    height: 900,
  });
  await app.press("Write without tools");
  await app.press("End stopped mid-words");
  expect(app.shows("id:process-status")).toBe(false);
  expect(app.shows("label:Thinking process")).toBe(false);
  expect(app.shows("id:reply-answer")).toBe(true);
  expect(app.shows("Nothing to look up")).toBe(true);
  expect(app.texts().some((text) => text.includes("Stopped"))).toBe(true);
});

for (const [ending, status] of [
  ["End stopped", "Stopped"],
  ["End failed", "The run failed."],
] as const)
  test(`a reply that ends on a call says how it ended, and takes no words for an answer (${ending})`, async () => {
    const app = await open("./fixtures/live-reply.tsx", {
      reducedMotion: true,
      width: 1440,
      height: 900,
    });
    await app.press(ending);
    expect(app.shows("id:process-status")).toBe(false);
    expect(app.shows("label:Thinking process")).toBe(true);
    expect(app.shows("Thinking process · 3 steps")).toBe(true);
    expect(app.texts().some((text) => text.includes(status))).toBe(true);
    expect(app.shows("id:reply-answer")).toBe(false);
    expect(app.shows(note)).toBe(false);
  });

/** The run panel a task's "View process" opens, here opened from a reply. */
const panel = "label:Ada process";

for (const [width, height] of [
  [1440, 900],
  [1024, 768],
  [390, 844],
] as const) {
  test(`"View more" opens the reply's run in the run panel, live, not in place (${width}px)`, async () => {
    // On a manual clock the run writes on (the fixture's 500 ms timer) only when the test moves the
    // clock, not when a slow machine takes its time between two steps.
    const app = await open("./fixtures/live-reply.tsx", {
      reducedMotion: true,
      width,
      height,
      clock: {},
    });
    expect(app.shows(panel)).toBe(false);
    await app.press("Write more");
    await app.press("label:View more");
    expect(app.shows(panel)).toBe(true);
    // The reply under it is as it was: nothing opened in place.
    expect(app.shows("Process · 4 steps")).toBe(true);
    // The panel's timing strip and the whole process.
    expect(app.shows("label:Generation")).toBe(true);
    expect(app.count(`text:${note}`)).toBe(2);
    expect(app.texts().some((text) => text.includes("config.json"))).toBe(true);
    // What the run writes next comes into the open panel and streams live.
    expect(app.shows("Checking the key next.")).toBe(false);
    await app.clock!.runFor(500);
    expect(app.count("text:Checking the key next.")).toBe(2);
  });

  test(`a finished reply, and one drawn from its saved row, open the same panel (${width}px)`, async () => {
    const app = await open("./fixtures/live-reply.tsx", {
      reducedMotion: true,
      width,
      height,
    });
    await app.press("Finish");
    await app.press("label:Thinking process");
    await app.press("label:View more");
    expect(app.shows(panel)).toBe(true);
    // Its process and its answer, timed from the session.
    expect(app.shows("label:Generation")).toBe(true);
    expect(app.shows(note)).toBe(true);
    expect(app.count(`text:${answer}`)).toBe(2);
    // A run's next briefing is not this reply's.
    expect(app.shows("Checking the key next.")).toBe(false);

    await app.press(width < 600 ? "label:Back" : "label:Close");
    // The panel goes out before it is gone.
    await app.waitUntil(() => !app.shows(panel));
    await app.press("Reload");
    // The steps stay unfolded, as the reader left them.
    await app.press("label:View more");
    expect(app.shows(panel)).toBe(true);
    // No session in view: what the row kept, without a timing strip.
    expect(app.shows("label:Generation")).toBe(false);
    expect(app.shows(note)).toBe(true);
    expect(app.count(`text:${answer}`)).toBe(2);
  });
}

test("an insert leaves a trace in the steps, and is not lost in the panel", async () => {
  const app = await open("./fixtures/live-reply.tsx", {
    reducedMotion: true,
    width: 1440,
    height: 900,
  });
  await app.press("label:View more");
  // The run panel draws what the user inserted as it was written.
  expect(app.shows("Also check the key.")).toBe(true);
});

for (const width of [1440, 1024, 390]) {
  test(`Stop stops the reply, also with its steps folded (${width}px)`, async () => {
    const app = await open("./fixtures/live-reply.tsx", {
      reducedMotion: true,
      width,
      height: 900,
      platform: width < 600 ? "ios" : "macos",
    });
    expect(app.shows("label:Stop")).toBe(true);
    // Folded to one line, the reply keeps its Stop.
    await app.press("label:Thinking process");
    expect(app.shows("label:Stop")).toBe(true);
    await app.press("label:Stop");
    expect(app.texts()).toContain(
      'conversations.stop {"conversationId":"group","messageId":"ada-1"}',
    );
  });
}
