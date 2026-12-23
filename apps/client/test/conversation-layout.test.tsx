import { expect, open, test } from "nsh/test";

// The conversation page is three blocks: the header, the message area and the
// composer. Whatever the message area holds (the loading skeleton, the empty
// note, an error or a few messages), it holds it inside, and the composer is
// its own block after it rather than part of what the timeline draws. Where
// the blocks land on screen is shown in the PR with a real browser.

const fixture = "./fixtures/conversation-layout.tsx";
const messages = "id:conversation-messages";
const composer = "id:conversation-composer";
const skeleton = "label:Loading conversation…";

const sizes = [
  ["desktop", 1440, 900],
  ["tablet", 834, 1112],
  ["phone", 390, 844],
] as const;

const states = [
  ["loading", skeleton],
  ["empty", "text:No messages yet"],
  ["short", "text:Pong."],
] as const;

for (const [name, width, height] of sizes)
  for (const [scenario, content] of states)
    test(`${scenario}: the message area holds it and the composer comes after (${name})`, async () => {
      const app = await open(fixture, {
        reducedMotion: true,
        width,
        height,
        locale: "en-US",
        urlScheme: `eta://fixture/${scenario}`,
      });
      // A skeleton is drawn only once its wait has lasted `motion.reveal`.
      if (scenario === "loading")
        await app.waitFor(`${messages} >> ${content}`);
      expect(app.shows(`${messages} >> ${content}`)).toBe(true);
      expect(app.shows(composer)).toBe(true);
      expect(app.shows(`${messages} >> ${composer}`)).toBe(false);
      expect(app.shows(`${messages} >> ${skeleton}`)).toBe(
        scenario === "loading",
      );
    });

test("the chat rail offers a jump for both the prompt and the agent reply", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1440,
    height: 900,
    locale: "en-US",
    urlScheme: "eta://fixture/long",
  });
  await app.waitFor("text:Answer 20");
  // The rail lists the last 12 of each (Prompt 1 is the 9th question, Reply 1 the 9th answer)
  // and marks the one at the top of the transcript; it opens at the end.
  const selected = (label: string) =>
    app.accessibility(`label:${label}`)?.selected === true;
  expect(app.shows("label:Prompt 13")).toBe(false);
  expect(selected("Prompt 1")).toBe(false);
  await app.press("label:Prompt 1");
  await app.waitUntil(() => selected("Prompt 1"));
  expect(selected("Reply 1")).toBe(false);
  await app.press("label:Reply 1");
  await app.waitUntil(() => selected("Reply 1"));
  expect(selected("Prompt 1")).toBe(false);
});

test("a phone that lost the host before any message shows the error in the message area", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 390,
    height: 844,
    locale: "en-US",
    urlScheme: "eta://fixture/offline",
    clock: {},
  });
  // Remains silent/loading through a brief reconnect window (2s) and reports offline after LOAD_PATIENCE_MS (15s).
  await app.clock!.runFor(2_000);
  expect(app.shows(`${messages} >> text:Can't reach the host`)).toBe(false);
  await app.clock!.runFor(13_000);
  expect(app.shows(`${messages} >> text:Can't reach the host`)).toBe(true);
  expect(app.shows(skeleton)).toBe(false);
  expect(app.shows(composer)).toBe(true);
  expect(app.shows(`${messages} >> ${composer}`)).toBe(false);
});

for (const [name, width, height] of sizes)
  test(`a queued message waits above the composer, not in the transcript, until a lane takes it (${name})`, async () => {
    const app = await open(fixture, {
      reducedMotion: true,
      width,
      height,
      locale: "en-US",
      urlScheme: "eta://fixture/held",
    });
    // Above the box, not in the conversation: neither the words nor the
    // empty reply the host queued for them, and no legacy steer-from-queue button.
    expect(app.shows(`${composer} >> label:Queued message: Queued words`)).toBe(
      true,
    );
    expect(app.shows(`${composer} >> text:Insert into this turn`)).toBe(false);
    expect(app.shows(`${messages} >> text:Queued words`)).toBe(false);
    expect(app.shows(`${messages} >> text:Queued`)).toBe(false);
    await app.press("label:Deliver");
    await app.waitFor(`${messages} >> text:Queued words`);
    expect(app.shows("label:Queued message: Queued words")).toBe(false);
  });

for (const [name, width, height] of [
  ["desktop", 1440, 900],
  ["phone", 390, 844],
] as const)
  test(`notices for Captain wait unseen, while a channel's message and the user's stay queued (${name})`, async () => {
    const app = await open(fixture, {
      reducedMotion: true,
      width,
      height,
      locale: "en-US",
      urlScheme: "eta://fixture/captain-held",
    });
    await app.waitFor(`${messages} >> text:Make a docs group`);
    expect(
      app.shows(
        `${composer} >> label:Queued message: [Telegram] Lin: is the site up?`,
      ),
    ).toBe(true);
    expect(
      app.shows(`${composer} >> label:Queued message: Also rename it`),
    ).toBe(true);
    // The outcome and the review are Captain's context: not in the queue, and
    // neither they nor the replies queued under them are in the transcript.
    const shown = app.texts().join("\n");
    expect(shown).not.toContain("Your proposed group");
    expect(shown).not.toContain("Task #9 stalled");
    expect(app.shows("text:Captain review")).toBe(false);
    expect(app.shows(`${messages} >> text:Queued`)).toBe(false);
  });

for (const [name, width, height] of [
  ["desktop", 1440, 900],
  ["phone", 390, 844],
] as const)
  test(`a message Captain sent a busy agent waits unseen and shows in the transcript once taken, while the user's stays queued (${name})`, async () => {
    const app = await open(fixture, {
      reducedMotion: true,
      width,
      height,
      locale: "en-US",
      urlScheme: "eta://fixture/captain-assigned",
    });
    await app.waitFor(`${composer} >> label:Queued message: And the readme`);
    expect(app.shows("text:Please also check the changelog")).toBe(false);
    expect(app.shows(`${messages} >> text:Queued`)).toBe(false);
    await app.press("label:Deliver");
    await app.waitFor(`${messages} >> text:Please also check the changelog`);
    expect(
      app.shows(`${composer} >> label:Queued message: And the readme`),
    ).toBe(true);
  });

for (const [name, width, height] of sizes)
  test(`inserted via the inline popover, a message renders under the target message before the reply (${name})`, async () => {
    const app = await open(fixture, {
      reducedMotion: true,
      width,
      height,
      locale: "en-US",
      urlScheme: "eta://fixture/held",
    });
    await app.press("role:button[Insert message]");
    await app.waitFor("id:insert-popover");
    await app.type("id:insert-popover >> id:eta-editor", "Clarify scope");
    await app.press("id:insert-popover >> label:Insert");
    await app.waitFor(`${messages} >> text:Clarify scope`);
    expect(app.shows('text:{"into":"m1","mode":"steer"}')).toBe(true);
    expect(app.count(`${messages} >> text:Clarify scope`)).toBe(1);
    const texts = app.texts();
    const inserted = texts.findIndex((text) =>
      /^inserted · /i.test(text.replace(/^· /, "")),
    );
    expect(inserted).toBeGreaterThan(texts.indexOf("ping"));
    expect(texts.indexOf("Clarify scope")).toBe(inserted + 1);
  });

for (const [name, width, height] of [
  ["desktop", 1440, 900],
  ["phone", 390, 844],
] as const)
  test(`Captain review card offers inline Insert and renders Inserted below the card before Captain's reply (${name})`, async () => {
    const app = await open(fixture, {
      reducedMotion: true,
      width,
      height,
      locale: "en-US",
      urlScheme: "eta://fixture/captain-review",
    });
    await app.waitFor(`${messages} >> text:Task #7 stalled`);
    expect(app.shows(`${messages} >> role:button[Insert message]`)).toBe(true);
    await app.press(`${messages} >> role:button[Insert message]`);
    await app.waitFor("id:insert-popover");
    await app.type("id:insert-popover >> id:eta-editor", "Focus on #7 first");
    await app.press("id:insert-popover >> label:Insert");
    await app.waitFor(`${messages} >> text:Focus on #7 first`);
    expect(app.shows('text:{"into":"r1","mode":"steer"}')).toBe(true);
    expect(app.count(`${messages} >> text:Focus on #7 first`)).toBe(1);
    const texts = app.texts();
    const inserted = texts.findIndex((text) =>
      /^inserted · /i.test(text.replace(/^· /, "")),
    );
    expect(inserted).toBeGreaterThan(texts.indexOf("Task #7 stalled"));
    expect(texts.indexOf("Focus on #7 first")).toBe(inserted + 1);
    expect(texts.indexOf("Working…")).toBeGreaterThan(
      texts.indexOf("Focus on #7 first"),
    );
  });

test("the desktop panel remembers both positions and never marks its button with pending work", async () => {
  const options = {
    reducedMotion: true,
    width: 1440,
    height: 900,
    locale: "en-US",
    urlScheme: "eta://fixture/pending",
  };
  const app = await open(fixture, options);
  expect(app.shows("label:Resize panel")).toBe(true);
  expect(app.shows("id:panel-attention")).toBe(false);
  await app.press("label:Hide panel");
  expect(app.shows("label:Context")).toBe(false);
  expect(app.shows("label:Resize panel")).toBe(false);
  expect(app.shows("id:panel-attention")).toBe(false);
  const folded = app.storage();
  app.dispose();

  const again = await open(fixture, {
    ...options,
    storage: folded,
  });
  await again.waitUntil(() => !again.shows("label:Resize panel"));
  await again.press("label:Show panel");
  expect(again.shows("label:Context")).toBe(true);
  const expanded = again.storage();
  expect(expanded["eta.panel.open"]).toBe("true");
  again.dispose();
  const last = await open(fixture, {
    ...options,
    urlScheme: "eta://fixture/short",
    storage: expanded,
  });
  expect(last.shows("label:Resize panel")).toBe(true);
  expect(last.shows("id:panel-attention")).toBe(false);
});

for (const [name, width, height] of [
  ["tablet", 834, 1112],
  ["phone", 390, 844],
] as const)
  test(`the ${name} panel button still marks pending work, since its panel is in a drawer`, async () => {
    const app = await open(fixture, {
      reducedMotion: true,
      width,
      height,
      locale: "en-US",
      urlScheme: "eta://fixture/pending",
    });
    expect(app.shows("label:Panel")).toBe(true);
    expect(app.shows("id:panel-attention")).toBe(true);
  });

test("a phone Captain conversation does not render the Panel button", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 390,
    height: 844,
    locale: "en-US",
    urlScheme: "eta://fixture/captain-held",
  });
  expect(app.shows("label:Panel")).toBe(false);
});

for (const width of [834, 390] as const)
  test(`the ${width}px chat keeps its own panel entry`, async () => {
    const app = await open(fixture, {
      reducedMotion: true,
      width,
      height: 900,
      locale: "en-US",
      storage: { "eta.panel.open": "false" },
    });
    await app.press("label:Panel");
    expect(app.shows("label:Context")).toBe(true);
    expect(app.shows("label:Close")).toBe(true);
    expect(app.shows("label:Conversation info")).toBe(false);
    expect(app.shows("label:Resize panel")).toBe(false);
    expect(app.storage()["eta.panel.open"]).toBe("false");
    await app.press("label:Close");
    await app.waitUntil(() => !app.shows("label:Context"));
  });

for (const width of [390, 360] as const)
  test(`phone drawer at ${width}px keeps all 6 tabs and CloseButton unclipped, and task navigation closes the drawer`, async () => {
    const app = await open(fixture, {
      reducedMotion: true,
      width,
      height: 844,
      locale: "en-US",
      urlScheme: "eta://fixture/phone-panel",
    });
    expect(app.shows("label:Panel")).toBe(true);
    expect(app.shows("id:panel-attention")).toBe(true);
    await app.press("label:Panel");
    await app.waitFor("label:Context");

    const tabs = [
      "Context",
      "Tasks",
      "Pending",
      "Artifacts",
      "Files",
      "Terminal",
    ] as const;
    for (const tabName of tabs) {
      await app.press(`role:button[${tabName}]`);
      const closeBox = app.layout("label:Close");
      expect(closeBox).not.toBeNull();
      expect(closeBox!.width).toBeGreaterThanOrEqual(24);
      expect(closeBox!.x).toBeGreaterThanOrEqual(0);
      expect(closeBox!.x + closeBox!.width).toBeLessThanOrEqual(width);
      for (const tab of tabs) {
        const tabBox = app.layout(`role:button[${tab}]`);
        expect(tabBox).not.toBeNull();
        expect(tabBox!.x + tabBox!.width).toBeLessThanOrEqual(closeBox!.x);
      }
    }

    await app.press("label:Context");
    await app.press("label:Ship drawer");
    await app.waitUntil(() => !app.shows("label:Close"));
    expect(app.shows("text:opened-task:t1")).toBe(true);

    // Re-opening the drawer while taskId is set shows tabs without double-mounting PanelTask.
    await app.press("label:Panel");
    await app.waitFor("label:Context");
    expect(app.accessibility("label:Context")?.selected).toBe(true);
  });

test("the transcript follows replies at the bottom and holds its place when scrolled up", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1440,
    height: 900,
    locale: "en-US",
    platform: "web",
    urlScheme: "eta://fixture/follow-reply",
    clock: {},
  });
  const reply = "id:process-window";
  const bottomGap = () => {
    const viewport = app.layout(messages)!;
    const window = app.layout(reply);
    return window
      ? viewport.y + viewport.height - window.y - window.height
      : null;
  };

  await app.waitFor("text:Answer 20");
  await app.press("label:Start reply");
  await app.waitFor("text:Reply begins.");
  await app.waitUntil(() => {
    const nextGap = bottomGap();
    return nextGap !== null && nextGap >= 0;
  });
  const gap = bottomGap()!;
  expect(gap).toBeGreaterThanOrEqual(0);

  async function streamAtBottom() {
    const before = app.layout(reply)!.height;
    await app.press("label:Stream more");
    await app.waitUntil(() => {
      const nextGap = bottomGap();
      return (
        app.layout(reply)!.height > before &&
        nextGap !== null &&
        Math.abs(nextGap - gap) <= 2
      );
    });
  }
  await streamAtBottom();

  const viewport = app.layout(messages)!;
  await app.scroll(messages, -viewport.height);
  expect(bottomGap() ?? -1).toBeLessThan(0);
  const anchor = app
    .texts()
    .filter((text) => text.startsWith("Answer "))
    .map((text) => `text:${text}`)
    .find((selector) => {
      const row = app.layout(selector);
      return (
        row &&
        row.y > viewport.y &&
        row.y + row.height < viewport.y + viewport.height
      );
    })!;
  const anchorY = app.layout(anchor)!.y;
  await app.press("label:Stream more");
  expect(app.layout(anchor)?.y).toBe(anchorY);
  expect(bottomGap() ?? -1).toBeLessThan(0);

  await app.scroll(messages, viewport.height + 400);
  await app.waitUntil(() => {
    const nextGap = bottomGap();
    return nextGap !== null && Math.abs(nextGap - gap) <= 2;
  });
  await streamAtBottom();
});
