import { expect, open, test } from "nsh/test";

const reason =
  "Starting new tasks is paused while the Host waits for running work to finish updating.";

test("a waiting Host update blocks starting a new task but not Backlog", async () => {
  const app = await open("./fixtures/task-update-lock.tsx", {
    locale: "en-US",
  });
  await app.waitFor("label:Create");
  await app.type("label:Title", "Ship login");
  expect(app.shows(reason)).toBe(true);
  expect(app.enabled("label:Create")).toBe(false);
  expect(app.texts().join(" ")).not.toContain("tasks.create");

  await app.press("label:Backlog first");
  expect(app.shows(reason)).toBe(false);
  expect(app.enabled("label:Create")).toBe(true);
  await app.press("label:Create");
  await app.waitUntil(() =>
    app.texts().some((text) => text.startsWith("Calls: tasks.create")),
  );
  const call =
    app.texts().find((text) => text.startsWith("Calls: tasks.create")) ?? "";
  const args = JSON.parse(call.slice("Calls: tasks.create ".length));
  expect(args.status).toBe("backlog");
});

test("a remote Host waiting to update does not block new tasks", async () => {
  const app = await open("./fixtures/task-update-lock.tsx", {
    urlScheme: "eta://fixture/remote",
    locale: "en-US",
  });
  await app.waitFor("label:Create");
  await app.type("label:Title", "Ship login");
  expect(app.shows(reason)).toBe(false);
  expect(app.enabled("label:Create")).toBe(true);
  await app.press("label:Create");
  await app.waitUntil(() =>
    app.texts().some((text) => text.startsWith("Calls: tasks.create")),
  );
  const call =
    app.texts().find((text) => text.startsWith("Calls: tasks.create")) ?? "";
  const args = JSON.parse(call.slice("Calls: tasks.create ".length));
  expect(args.status).toBe("todo");
});
