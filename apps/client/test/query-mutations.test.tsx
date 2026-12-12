import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/query-mutations.tsx";

test("offline mutation fails without retry, rolls back optimisticRow, triggers noteBlocked, and does not replay on reconnect", async () => {
  const app = await open(fixture, { width: 900, height: 700 });

  await app.waitFor("text:rowStatus:todo");
  await app.waitFor("text:counter:1");
  expect(app.shows("text:attempts:0")).toBe(true);

  await app.press("label:Arm offline deferred");
  await app.press("label:Update status global");

  // While mutation is in flight, optimisticRow updates the row immediately.
  await app.waitFor("text:rowStatus:in_progress");
  expect(app.shows("text:globalPending:true")).toBe(true);
  expect(app.shows("text:attempts:1")).toBe(true);

  // Wire disconnect rejects immediately: rolls back rowStatus, notes blocked, populates global error.
  await app.press("label:Reject pending");
  await app.waitFor("text:rowStatus:todo");
  expect(app.shows("text:globalPending:false")).toBe(true);
  expect(app.shows("text:globalError:true")).toBe(true);
  expect(app.shows("text:disconnected:true")).toBe(true);
  expect(
    app
      .texts()
      .some(
        (t) => t.startsWith("hostError:") && t.length > "hostError:".length,
      ),
  ).toBe(true);

  // Restoring WS connection must never replay the failed mutation.
  await app.press("label:Restore WS");
  await app.wait(150);
  expect(app.shows("text:attempts:1")).toBe(true);
  expect(app.shows("text:disconnected:false")).toBe(true);
});

test("errorPolicy routes inline and silent failures locally without touching host.error or noteBlocked", async () => {
  const app = await open(fixture, { width: 900, height: 700 });
  await app.waitFor("text:rowStatus:todo");

  await app.press("label:Trigger inline error");
  await app.waitFor("text:inlineError:Inline validation issue");
  expect(app.shows("text:hostError:")).toBe(true);
  expect(app.shows("text:disconnected:false")).toBe(true);

  await app.press("label:Trigger silent wire error");
  await app.waitUntil(() =>
    app
      .texts()
      .some((t) => t.startsWith("silentError:") && t !== "silentError:"),
  );
  expect(app.shows("text:hostError:")).toBe(true);
  expect(app.shows("text:disconnected:false")).toBe(true);
});

test("useMutation invalidates matching queries for both array and callback keys", async () => {
  const app = await open(fixture, { width: 900, height: 700 });
  await app.waitFor("text:counter:1");
  expect(app.shows("text:scoped:1")).toBe(true);

  await app.press("label:Run success update");
  await app.waitFor("text:counter:2");
  await app.waitFor("text:scoped:2");

  await app.press("label:Run array invalidate");
  await app.waitFor("text:counter:3");
  expect(app.shows("text:scoped:2")).toBe(true);
});
