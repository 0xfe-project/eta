import { expect, open, test } from "nsh/test";

const FIXTURE = "./fixtures/database-failure.tsx";
const SIZE = { width: 700, height: 640, locale: "en-US" } as const;
const PROGRAM = "'/Users/Jo Ann/.eta/desktop/host/eta-host'";

const at = (storage: Record<string, string>) => ({ ...SIZE, storage });

const KINDS = [
  ["corrupt", "Its database is damaged."],
  ["notadb", "Its database is damaged."],
  ["migration", "Updating its database failed."],
  ["disk", "Its database could not be written"],
  ["rolledback", "Its database went back to an older state"],
] as const;

for (const [kind, said] of KINDS)
  test(`a ${kind} database says what happened`, async () => {
    const app = await open(FIXTURE, at({ "fixture.kind": kind }));
    await app.waitUntil(() =>
      app.texts().some((text) => text.startsWith(said)),
    );
  });

test("the commands are the ones the host said, ready to paste", async () => {
  const app = await open(
    FIXTURE,
    at({ "fixture.kind": "corrupt", "fixture.program": PROGRAM }),
  );
  await app.waitUntil(() => app.texts().includes(`${PROGRAM} restore`));
  expect(app.texts()).toContain(`${PROGRAM} diagnose --bundle`);
  await app.press("label:Copy the command that lists backups");
  await app.waitUntil(() => app.clipboard() === `${PROGRAM} restore`);
});

test("an older host that did not say gets the desktop app's own host", async () => {
  const app = await open(FIXTURE, at({ "fixture.kind": "corrupt" }));
  await app.waitUntil(() =>
    app.texts().includes("~/.eta/desktop/host/eta-host restore"),
  );
});
