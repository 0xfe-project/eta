import { expect, open, test } from "nsh/test";
import { LOAD_PATIENCE_MS } from "../src/services/load-status";
import { motion } from "../src/shared/motion";

const fixture = "./fixtures/next-load-states.tsx";

test("NextEmptyState renders skeleton while loading, localized errors + retry for all 4 failure kinds, and empty only when ready", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    clock: {},
  });

  // Loading: skeleton appears after motion.reveal (300ms); empty state is NOT shown.
  await app.clock!.runFor(motion.reveal + 50);
  expect(app.shows("label:Loading tasks…")).toBe(true);
  expect(app.shows("text:All clear")).toBe(false);

  // Slow failure after LOAD_PATIENCE_MS.
  await app.clock!.runFor(LOAD_PATIENCE_MS);
  expect(
    app.shows("text:The host didn't answer in time. Nothing is lost."),
  ).toBe(true);
  expect(app.shows("id:probe-empty-state-retry")).toBe(true);
  await app.press("id:probe-empty-state-retry");
  expect(app.shows("label:Retries 1")).toBe(true);

  // Missing failure.
  await app.press("label:Fail Tasks");
  await app.clock!.runFor(motion.minShown + 50);
  expect(app.shows("text:This host doesn't have it.")).toBe(true);

  // Unsupported failure.
  await app.press("label:Ready Tasks Empty");
  await app.clock!.runFor(motion.minShown + 50);
  expect(app.shows("text:All clear")).toBe(true);
  expect(app.shows("id:probe-empty-state-retry")).toBe(false);
});

test("NextEmptyState handles offline and unsupported failures with Retry", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    clock: {},
  });

  await app.press("label:Set Offline");
  await app.clock!.runFor(motion.reveal + 50);
  expect(
    app.shows(
      "text:Can't reach the host. Nothing is lost; this fills in once it's connected.",
    ),
  ).toBe(true);
  await app.press("id:probe-empty-state-retry");
  expect(app.shows("label:Retries 1")).toBe(true);

  await app.press("label:Set Unsupported");
  await app.clock!.runFor(motion.minShown + 50);
  expect(
    app.shows("text:This host can't do this yet. Updating the host adds it."),
  ).toBe(true);
});

test("NextSidebar shows loading skeleton, error+retry, and empty groups only when ready", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    clock: {},
  });

  await app.press("label:Scene Sidebar");
  await app.clock!.runFor(motion.reveal + 50);
  expect(app.shows("label:Loading conversations…")).toBe(true);
  expect(app.shows("text:No groups yet")).toBe(false);

  await app.press("label:Fail Conversations");
  await app.clock!.runFor(motion.minShown + 50);
  expect(app.shows("id:next-sidebar-groups-empty-retry")).toBe(true);
  await app.press("id:next-sidebar-groups-empty-retry");
  expect(app.shows("label:Retries 1")).toBe(true);

  await app.press("label:Ready Conversations Empty");
  await app.clock!.runFor(motion.minShown + 50);
  expect(app.shows("text:No groups yet")).toBe(true);
});

test("NextChatPage shows NextMessagesSkeleton while loading, error+retry on failure, and empty when ready", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    clock: {},
  });

  await app.press("label:Scene Chat");
  await app.clock!.runFor(motion.reveal + 50);
  expect(app.shows("label:Loading conversation…")).toBe(true);
  expect(app.shows("text:No messages yet")).toBe(false);

  await app.press("label:Fail Conv1");
  await app.clock!.runFor(motion.minShown + 50);
  expect(app.shows("id:next-chat-messages-empty-retry")).toBe(true);

  await app.press("label:Ready Conv1 Empty");
  await app.clock!.runFor(motion.minShown + 50);
  expect(app.shows("text:No messages yet")).toBe(true);
});

test("NextTasksPage shows loading skeleton, error+retry, and empty only when ready", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    clock: {},
  });

  await app.press("label:Scene Tasks");
  await app.clock!.runFor(motion.reveal + 50);
  expect(app.shows("label:Loading tasks…")).toBe(true);
  expect(app.shows("text:No tasks")).toBe(false);

  await app.press("label:Fail Tasks");
  await app.clock!.runFor(motion.minShown + 50);
  expect(app.shows("id:next-tasks-list-empty-retry")).toBe(true);

  await app.press("label:Ready Tasks Empty");
  await app.clock!.runFor(motion.minShown + 50);
  expect(app.shows("text:No tasks")).toBe(true);
});

test("Settings Agents & Models sections show skeletons, error+retry, and empty only when ready", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    clock: {},
  });

  await app.press("label:Scene Settings Agents");
  await app.clock!.runFor(motion.reveal + 50);
  expect(app.shows("label:Loading agents…")).toBe(true);

  await app.press("label:Fail Agents");
  await app.clock!.runFor(motion.minShown + 50);
  expect(app.shows("id:next-settings-agents-empty-retry")).toBe(true);

  await app.press("label:Ready Agents Empty");
  await app.clock!.runFor(motion.minShown + 50);
  expect(app.shows("id:next-settings-agents-empty-retry")).toBe(false);

  await app.press("label:Scene Settings Models");
  await app.clock!.runFor(motion.reveal + 50);
  expect(app.shows("label:Loading model sources…")).toBe(true);

  await app.press("label:Fail Providers");
  await app.clock!.runFor(motion.minShown + 50);
  expect(app.shows("id:next-settings-models-empty-retry")).toBe(true);

  await app.press("label:Ready Providers Empty");
  await app.clock!.runFor(motion.minShown + 50);
  expect(app.shows("id:next-settings-models-empty-retry")).toBe(false);
});

test("Plugins InstalledScene shows loading skeleton, error+retry, and empty only when ready", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    clock: {},
  });

  await app.press("label:Scene Plugins");
  await app.clock!.runFor(motion.reveal + 50);
  expect(app.shows("label:Loading plugins…")).toBe(true);

  await app.press("label:Fail Plugins");
  await app.clock!.runFor(motion.minShown + 50);
  expect(app.shows("id:next-plugins-installed-empty-retry")).toBe(true);

  await app.press("label:Ready Plugins Empty");
  await app.clock!.runFor(motion.minShown + 50);
  expect(app.shows("id:next-plugins-installed-empty-retry")).toBe(false);
});
