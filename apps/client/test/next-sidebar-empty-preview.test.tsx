import { expect, open, test } from "nsh/test";
import { palette } from "../src/shared/theme";

const fixture = "./fixtures/next-sidebar-empty-preview.tsx";

const rgbaHex = (hex: string) =>
  hex.length === 7 ? `${hex.toLowerCase()}ff` : hex.toLowerCase();

test("GroupChatRow shows localized No messages yet fallback with faint tone in en-US", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    colorScheme: "light",
  });
  const pal = palette("light");

  await app.waitFor("id:next-conv-row-conv-empty");
  await app.waitFor("id:next-conv-row-conv-spaces");
  await app.waitFor("id:next-conv-row-conv-active");

  expect(app.shows("id:next-conv-row-conv-empty >> text:No messages yet")).toBe(
    true,
  );
  expect(
    app.spanStyle("id:next-conv-row-conv-empty >> text:No messages yet").color,
  ).toBe(rgbaHex(pal.faint));

  expect(
    app.shows("id:next-conv-row-conv-spaces >> text:No messages yet"),
  ).toBe(true);
  expect(
    app.spanStyle("id:next-conv-row-conv-spaces >> text:No messages yet").color,
  ).toBe(rgbaHex(pal.faint));

  expect(app.shows("id:next-conv-row-conv-active >> text:Latest reply")).toBe(
    true,
  );
  expect(
    app.spanStyle("id:next-conv-row-conv-active >> text:Latest reply").color,
  ).toBe(rgbaHex(pal.muted));
  expect(
    app.shows("id:next-conv-row-conv-active >> text:No messages yet"),
  ).toBe(false);
});

test("GroupChatRow shows localized 暂无消息 fallback with faint tone in zh-CN", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
    colorScheme: "light",
  });
  const pal = palette("light");

  await app.waitFor("id:next-conv-row-conv-empty");
  await app.waitFor("id:next-conv-row-conv-spaces");
  await app.waitFor("id:next-conv-row-conv-active");

  expect(app.shows("id:next-conv-row-conv-empty >> text:暂无消息")).toBe(true);
  expect(
    app.spanStyle("id:next-conv-row-conv-empty >> text:暂无消息").color,
  ).toBe(rgbaHex(pal.faint));

  expect(app.shows("id:next-conv-row-conv-spaces >> text:暂无消息")).toBe(true);
  expect(
    app.spanStyle("id:next-conv-row-conv-spaces >> text:暂无消息").color,
  ).toBe(rgbaHex(pal.faint));

  expect(app.shows("id:next-conv-row-conv-active >> text:Latest reply")).toBe(
    true,
  );
  expect(
    app.spanStyle("id:next-conv-row-conv-active >> text:Latest reply").color,
  ).toBe(rgbaHex(pal.muted));
  expect(app.shows("id:next-conv-row-conv-active >> text:暂无消息")).toBe(
    false,
  );
});
