import { open, test } from "nsh/test";

const fixture = "./fixtures/composer-skills.tsx";

test("Next UI composer surfaces session skills under @, matches name & description, and inserts /skill-name", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 900,
    height: 640,
    locale: "en-US",
  });

  await app.waitFor("id:next-composer-input");
  await app.type("id:next-composer-input", "Please run @");
  await app.waitFor("role:listbox");
  await app.waitFor("text:/deploy-check");
  await app.waitFor("text:skill");
  await app.waitFor("text:Verify production release readiness");

  await app.type("id:next-composer-input", "regressions");
  await app.waitFor("text:/review-pr");
  await app.press("label:/review-pr");

  await app.waitFor("id:next-composer-send-btn");
  await app.press("id:next-composer-send-btn");
  await app.waitFor("text:SENT:Please run /review-pr");
});

test("Legacy UI composer surfaces session skills under @ with zh-CN badge and inserts /skill-name", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 900,
    height: 640,
    locale: "zh-CN",
  });

  await app.press("id:mode-legacy");
  await app.waitFor("id:conversation-composer >> role:textbox");
  await app.type("id:conversation-composer >> role:textbox", "Run @");
  await app.waitFor("role:listbox");
  await app.waitFor("text:/deploy-check");
  await app.waitFor("text:技能");

  await app.type("id:conversation-composer >> role:textbox", "dep");
  await app.press("label:/deploy-check");

  await app.press("label:发送");
  await app.waitFor("text:SENT:Run /deploy-check");
});
