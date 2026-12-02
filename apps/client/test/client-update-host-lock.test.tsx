import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/client-update-host-lock.tsx";

test("desktop restart keeps its confirmation open and disables cancellation", async () => {
  const app = await open(fixture, {
    width: 1024,
    height: 768,
    locale: "en-US",
    storage: { local: "yes", restarting: "yes" },
  });
  await app.waitFor("label:Cancel");
  expect(app.accessibility("label:Cancel")?.disabled).toBe(true);
});
const warning =
  "Wait for the local Host update to finish before restarting the app.";

for (const scenario of [
  { local: "yes", running: "yes", blocked: true },
  { local: "yes", running: "no", blocked: false },
  { local: "no", running: "yes", blocked: false },
] as const) {
  test(`desktop restart while local=${scenario.local}, host update running=${scenario.running}`, async () => {
    const app = await open(fixture, {
      width: 1024,
      height: 768,
      locale: "en-US",
      storage: { local: scenario.local, running: scenario.running },
    });
    await app.waitFor("label:Restart now");
    expect(app.accessibility("label:Restart now")?.disabled).toBe(
      scenario.blocked,
    );
    expect(app.shows(`text:${warning}`)).toBe(scenario.blocked);
    expect(app.accessibility("label:Cancel")?.disabled).toBe(false);
  });
}
