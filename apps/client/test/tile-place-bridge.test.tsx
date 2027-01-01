import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/tile-place-bridge.tsx";

/** The column menu's bridge on its own: `columns` columns, this column the one at `at`. */
async function openBridge(columns: number, at = 0) {
  const app = await open(fixture, {
    width: 400,
    height: 200,
    locale: "en-US",
    reducedMotion: true,
    platform: "web",
    modules: {
      nsh: {
        "UrlScheme.url": `http://example.invalid/?columns=${columns}&at=${at}`,
        "UrlScheme.setUrl": () => {},
      },
    },
  });
  await app.waitFor("id:next-chat-tile-place-handle");
  await app.wait(150);
  return app;
}

type App = Awaited<ReturnType<typeof openBridge>>;

/** Where a view of the bridge is, from the control's left edge. */
function at(app: App, testID: string) {
  const box = app.layout("id:next-chat-tile-place")!;
  const view = app.layout(`id:${testID}`)!;
  return { ...view, x: view.x - box.x };
}

test("the deck keeps the menu's width whatever the columns: nodes to a room apart, then longer and scrolled within it", async () => {
  // Six: the nodes share the deck, none closer than their room, nothing to scroll.
  const six = await openBridge(6);
  expect(six.layout("id:next-chat-tile-place")!.width).toBe(152);
  const first = at(six, "next-chat-tile-place-node-1");
  const last = at(six, "next-chat-tile-place-node-6");
  expect(first.x).toBe(0);
  expect(last.x + last.width).toBe(152);
  expect(
    at(six, "next-chat-tile-place-node-6").x -
      at(six, "next-chat-tile-place-node-5").x,
  ).toBeGreaterThan(24);
  expect(six.shows("id:next-chat-tile-place-fade-right")).toBe(false);
  expect(six.shows("id:next-chat-tile-place-fade-left")).toBe(false);
  six.dispose();

  // Twelve: the deck is as long as the nodes need (a room each) and shows in the same width.
  const app = await openBridge(12);
  expect(app.layout("id:next-chat-tile-place")!.width).toBe(152);
  expect(
    at(app, "next-chat-tile-place-node-3").x -
      at(app, "next-chat-tile-place-node-2").x,
  ).toBe(24);
  expect(at(app, "next-chat-tile-place-node-12").x).toBe(260);
  expect(at(app, "next-chat-tile-place-node-12").clipped).toBe(true);
  expect(app.shows("id:next-chat-tile-place-fade-right")).toBe(true);
  expect(app.shows("id:next-chat-tile-place-fade-left")).toBe(false);
  // The handle over this column's node, the first.
  expect(at(app, "next-chat-tile-place-handle").x).toBe(0);
  app.dispose();
});

test("a node pressed moves the column and the deck follows the handle; the deck dragged scrolls without a move", async () => {
  const app = await openBridge(12);
  /** What the fixture says below the bridge: the order, and the control's calls. */
  const shown = (line: string) =>
    app
      .texts()
      .find((text) => text.startsWith(line))!
      .slice(line.length);
  const orderText = () => shown("order: ");

  // The last node wholly in view (the handle keeps a fade's width from an edge with more beyond).
  await app.press("id:next-chat-tile-place-node-7");
  await app.waitUntil(() => orderText().startsWith("c2 c3 c4 c5 c6 c7 *c1 c8"));
  expect(shown("calls: ")).toBe("move:6");
  // The deck scrolled after the handle: there is more before it now.
  expect(app.shows("id:next-chat-tile-place-fade-left")).toBe(true);
  await app.wait(600);
  const handle = at(app, "next-chat-tile-place-handle");
  expect(handle.x).toBeGreaterThanOrEqual(16);
  expect(handle.x + 16).toBeLessThanOrEqual(152 - 16 + 1);

  // The handle carried three nodes on: the deck goes after it, to its last node.
  await app.drag("id:next-chat-tile-place-handle", { x: 72 });
  await app.waitUntil(() =>
    orderText().startsWith("c2 c3 c4 c5 c6 c7 c8 c9 c10 *c1 c11"),
  );
  // Carried node by node (7, 8, 9), then let go.
  expect(shown("calls: ")).toMatch(/^move:6,start,(at:\d+,)*at:9,end$/);
  expect(app.shows("id:next-chat-tile-place-fade-right")).toBe(true);

  // The deck dragged back by a node's stretch: it scrolls, the column stays.
  const before = orderText();
  const calls = shown("calls: ");
  const visible = Array.from({ length: 12 }, (_, at_) => at_ + 1).filter(
    (node) => {
      const view = at(app, `next-chat-tile-place-node-${node}`);
      return view.x >= 0 && view.x + view.width <= 152;
    },
  );
  expect(visible.length).toBeGreaterThan(3);
  await app.drag(`id:next-chat-tile-place-node-${visible[1]}`, { x: -200 });
  await app.wait(300);
  expect(orderText()).toBe(before);
  expect(shown("calls: ")).toBe(calls);
  // At its end: the last node in view, nothing more beyond.
  const last = at(app, "next-chat-tile-place-node-12");
  expect(last.clipped).toBe(false);
  expect(last.x + last.width).toBe(152);
  expect(app.shows("id:next-chat-tile-place-fade-right")).toBe(false);
  expect(app.shows("id:next-chat-tile-place-fade-left")).toBe(true);

  // A wheel turned down over the deck scrolls it too (it is at its end: nothing more).
  await app.wheel("id:next-chat-tile-place", { y: 120 });
  await app.wheel("id:next-chat-tile-place", { y: -48 });
  await app.wait(300);
  expect(app.shows("id:next-chat-tile-place-fade-right")).toBe(true);
  expect(at(app, "next-chat-tile-place-node-12").clipped).toBe(true);
  await app.wheel("id:next-chat-tile-place", { y: 48 });
  await app.wait(300);
  expect(app.shows("id:next-chat-tile-place-fade-right")).toBe(false);
  expect(shown("calls: ")).toBe(calls);

  // The last node, pressed: the column goes to the end.
  await app.press("id:next-chat-tile-place-node-12");
  await app.waitUntil(() => orderText().endsWith("*c1"));
  expect(shown("calls: ")).toBe(`${calls},move:11`);
  app.dispose();
});

test("the bridge opens with its handle in view, wherever the column is", async () => {
  // This column the last of twelve: the deck is scrolled to its end from the start.
  const app = await openBridge(12, 11);
  await app.wait(300);
  expect(at(app, "next-chat-tile-place-node-12").clipped).toBe(false);
  expect(app.shows("id:next-chat-tile-place-fade-left")).toBe(true);
  expect(app.shows("id:next-chat-tile-place-fade-right")).toBe(false);
  app.dispose();
});
