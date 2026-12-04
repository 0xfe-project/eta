import { expect, open, test } from "nsh/test";

const FIXTURE = "./fixtures/database-failure.tsx";
const SIZE = { width: 700, height: 640, locale: "en-US" } as const;
const PROGRAM = "'/Users/Jo Ann/.eta/desktop/host/eta-host'";

const at = (storage: Record<string, string>) => ({ ...SIZE, storage });

const KINDS = [
  ["corrupt", "Its database is damaged."],
  ["notadb", "Its database is damaged."],
  ["migration", "Upgrading its database failed."],
  ["disk", "Its database could not be written"],
  ["rolledback", "Its database reverted to an older state"],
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
  await app.press("label:Copy command to list backups");
  await app.waitUntil(() => app.clipboard() === `${PROGRAM} restore`);
});

test("an older host that did not say gets the desktop app's own host", async () => {
  const app = await open(FIXTURE, at({ "fixture.kind": "corrupt" }));
  await app.waitUntil(() =>
    app.texts().includes("~/.eta/desktop/host/eta-host restore"),
  );
});

test("a backup is put back from the page by the host itself, and the host is started again", async () => {
  const ran: string[][] = [];
  const app = await open(FIXTURE, {
    ...at({
      "fixture.kind": "corrupt",
      "fixture.program": PROGRAM,
      "fixture.argv": JSON.stringify([
        "/Users/Jo Ann/.eta/desktop/host/eta-host",
      ]),
    }),
    modules: {
      process: {
        run: (program: string, args: string[]) => {
          ran.push([program, ...args]);
          return {
            code: 0,
            stderr: "",
            stdout: args.includes("--json")
              ? JSON.stringify({
                  backups: [
                    {
                      name: "daily-20261201T090000Z-1.0.0.sqlite",
                      at: Date.UTC(2026, 11, 1, 9),
                      reason: "daily",
                      version: "1.0.0",
                      bytes: 40 * 1024 * 1024,
                      check: "ok",
                    },
                  ],
                  resets: [],
                })
              : "",
          };
        },
      },
    },
  });
  await app.waitFor("label:Restore a backup…");
  // The page does what the commands would, so it does not also show them.
  expect(app.texts()).not.toContain(`${PROGRAM} restore`);
  await app.press("label:Restore a backup…");
  await app.waitFor("text:daily · 1.0.0 · 40 MB");
  await app.press("text:daily · 1.0.0 · 40 MB");
  await app.press("label:Restore");
  await app.waitFor("text:retried 1");
  // Through `env` or `cmd.exe /d /c call`: the app may not start the host's path itself.
  expect(["env", "cmd.exe"]).toContain(ran.at(-1)?.[0]);
  expect(ran.at(-1)?.slice(-4)).toEqual([
    "/Users/Jo Ann/.eta/desktop/host/eta-host",
    "restore",
    "daily-20261201T090000Z-1.0.0.sqlite",
    "--yes",
  ]);
});
