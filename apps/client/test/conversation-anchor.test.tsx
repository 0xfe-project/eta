import type { OpenOptions } from "nsh/test";
import { expect, open, test } from "nsh/test";
import { space } from "../src/components/tokens";

// A conversation opened on a message (`anchor`): a row already on the timeline is brought to the
// middle without a request; one that is not is loaded around its seq, and the list then shows that
// page alone (detached from the latest rows) until a page reaches the latest rows again. The row
// brought to the middle is lit for a moment. The fixture's buttons open seq 185 (on the timeline),
// 100 (off it), 130. While detached, `Load later` is the list's last row and `Jump to latest` floats
// over the bottom of the list; `Load earlier` is the list's first row.

const fixture = "./fixtures/conversation-anchor.tsx";
const openAt = (
  scenario = "ok",
  layout = "desktop",
  width = 1440,
  options: Pick<OpenOptions, "clock"> = {},
) =>
  open(fixture, {
    width,
    height: 900,
    locale: "en-US",
    platform: "web",
    urlScheme: `eta://fixture/${layout}/${scenario}`,
    ...options,
  });
type App = Awaited<ReturnType<typeof openAt>>;

const list = "id:conversation-messages";
const row = (seq: number) => `id:message-m${seq}`;
const laterButton = "label:Load later messages…";
const earlierButton = "label:Load earlier messages…";

const middle = (box: { y: number; height: number }) => box.y + box.height / 2;
const centred = (app: App, seq: number) => {
  const item = app.layout(row(seq));
  const area = app.layout(list);
  return (
    item !== null &&
    area !== null &&
    Math.abs(middle(item) - middle(area)) <= area.height * 0.15
  );
};
const background = (app: App, seq: number) =>
  app.viewStyle(row(seq))?.backgroundColor;
const inUpperHalf = (app: App, seq: number) => {
  const item = app.layout(row(seq));
  const area = app.layout(list);
  return (
    item !== null &&
    area !== null &&
    item.y >= area.y &&
    item.y < area.y + area.height / 2
  );
};
const inLowerHalf = (app: App, seq: number) => {
  const item = app.layout(row(seq));
  const area = app.layout(list);
  return (
    item !== null &&
    area !== null &&
    item.y + item.height > area.y + area.height / 2 &&
    item.y + item.height <= area.y + area.height
  );
};
const lastRequest = (app: App) => {
  const shown = app.texts().find((text) => text.startsWith("last: "));
  return shown ? JSON.parse(shown.slice("last: ".length)) : undefined;
};
const jump = "label:Jump to latest";
const inside = (app: App, selector: string) => {
  const item = app.layout(selector);
  const area = app.layout(list);
  return (
    item !== null &&
    area !== null &&
    item.y >= area.y &&
    item.y + item.height <= area.y + area.height
  );
};
const clear = (color: unknown) =>
  color === undefined ||
  color === "transparent" ||
  (typeof color === "string" && /^#[0-9a-f]{6}00$/i.test(color));

test("without an anchor the latest rows show, nothing is requested, and no later button shows", async () => {
  const app = await openAt();
  await app.waitFor("text:Reply number 200.");
  expect(app.shows("text:requests: 0")).toBe(true);
  expect(app.shows(laterButton)).toBe(false);
});

test("a message the timeline shows is brought to the middle and lit, with no request", async () => {
  const app = await openAt();
  await app.waitFor("text:Reply number 200.");
  await app.press("label:Open 185");
  await app.waitUntil(() => centred(app, 185));
  expect(app.shows("text:requests: 0")).toBe(true);
  expect(background(app, 185)).not.toBe(background(app, 184));
});

test("a message off the timeline is loaded around its seq, and the list shows that page alone, centred and lit", async () => {
  const app = await openAt();
  await app.waitFor("text:Reply number 200.");
  await app.press("label:Open 100");
  await app.waitFor("text:Reply number 100.");
  expect(lastRequest(app)).toEqual({ conversationId: "group", aroundSeq: 100 });
  expect(app.shows("text:requests: 1")).toBe(true);
  expect(app.shows("text:Prompt number 191.")).toBe(false);
  expect(app.shows("text:Reply number 200.")).toBe(false);
  await app.waitUntil(() => centred(app, 100));
  expect(background(app, 100)).not.toBe(background(app, 99));
  expect(inside(app, laterButton)).toBe(false);
});

test("the lit row goes back to plain after a moment", async () => {
  const app = await openAt();
  await app.press("label:Open 100");
  await app.waitFor("text:Reply number 100.");
  await app.waitUntil(() => centred(app, 100));
  await app.wait(1500);
  expect(background(app, 100)).toBe(background(app, 99));
});

test("when the page leaves the seq out, the first row after it is the one scrolled to, unlit", async () => {
  const app = await openAt("gap");
  await app.press("label:Open 100");
  await app.waitFor("text:Prompt number 101.");
  await app.waitUntil(() => inUpperHalf(app, 101));
  expect(background(app, 101)).toBe(background(app, 102));
});

test("when the page holds only rows before the seq, the last of them is the one scrolled to, unlit", async () => {
  const app = await openAt("gap-before");
  await app.press("label:Open 100");
  await app.waitFor("text:Prompt number 99.");
  await app.waitUntil(() => inLowerHalf(app, 99));
  expect(background(app, 99)).toBe(background(app, 98));
});

test("a failed request leaves the list where it was, and the same seq can be asked again", async () => {
  const app = await openAt("fail-once");
  await app.waitFor("text:Reply number 200.");
  await app.press("label:Open 100");
  await app.waitFor("text:requests: 1");
  expect(app.shows("text:Reply number 100.")).toBe(false);
  expect(app.shows("text:Reply number 200.")).toBe(true);
  await app.press("label:Open 100");
  await app.waitFor("text:Reply number 100.");
  expect(app.shows("text:requests: 2")).toBe(true);
});

test("the same seq asked again while the list is away from it brings it back, with no request", async () => {
  const app = await openAt();
  await app.press("label:Open 100");
  await app.waitUntil(() => centred(app, 100));
  await app.press(earlierButton);
  await app.waitFor("text:requests: 2");
  await app.press("label:Open 100");
  await app.waitUntil(() => centred(app, 100));
  expect(app.shows("text:requests: 2")).toBe(true);
  expect(lastRequest(app)).toEqual({ conversationId: "group", beforeSeq: 96 });
});

test("another seq asked while detached loads its own page in place of the first", async () => {
  const app = await openAt();
  await app.press("label:Open 100");
  await app.waitFor("text:Reply number 100.");
  await app.press("label:Open 130");
  await app.waitFor("text:Reply number 130.");
  expect(lastRequest(app)).toEqual({ conversationId: "group", aroundSeq: 130 });
  expect(app.shows("text:Reply number 100.")).toBe(false);
  await app.waitUntil(() => centred(app, 130));
});

test("a seq answered after the list went back to the latest rows does not take the list away from them", async () => {
  const app = await openAt();
  await app.press("label:Open 100");
  await app.waitUntil(() => centred(app, 100));
  await app.press("label:Hold answers");
  await app.press("label:Open 130");
  await app.waitFor("text:requests: 2");
  await app.press(jump);
  await app.waitUntil(() => inside(app, row(200)));
  await app.press("label:Release answers");
  await app.wait(300);
  expect(app.shows(jump)).toBe(false);
  expect(app.shows("text:Reply number 200.")).toBe(true);
  expect(app.shows("text:Reply number 130.")).toBe(false);
});

test("an earlier page answered after the list went back to the latest rows does not take the list away from them", async () => {
  const app = await openAt();
  await app.press("label:Open 100");
  await app.waitUntil(() => centred(app, 100));
  await app.press("label:Hold answers");
  await app.press(earlierButton);
  await app.waitFor("text:requests: 2");
  await app.press(jump);
  await app.waitUntil(() => inside(app, row(200)));
  await app.press("label:Release answers");
  await app.wait(300);
  expect(app.shows(jump)).toBe(false);
  expect(app.shows("text:Reply number 200.")).toBe(true);
  expect(app.shows("text:Reply number 90.")).toBe(false);
});

test("loading earlier rows up to the first message takes Load earlier away", async () => {
  const app = await openAt();
  await app.press("label:Open 100");
  await app.waitFor("text:Reply number 100.");
  let count = 1;
  while (count < 15 && app.shows(earlierButton)) {
    await app.press(earlierButton);
    count += 1;
    await app.waitFor(`text:requests: ${count}`);
  }
  expect(lastRequest(app)).toEqual({ conversationId: "group", beforeSeq: 6 });
  expect(app.shows(earlierButton)).toBe(false);
});

test("loading earlier rows of a detached list puts them in front of it", async () => {
  const app = await openAt();
  await app.press("label:Open 100");
  await app.waitFor("text:Reply number 100.");
  await app.press(earlierButton);
  await app.waitFor("text:requests: 2");
  expect(lastRequest(app)).toEqual({ conversationId: "group", beforeSeq: 96 });
  await app.scroll(list, -600);
  await app.waitFor("text:Reply number 90.");
  expect(app.shows("text:Reply number 100.")).toBe(true);
});

test("a later page answered after the list went back to the latest rows does not take the list away from them", async () => {
  const app = await openAt();
  await app.press("label:Open 100");
  await app.waitUntil(() => centred(app, 100));
  await app.scroll(list, 3000);
  await app.waitUntil(() => app.shows(laterButton));
  await app.press("label:Hold answers");
  await app.press(laterButton);
  await app.waitFor("text:requests: 2");
  await app.press(jump);
  await app.waitUntil(() => inside(app, row(200)));
  await app.press("label:Release answers");
  await app.wait(300);
  expect(app.shows(jump)).toBe(false);
  expect(app.shows("text:Reply number 200.")).toBe(true);
  expect(app.shows("text:Reply number 110.")).toBe(false);
});

test("loading later rows goes behind the list, and when a page reaches the latest rows they join without the list moving", async () => {
  const app = await openAt("ok", "desktop", 1440, { clock: {} });
  await app.press("label:Open 100");
  await app.waitUntil(() => centred(app, 100));
  let count = 1;
  let end = 105;
  await app.scroll(list, 3000);
  while (count < 12 && app.shows(laterButton)) {
    count += 1;
    const edge = row(end - 5);
    const before = app.layout(edge)!.y;
    await app.press(laterButton);
    await app.waitFor(`text:requests: ${count}`);
    await app.wait(300);
    expect(Math.abs(app.layout(edge)!.y - before)).toBeLessThan(2);
    end += 10;
    await app.scroll(list, 3000);
  }
  expect(app.shows(laterButton)).toBe(false);
  expect(app.shows(jump)).toBe(false);
  await app.scroll(list, 3000);
  await app.waitFor("text:Reply number 200.");
  expect(lastRequest(app)).toEqual({ conversationId: "group", afterSeq: 155 });
  expect(app.shows("text:requests: 7")).toBe(true);
});

test("while detached, Load later is the list's last row, not a fixed bar under it", async () => {
  const app = await openAt();
  await app.press("label:Open 100");
  await app.waitUntil(() => centred(app, 100));
  await app.scroll(list, 3000);
  await app.waitUntil(() => app.shows(laterButton));
  const offset = () => app.layout(laterButton)!.y - app.layout(row(105))!.y;
  const atEnd = offset();
  await app.scroll(list, -200);
  expect(Math.abs(offset() - atEnd)).toBeLessThan(1);
  await app.scroll(list, 200);
  await app.press(laterButton);
  await app.waitFor("text:requests: 2");
  expect(lastRequest(app)).toEqual({ conversationId: "group", afterSeq: 105 });
});

test("while detached, Jump to latest floats over the bottom of the list and stays put when the rows scroll", async () => {
  const app = await openAt();
  await app.press("label:Open 100");
  await app.waitUntil(() => centred(app, 100));
  expect(app.shows(jump)).toBe(true);
  const area = app.layout(list)!;
  const button = app.layout(jump)!;
  expect(
    Math.abs(button.x + button.width / 2 - (area.x + area.width / 2)),
  ).toBeLessThanOrEqual(1);
  expect(button.y + button.height).toBeLessThanOrEqual(area.y + area.height);
  expect(button.y).toBeGreaterThan(area.y + area.height * 0.75);
  await app.scroll(list, -300);
  expect(app.layout(jump)!.y).toBe(button.y);
});

test("while detached, at the end of the list Load later sits above Jump to latest, with the list's gap between them", async () => {
  const app = await openAt();
  await app.press("label:Open 100");
  await app.waitUntil(() => centred(app, 100));
  await app.scroll(list, 3000);
  await app.waitUntil(() => app.shows(laterButton) && app.shows(jump));
  const later = app.layout(laterButton)!;
  const button = app.layout(jump)!;
  expect(inside(app, laterButton)).toBe(true);
  expect(later.y + later.height + space[12]).toBeLessThanOrEqual(button.y);
});

test("Jump to latest returns to the latest rows, the latest one at the end, with no request", async () => {
  const app = await openAt();
  await app.press("label:Open 100");
  await app.waitUntil(() => centred(app, 100));
  await app.press(jump);
  await app.waitUntil(() => inside(app, row(200)));
  expect(app.shows(jump)).toBe(false);
  expect(app.shows(laterButton)).toBe(false);
  expect(app.shows("text:Reply number 100.")).toBe(false);
  expect(app.shows("text:requests: 1")).toBe(true);
});

test("on a phone Jump to latest returns to the latest rows the same way", async () => {
  const app = await openAt("ok", "phone", 390);
  await app.press("label:Open 100");
  await app.waitUntil(() => centred(app, 100));
  await app.press(jump);
  await app.waitUntil(() => inside(app, row(200)));
  expect(app.shows(jump)).toBe(false);
});

test("without an anchor neither Load later nor Jump to latest shows", async () => {
  const app = await openAt();
  await app.waitFor("text:Reply number 200.");
  expect(app.shows(jump)).toBe(false);
  expect(app.shows(laterButton)).toBe(false);
});

test("Jump to latest is a button with its own name", async () => {
  const app = await openAt();
  await app.press("label:Open 100");
  await app.waitUntil(() => centred(app, 100));
  expect(app.accessibility(jump)?.role).toBe("button");
});

test("a row that is not lit paints no ground of its own", async () => {
  const app = await openAt();
  await app.waitFor("text:Reply number 200.");
  expect(clear(background(app, 200))).toBe(true);
  expect(clear(background(app, 199))).toBe(true);
});

test("without an anchor the last row keeps the same gap to the bottom of the list", async () => {
  const app = await openAt();
  await app.waitFor("text:Reply number 200.");
  await app.scroll(list, 3000);
  const area = app.layout(list)!;
  const last = app.layout(row(200))!;
  expect(area.y + area.height - (last.y + last.height)).toBe(space[12]);
});

test("a message the host adds while the list is detached neither shows nor moves it", async () => {
  const app = await openAt();
  await app.press("label:Open 100");
  await app.waitUntil(() => centred(app, 100));
  await app.press("label:Add message");
  await app.wait(300);
  expect(app.shows("text:Prompt number 201.")).toBe(false);
  expect(centred(app, 100)).toBe(true);
});

test("a message the user sends while detached brings the latest rows back, the message at their end", async () => {
  const app = await openAt();
  await app.press("label:Open 100");
  await app.waitFor("text:Reply number 100.");
  await app.type("id:eta-editor", "hello there");
  await app.keyboard.press("enter");
  await app.waitFor("text:Sent hello there");
  await app.waitFor("text:hello there");
  expect(app.shows("text:Reply number 100.")).toBe(false);
  expect(app.shows("text:requests: 1")).toBe(true);
});

test("switching to another conversation and back shows the latest rows, not the detached page", async () => {
  const app = await openAt();
  await app.press("label:Open 100");
  await app.waitFor("text:Reply number 100.");
  await app.press("label:Switch conversation");
  await app.waitFor("text:Showing other");
  await app.press("label:Switch conversation");
  await app.waitFor("text:Showing group");
  await app.waitFor("text:Reply number 200.");
  expect(app.shows("text:Reply number 100.")).toBe(false);
  expect(app.shows("text:requests: 1")).toBe(true);
});

test("the read mark follows the latest rows only, not the page loaded around a seq", async () => {
  const app = await openAt();
  await app.waitFor("text:read: 200");
  await app.press("label:Open 100");
  await app.waitFor("text:Reply number 100.");
  await app.wait(300);
  expect(app.shows("text:read: 200")).toBe(true);
});

test("on a phone a message off the timeline is loaded, centred and lit the same way", async () => {
  const app = await openAt("ok", "phone", 390);
  await app.press("label:Open 100");
  await app.waitFor("text:Reply number 100.");
  await app.waitUntil(() => centred(app, 100));
  expect(background(app, 100)).not.toBe(background(app, 99));
});

test("on a tablet a message off the timeline is loaded, centred and lit the same way", async () => {
  const app = await openAt("ok", "tablet", 1024);
  await app.press("label:Open 100");
  await app.waitFor("text:Reply number 100.");
  await app.waitUntil(() => centred(app, 100));
  expect(background(app, 100)).not.toBe(background(app, 99));
});
