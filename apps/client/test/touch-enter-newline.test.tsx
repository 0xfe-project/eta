import type { LayoutTreeNode, Platform } from "nsh/test";
import { expect, open, test } from "nsh/test";
import { isTouchIme } from "../src/shared/pointer";

const fixture = "./fixtures/touch-enter-newline.tsx";

function findByTestID(
  nodes: readonly LayoutTreeNode[],
  testID: string,
): LayoutTreeNode | undefined {
  for (const node of nodes) {
    if (node.testID === testID) return node;
    const nested = findByTestID(node.children, testID);
    if (nested) return nested;
  }
  return undefined;
}

function countByType(nodes: readonly LayoutTreeNode[], type: string): number {
  let count = 0;
  for (const node of nodes) {
    if (node.type === type) count += 1;
    count += countByType(node.children, type);
  }
  return count;
}

const mediaOf = (matches: boolean) => ({
  matchMedia: (query: string) => ({
    matches: query === "(pointer: coarse)" ? matches : false,
  }),
});

test("isTouchIme matches native mobile/HarmonyOS and coarse-pointer web only", () => {
  expect(isTouchIme({ os: "ios", desktop: false }, {})).toBe(true);
  expect(isTouchIme({ os: "android", desktop: false }, {})).toBe(true);
  // HarmonyOS reports os: "android" with desktop: false on phones/tablets and desktop: true on PCs.
  expect(isTouchIme({ os: "android", desktop: true }, {})).toBe(false);
  expect(isTouchIme({ os: "macos", desktop: true }, {})).toBe(false);
  expect(isTouchIme({ os: "windows", desktop: true }, {})).toBe(false);
  expect(isTouchIme({ os: "linux", desktop: true }, {})).toBe(false);
  expect(isTouchIme({ os: "web", desktop: true }, mediaOf(true))).toBe(true);
  expect(isTouchIme({ os: "web", desktop: true }, mediaOf(false))).toBe(false);
  expect(isTouchIme({ os: "web", desktop: true }, {})).toBe(false);
});

async function openFixture(options: {
  ui: "next" | "legacy";
  platform: Platform;
  width: number;
  height: number;
  pointer?: "coarse" | "fine";
  mode?: "chat" | "comment" | "insert";
}) {
  const app = await open(fixture, {
    platform: options.platform,
    width: options.width,
    height: options.height,
    locale: "en-US",
    reducedMotion: true,
    storage: {
      ui: options.ui,
      ...(options.pointer ? { pointer: options.pointer } : {}),
      ...(options.mode ? { mode: options.mode } : {}),
    },
  });
  return app;
}

const lastRecord = (app: Awaited<ReturnType<typeof open>>, prefix: string) => {
  const line = app.texts().find((t) => t.startsWith(prefix));
  if (!line || line === prefix) return undefined;
  const parts = line.slice(prefix.length).split("|").filter(Boolean);
  return parts.length
    ? (JSON.parse(parts[parts.length - 1]!) as {
        text?: string;
        mentions?: string[];
      })
    : undefined;
};

const touchCases = [
  { name: "ios phone", platform: "ios" as const, width: 390, height: 844 },
  { name: "ipados tablet", platform: "ios" as const, width: 1024, height: 768 },
  {
    name: "android phone",
    platform: "android" as const,
    width: 390,
    height: 844,
  },
  {
    name: "android tablet",
    platform: "android" as const,
    width: 1024,
    height: 768,
  },
  {
    name: "coarse-pointer web tablet",
    platform: "web" as const,
    width: 1024,
    height: 768,
    pointer: "coarse" as const,
  },
];

for (const ui of ["next", "legacy"] as const) {
  for (const tc of touchCases) {
    test(`${ui} on ${tc.name}: Enter inserts newline in chat, comment, and insert composers; Send and Mod-Enter still send`, async () => {
      const chatInput =
        ui === "next" ? "id:next-composer-input" : "id:eta-editor";
      const chatSend =
        ui === "next" ? "id:next-composer-send-btn" : "label:Send";
      const commentInput =
        ui === "next" ? "id:next-task-detail-comment-input" : "id:eta-editor";
      const commentSend =
        ui === "next" ? "id:next-task-detail-send-btn" : "label:Send comment";
      const insertInput =
        ui === "next" ? "id:next-insert-input" : "id:eta-editor";
      const insertSend =
        ui === "next" ? "id:next-insert-submit-btn" : "label:Insert";

      // 1. Chat composer: Enter inserts newline, Send button sends, Mod-Enter sends, hints hidden.
      const app = await openFixture({ ...tc, ui, mode: "chat" });
      await app.waitFor(chatInput);
      if (ui === "next") {
        expect(app.shows("text:↵ Send")).toBe(false);
      } else if (tc.width >= 600) {
        const composerNode = findByTestID(
          app.layoutTree(),
          "conversation-composer",
        );
        expect(composerNode).toBeDefined();
        // Only the single + attach icon renders inside the tablet composer (mobile opens a menu on press).
        expect(countByType(composerNode!.children, "image")).toBe(1);
      }

      await app.type(chatInput, "Line 1");
      await app.keyboard.press("enter");
      await app.type(chatInput, "Line 2");
      expect(lastRecord(app, "SENT_CHAT:")).toBeUndefined();
      await app.press(chatSend);
      await app.waitUntil(
        () => lastRecord(app, "SENT_CHAT:")?.text === "Line 1\nLine 2",
      );

      await app.type(chatInput, "Hw 1");
      await app.keyboard.press("enter");
      await app.type(chatInput, "Hw 2");
      await app.keyboard.press("mod+enter");
      await app.waitUntil(
        () => lastRecord(app, "SENT_CHAT:")?.text === "Hw 1\nHw 2",
      );

      // 2. Task comment composer: Enter inserts newline, Send button and Mod-Enter send, hint hidden.
      await app.press("id:mode-comment");
      await app.waitFor(commentInput);
      if (ui === "legacy") {
        expect(app.shows("text:⏎ send · ⇧⏎ new line")).toBe(false);
      }
      await app.type(commentInput, "C1");
      await app.keyboard.press("enter");
      await app.type(commentInput, "C2");
      expect(lastRecord(app, "SENT_COMMENT:")).toBeUndefined();
      await app.press(commentSend);
      await app.waitUntil(
        () => lastRecord(app, "SENT_COMMENT:")?.text === "C1\nC2",
      );
      await app.type(commentInput, "CHw 1");
      await app.keyboard.press("enter");
      await app.type(commentInput, "CHw 2");
      await app.keyboard.press("mod+enter");
      await app.waitUntil(
        () => lastRecord(app, "SENT_COMMENT:")?.text === "CHw 1\nCHw 2",
      );

      // 3. Steer/insert popover: Enter inserts newline, Insert button and Mod-Enter send, hint omits ⏎ send.
      await app.press("id:mode-insert");
      if (ui === "next") {
        await app.waitFor("id:next-insert-btn-m-active");
        await app.press("id:next-insert-btn-m-active");
      }
      await app.waitFor(insertInput);
      expect(app.shows("text:To Ada")).toBe(true);
      expect(app.texts().some((t) => t.includes("⏎ send"))).toBe(false);
      await app.type(insertInput, "S1");
      await app.keyboard.press("enter");
      await app.type(insertInput, "S2");
      expect(lastRecord(app, "SENT_INSERT:")).toBeUndefined();
      await app.press(insertSend);
      await app.waitUntil(
        () => lastRecord(app, "SENT_INSERT:")?.text === "S1\nS2",
      );

      if (ui === "next") {
        await app.press("id:next-insert-btn-m-active");
        await app.waitFor(insertInput);
      }
      await app.type(insertInput, "SHw 1");
      await app.keyboard.press("enter");
      await app.type(insertInput, "SHw 2");
      await app.keyboard.press("mod+enter");
      await app.waitUntil(
        () => lastRecord(app, "SENT_INSERT:")?.text === "SHw 1\nSHw 2",
      );
    });
  }

  test(`${ui} on ios tablet: enterInPlace, @mention Enter pick, and composing guard still work`, async () => {
    const chatInput =
      ui === "next" ? "id:next-composer-input" : "id:eta-editor";
    const app = await openFixture({
      ui,
      platform: "ios",
      width: 1024,
      height: 768,
      mode: "chat",
    });
    await app.waitFor(chatInput);

    // List continuation & exit + code fence & exit on Enter without sending.
    await app.type(chatInput, "- one");
    await app.keyboard.press("enter");
    await app.type(chatInput, "two");
    await app.keyboard.press("enter");
    await app.keyboard.press("enter");
    await app.type(chatInput, "```ts");
    await app.keyboard.press("enter");
    await app.type(chatInput, "x = 1");
    await app.keyboard.press("enter");
    await app.keyboard.press("enter");
    await app.keyboard.press("enter");
    await app.type(chatInput, "after");
    expect(lastRecord(app, "SENT_CHAT:")).toBeUndefined();
    await app.keyboard.press("mod+enter");
    await app.waitUntil(
      () =>
        lastRecord(app, "SENT_CHAT:")?.text ===
        "- one\n- two\n\n```ts\nx = 1\n```\n\nafter",
    );

    // @mention suggestion still picks on Enter without sending.
    await app.type(chatInput, "Hi @");
    await app.waitFor("role:listbox");
    await app.keyboard.press("enter");
    await app.waitUntil(() => !app.shows("role:listbox"));
    expect(lastRecord(app, "SENT_CHAT:")?.text).not.toContain("@Ada");

    // Composing guard blocks both Mod-Enter and Enter from sending while composing.
    // Check Mod-Enter before Enter because NSH 0.11's Enter commits the active IME composition.
    await app.compose(chatInput, "ni");
    await app.keyboard.press("mod+enter");
    expect(app.texts().find((t) => t.startsWith("SENT_CHAT:"))).not.toContain(
      "@Ada",
    );
    await app.keyboard.press("enter");
    expect(app.texts().find((t) => t.startsWith("SENT_CHAT:"))).not.toContain(
      "@Ada",
    );
    await app.compose(chatInput, "");
    await app.keyboard.press("mod+enter");
    await app.waitUntil(() =>
      Boolean(lastRecord(app, "SENT_CHAT:")?.text?.includes("@Ada")),
    );
  });
}

const commentPhotoCases = [
  { name: "ios phone", platform: "ios" as const, width: 390, height: 844 },
  {
    name: "android phone",
    platform: "android" as const,
    width: 390,
    height: 844,
  },
  { name: "ios tablet", platform: "ios" as const, width: 1024, height: 768 },
  {
    name: "android tablet",
    platform: "android" as const,
    width: 1024,
    height: 768,
  },
  {
    name: "desktop",
    platform: "macos" as const,
    width: 1280,
    height: 800,
  },
  { name: "web phone", platform: "web" as const, width: 390, height: 844 },
  { name: "web tablet", platform: "web" as const, width: 1024, height: 768 },
];

for (const ui of ["next", "legacy"] as const) {
  for (const tc of commentPhotoCases) {
    test(`${ui} task comment + attach menu offers photos only on native mobile`, async () => {
      const app = await openFixture({
        ui,
        platform: tc.platform,
        width: tc.width,
        height: tc.height,
        mode: "comment",
      });
      const trigger =
        ui === "next"
          ? "id:next-task-comment-attach-btn"
          : "label:Attach files";
      const input =
        ui === "next" ? "id:next-task-detail-comment-input" : "id:eta-editor";
      await app.waitFor(input);
      const isNativeMobile = tc.platform === "ios" || tc.platform === "android";
      if (isNativeMobile) {
        app.onPick(() => [
          {
            name: "task-library.jpg",
            type: "image/jpeg",
            data: Uint8Array.of(1, 2, 3),
          },
        ]);
        await app.press(trigger);
        await app.waitFor("label:Choose photos");
        await app.press("label:Choose photos");
        await app.waitFor("text:task-library.jpg");
      } else {
        app.onPick(() => []);
        await app.press(trigger);
        await app.waitUntil(() => app.picks().length === 1);
        expect(app.shows("label:Choose photos")).toBe(false);
      }
    }, 120_000);
  }
}

const desktopCases = [
  { name: "macos", platform: "macos" as const, width: 1280, height: 800 },
  { name: "linux", platform: "linux" as const, width: 1280, height: 800 },
  {
    name: "fine-pointer web",
    platform: "web" as const,
    width: 1280,
    height: 800,
    pointer: "fine" as const,
  },
];

for (const ui of ["next", "legacy"] as const) {
  for (const dc of desktopCases) {
    test(`${ui} on ${dc.name}: Shift-Enter inserts newline, Enter sends, and shortcut hints stay visible`, async () => {
      const chatInput =
        ui === "next" ? "id:next-composer-input" : "id:eta-editor";
      const commentInput =
        ui === "next" ? "id:next-task-detail-comment-input" : "id:eta-editor";
      const insertInput =
        ui === "next" ? "id:next-insert-input" : "id:eta-editor";

      const app = await openFixture({ ...dc, ui, mode: "chat" });
      await app.waitFor(chatInput);
      if (ui === "next") {
        expect(app.shows("text:↵ Send")).toBe(true);
      } else {
        const composerNode = findByTestID(
          app.layoutTree(),
          "conversation-composer",
        );
        expect(composerNode).toBeDefined();
        // + attach icon plus the return icon on the Send button.
        expect(countByType(composerNode!.children, "image")).toBe(2);
      }

      await app.type(chatInput, "D1");
      await app.keyboard.press("shift+enter");
      await app.type(chatInput, "D2");
      expect(lastRecord(app, "SENT_CHAT:")).toBeUndefined();
      await app.keyboard.press("enter");
      await app.waitUntil(
        () => lastRecord(app, "SENT_CHAT:")?.text === "D1\nD2",
      );

      await app.press("id:mode-comment");
      await app.waitFor(commentInput);
      if (ui === "legacy") {
        expect(app.shows("text:⏎ send · ⇧⏎ new line")).toBe(true);
      }
      await app.type(commentInput, "DC1");
      await app.keyboard.press("shift+enter");
      await app.type(commentInput, "DC2");
      await app.keyboard.press("enter");
      await app.waitUntil(
        () => lastRecord(app, "SENT_COMMENT:")?.text === "DC1\nDC2",
      );

      await app.press("id:mode-insert");
      if (ui === "next") {
        await app.waitFor("id:next-insert-btn-m-active");
        await app.press("id:next-insert-btn-m-active");
      }
      await app.waitFor(insertInput);
      expect(app.shows("text:To Ada · ⏎ send · Esc close")).toBe(true);
      await app.type(insertInput, "DS1");
      await app.keyboard.press("shift+enter");
      await app.type(insertInput, "DS2");
      await app.keyboard.press("enter");
      await app.waitUntil(
        () => lastRecord(app, "SENT_INSERT:")?.text === "DS1\nDS2",
      );
    });
  }
}
