import { expect, open, test } from "nsh/test";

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
  await app.waitFor("label:Mention Ada");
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

test("reopening @ after skills change on host refetches without per-keystroke storms", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 900,
    height: 640,
    locale: "en-US",
  });

  await app.waitFor("id:next-composer-input");
  await app.type("id:next-composer-input", "@");
  await app.waitFor("text:/deploy-check");
  await app.waitFor("text:CALLS:1");

  // Typing a query while @ stays open must not trigger per-keystroke refetches.
  await app.type("id:next-composer-input", "dep");
  await app.waitFor("text:/deploy-check");
  await app.waitFor("text:CALLS:1");

  // Close @, mutate skills on host, then reopen @ -> stale-while-revalidate surfaces new skill.
  await app.keyboard.press("escape");
  await app.press("id:add-skill");
  await app.type("id:next-composer-input", " @");
  await app.waitFor("text:CALLS:2");
  await app.waitFor("text:/hotfix-release");
  await app.waitFor("text:Ship an urgent hotfix");

  await app.press("label:/hotfix-release");
  await app.waitFor("id:next-composer-send-btn");
  await app.press("id:next-composer-send-btn");
  await app.waitFor("text:SENT:@dep /hotfix-release");
});

test("reopening @ after a project file appears refetches once, not per keystroke", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 900,
    height: 640,
    locale: "en-US",
  });

  await app.waitFor("id:next-composer-input");
  await app.type("id:next-composer-input", "@");
  await app.waitFor("text:@README.md");
  await app.waitFor("text:FILES:1");

  // Typing a query while @ stays open must not ask projects.files again.
  await app.type("id:next-composer-input", "READ");
  await app.waitFor("text:@README.md");
  await app.waitFor("text:FILES:1");

  // Close @, add a file on the host, then reopen @. One more call, and the new path is offered.
  await app.keyboard.press("escape");
  await app.press("id:add-file");
  await app.type("id:next-composer-input", " @");
  await app.waitFor("text:FILES:2");
  await app.waitFor("text:@src/new-file.ts");
  await app.type("id:next-composer-input", "new");
  await app.waitFor("text:@src/new-file.ts");
  await app.waitFor("text:FILES:2");
});

test("a late project file list does not cover a newer one", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 900,
    height: 640,
    locale: "en-US",
  });

  await app.waitFor("id:next-composer-input");
  await app.press("id:hold-files");
  await app.type("id:next-composer-input", "@");
  await app.waitFor("text:FILES:1");
  await app.keyboard.press("escape");
  await app.type("id:next-composer-input", " @");
  await app.waitFor("text:FILES:2");

  // The newer opening answers first, with the file that just appeared.
  await app.press("id:release-newest");
  await app.waitFor("text:@src/new-file.ts");
  // The older opening answers later, with a list that never had that file.
  await app.press("id:release-oldest");
  await app.wait(20);
  expect(app.shows("text:@src/new-file.ts")).toBe(true);
  expect(app.shows("text:@stale-only.ts")).toBe(false);
  expect(app.shows("text:FILES:2")).toBe(true);
});

test("a failed file refresh keeps the list and the next open tries again", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 900,
    height: 640,
    locale: "en-US",
  });

  await app.waitFor("id:next-composer-input");
  await app.type("id:next-composer-input", "@");
  await app.waitFor("text:@README.md");
  await app.waitFor("text:FILES:1");
  await app.keyboard.press("escape");
  await app.press("id:add-file");
  await app.press("id:fail-files");
  await app.type("id:next-composer-input", " @");
  await app.waitFor("text:FILES:2");
  await app.waitFor("text:@README.md");
  expect(app.shows("text:@src/new-file.ts")).toBe(false);

  await app.keyboard.press("escape");
  await app.type("id:next-composer-input", " @");
  await app.waitFor("text:FILES:3");
  await app.waitFor("text:@src/new-file.ts");
});

test("opening @ with no project does not lock out a later file fetch", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 900,
    height: 640,
    locale: "en-US",
  });

  await app.waitFor("id:next-composer-input");
  await app.press("id:clear-project");
  await app.type("id:next-composer-input", "@");
  await app.waitFor("label:Mention Ada");
  await app.type("id:next-composer-input", "Ad");
  expect(app.shows("text:FILES:0")).toBe(true);

  await app.keyboard.press("escape");
  await app.press("id:set-project");
  await app.type("id:next-composer-input", " @");
  await app.waitFor("text:FILES:1");
  await app.waitFor("text:@README.md");
});

test("Next UI composer supports start-of-line and inline / skill completion with Skills header and keyboard selection", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 900,
    height: 640,
    locale: "en-US",
  });

  await app.waitFor("id:next-composer-input");
  await app.type("id:next-composer-input", "/");
  await app.waitFor("role:listbox");
  await app.waitFor("text:SKILLS");
  await app.waitFor("text:/deploy-check");
  await app.waitFor("text:/review-pr");
  // Slash menu offers skills only (never members or project files).
  expect(app.shows("label:Mention Ada")).toBe(false);
  expect(app.shows("text:@README.md")).toBe(false);

  // Match by description and pick with Enter.
  await app.type("id:next-composer-input", "regressions");
  await app.waitFor("text:/review-pr");
  await app.keyboard.press("enter");
  await app.waitUntil(() => !app.shows("role:listbox"));
  await app.press("id:next-composer-send-btn");
  await app.waitFor("text:SENT:/review-pr");

  // Inline / after English space.
  await app.type("id:next-composer-input", "Please check /rev");
  await app.waitFor("role:listbox");
  await app.waitFor("text:/review-pr");
  await app.press("label:/review-pr");
  await app.press("id:next-composer-send-btn");
  await app.waitFor("text:SENT:Please check /review-pr");

  // Inline / after CJK punctuation without a space.
  await app.type("id:next-composer-input", "请运行，/dep");
  await app.waitFor("role:listbox");
  await app.waitFor("text:/deploy-check");
  await app.press("label:/deploy-check");
  await app.press("id:next-composer-send-btn");
  await app.waitFor("text:SENT:请运行，/deploy-check");
});

test("Next UI composer ignores URLs, relative paths, multi-segment paths, and unmatched / commands without blocking Enter", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 900,
    height: 640,
    locale: "en-US",
  });

  await app.waitFor("id:next-composer-input");
  const negatives = [
    "https://eta.dev",
    "./foo",
    "../bar",
    "a/b",
    "/home/user",
    "/unknowncmd",
  ];
  for (const sample of negatives) {
    await app.type("id:next-composer-input", sample);
    expect({ sample, open: app.shows("role:listbox") }).toEqual({
      sample,
      open: false,
    });
    await app.keyboard.press("enter");
    await app.waitFor(`text:SENT:${sample}`);
  }
});

test("Legacy UI composer supports start-of-line and inline / skill completion with zh-CN 技能 header", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 900,
    height: 640,
    locale: "zh-CN",
  });

  await app.press("id:mode-legacy");
  await app.waitFor("id:conversation-composer >> role:textbox");
  await app.type("id:conversation-composer >> role:textbox", "/");
  await app.waitFor("role:listbox");
  await app.waitFor("text:技能");
  await app.waitFor("text:/deploy-check");
  expect(app.shows("label:提及 Ada")).toBe(false);
  await app.press("label:/deploy-check");
  await app.press("label:发送");
  await app.waitFor("text:SENT:/deploy-check");

  await app.type("id:conversation-composer >> role:textbox", "请检查，/rev");
  await app.waitFor("role:listbox");
  await app.waitFor("text:/review-pr");
  await app.press("label:/review-pr");
  await app.press("label:发送");
  await app.waitFor("text:SENT:请检查，/review-pr");
});

test("Task comment composer offers / skills only when linked to a conversation", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 900,
    height: 640,
    locale: "en-US",
  });

  // Unlinked task: / fetches nothing, shows no listbox, and Enter posts normally.
  await app.press("id:toggle-task-conv");
  await app.press("id:mode-task");
  await app.waitFor("id:next-task-detail-comment-input");
  await app.type("id:next-task-detail-comment-input", "/deploy");
  expect(app.shows("role:listbox")).toBe(false);
  expect(app.shows("text:CALLS:0")).toBe(true);
  await app.keyboard.press("enter");
  await app.waitFor("text:COMMENT:/deploy");

  // Linked task: start-of-line and inline / open Skills popover with descriptions.
  await app.press("id:toggle-task-conv");
  await app.waitFor("id:next-task-detail-comment-input");
  await app.type("id:next-task-detail-comment-input", "/");
  await app.waitFor("role:listbox");
  await app.waitFor("text:SKILLS");
  await app.waitFor("text:/deploy-check");
  await app.waitFor("text:Verify production release readiness");
  await app.waitFor("text:CALLS:1");
  await app.press("label:/deploy-check");
  await app.press("id:next-task-detail-send-btn");
  await app.waitFor("text:COMMENT:/deploy-check");

  await app.type("id:next-task-detail-comment-input", "Please run /rev");
  await app.waitFor("role:listbox");
  await app.waitFor("text:/review-pr");
  await app.press("label:/review-pr");
  await app.press("id:next-task-detail-send-btn");
  await app.waitFor("text:COMMENT:Please run /review-pr");
});
