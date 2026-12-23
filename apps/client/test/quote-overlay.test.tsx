import type { MessageView } from "@eta/client-contracts";
import type { ViewRef } from "nsh";
import { expect, open, test } from "nsh/test";
import { createQuoteSelection } from "../src/pages/chat/quote-selection";

const fixture = "./fixtures/quote-overlay.tsx";

const message = (id = "m1", conversationId = "c1"): MessageView => ({
  id,
  conversationId,
  seq: 1,
  kind: "message",
  author: "agent",
  agentId: "Ada",
  text: "Selected phrase",
  thinking: "",
  status: "done",
  revision: 1,
  mentions: [],
  rootMessageId: null,
  replyToId: null,
  data: {},
  createdAt: 0,
  updatedAt: 0,
});

const bounds = {
  origin: { x: 20, y: 40 },
  size: { width: 120, height: 24 },
};

const selectionEvent = (text: string) => ({
  text,
  start: 0,
  dragging: false,
  pageBounds: text ? bounds : undefined,
  read: () => text,
});

const dummyRef = {} as ViewRef;

test("controller clears on scroll, defers a click outside, and ignores unrelated empty selections", async () => {
  const controller = createQuoteSelection({
    phone: () => false,
    onQuote: () => {},
  });
  const reply = message("m1");
  const other = message("m2");

  controller.select(reply, selectionEvent("Selected phrase"), dummyRef);
  controller.select(other, selectionEvent(""), dummyRef);
  expect(controller.current()?.message.id).toBe("m1");

  // Scroll while pressing cancels press state and clears selection.
  controller.pressStart();
  controller.select(reply, selectionEvent(""), dummyRef);
  controller.dismiss();
  expect(controller.current()).toBeUndefined();

  // Click outside (no pressStart on Quote): the button survives the turn the
  // selection collapses, then drops. A desktop mouse-down clears the selection
  // before the Quote button's own press.
  controller.select(reply, selectionEvent("Selected phrase"), dummyRef);
  controller.select(reply, selectionEvent(""), dummyRef);
  expect(controller.current()?.message.id).toBe("m1");
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(controller.current()).toBeUndefined();
});

test("controller quotes when the selection collapses before the button's press", () => {
  let quoted = "";
  const controller = createQuoteSelection({
    phone: () => false,
    onQuote: (_conversationId, text) => {
      quoted = text;
    },
  });
  const reply = message();
  controller.select(reply, selectionEvent("Selected phrase"), dummyRef);
  // Native order: mouse-down outside the text clears the selection, then the
  // button (still mounted) receives the press and the click.
  controller.select(reply, selectionEvent(""), dummyRef);
  controller.pressStart();
  controller.quote();
  expect(quoted).toBe("Selected phrase");
  expect(controller.current()).toBeUndefined();
});

test("controller suppresses Quote overlay on phones", () => {
  const controller = createQuoteSelection({
    phone: () => true,
    onQuote: () => {},
  });
  controller.select(message(), selectionEvent("Selected phrase"), dummyRef);
  expect(controller.current()).toBeUndefined();
});

test("UI: Quote overlay stays alive through >=100ms hold when pointer-down clears selection and quotes on release", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 900,
    height: 700,
    locale: "en-US",
  });

  await app.press("label:Select reply");
  await app.waitFor("label:Quote");

  // 120ms hold while the async 10ms selection-clear fires mid-hold: Quote remains mounted.
  await app.dragAndHold("label:Quote", { x: 0, y: 0 }, { hold: 120 });
  await app.wait(20);
  expect(app.shows("label:Quote")).toBe(true);
  await app.drop();
  await app.waitFor("text:quoted:Quoted reply line");
  expect(app.shows("text:count:1")).toBe(true);
  await app.waitUntil(() => !app.shows("label:Quote"));
});

test("UI: Quote quotes when timers run between the events of its release", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 900,
    height: 700,
    locale: "en-US",
  });

  await app.press("label:Slow release");
  await app.press("label:Select reply");
  await app.waitFor("label:Quote");
  await app.dragAndHold("label:Quote", { x: 0, y: 0 }, { hold: 120 });
  await app.drop();
  await app.waitFor("text:quoted:Quoted reply line");
  expect(app.shows("text:count:1")).toBe(true);
  expect(app.shows("label:Quote")).toBe(false);
});

test("UI: dragging off Quote dismisses the orphaned button without quoting", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 900,
    height: 700,
    locale: "en-US",
  });

  await app.press("label:Select reply");
  await app.waitFor("label:Quote");
  await app.drag("label:Quote", { x: 180, y: 0 }, { hold: 120 });
  await app.waitUntil(() => !app.shows("label:Quote"));
  expect(app.shows("text:count:0")).toBe(true);
});

test("UI: a selection cleared before pressStart still quotes from the mounted button", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 900,
    height: 700,
    locale: "en-US",
  });

  await app.press("label:Select reply");
  await app.waitFor("label:Quote");
  // The next pointer-down empties the selection before pressStart. Arming
  // itself does not clear, so the button is still mounted.
  await app.press("label:Desktop order");
  expect(app.shows("label:Quote")).toBe(true);
  await app.press("id:outside-area");
  await app.waitUntil(() => !app.shows("label:Quote"));
  expect(app.shows("text:count:0")).toBe(true);

  await app.press("label:Select reply");
  await app.waitFor("label:Quote");
  await app.press("label:Desktop order");
  expect(app.shows("label:Quote")).toBe(true);
  await app.press("label:Quote");
  await app.waitFor("text:quoted:Quoted reply line");
  expect(app.shows("text:count:1")).toBe(true);
  expect(app.shows("text:phase:button-up")).toBe(true);
});

test("UI: scrolling the list and clicking outside dismiss the Quote overlay", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 900,
    height: 700,
    locale: "en-US",
  });

  // Scroll dismisses Quote.
  await app.press("label:Select reply");
  await app.waitFor("label:Quote");
  await app.scroll("id:timeline-list", 120);
  await app.waitUntil(() => !app.shows("label:Quote"));

  // Click outside triggers async empty selection without pressStart, dismissing immediately.
  await app.press("label:Select reply");
  await app.waitFor("label:Quote");
  await app.press("id:outside-area");
  await app.waitUntil(() => !app.shows("label:Quote"));
  expect(app.shows("text:count:0")).toBe(true);
});
