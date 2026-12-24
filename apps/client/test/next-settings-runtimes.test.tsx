import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-settings-runtimes.tsx";

test("NextSettingsPage RuntimesSection probes each reachable machine once without looping, handles Refresh, and probes daemons coming online", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 820,
    locale: "en-US",
  });

  const readRpc = () => {
    const raw = app.texts().find((t) => t.startsWith("rpc:")) ?? "rpc:[]";
    return JSON.parse(raw.slice(4)) as {
      machineId: string | null;
      fresh: boolean;
    }[];
  };

  await app.waitFor("id:next-settings-nav-runtimes");
  await app.press("id:next-settings-nav-runtimes");
  await app.waitFor("id:next-settings-runtimes");
  await new Promise((r) => setTimeout(r, 120));

  expect(app.texts()).toContain("storm:false");
  expect(readRpc()).toEqual([
    { machineId: null, fresh: false },
    { machineId: "linux-1", fresh: false },
  ]);
  expect(app.texts()).toContain(
    "The runtimes on win-worker are listed here once it's back online.",
  );

  expect(app.accessibility("id:next-runtimes-refresh-mac-1")?.disabled).toBe(
    true,
  );
  expect(app.accessibility("id:next-runtimes-refresh-win-1")?.disabled).toBe(
    true,
  );

  await app.press("id:resolve-mac-1");
  await app.waitFor("text:Claude Code");
  expect(app.texts()).toContain("Available");
  expect(app.texts().join(" ")).toContain("2.1.4");
  expect(app.accessibility("id:next-runtimes-refresh-mac-1")?.disabled).toBe(
    false,
  );

  await app.press("id:resolve-linux-1");
  await app.waitFor("text:Codex");
  expect(app.texts()).toContain("Sign in");
  expect(readRpc().length).toBe(2);

  // Refresh probes primary once with { fresh: true } and disables button while pending
  await app.press("id:next-runtimes-refresh-mac-1");
  expect(app.accessibility("id:next-runtimes-refresh-mac-1")?.disabled).toBe(
    true,
  );
  await new Promise((r) => setTimeout(r, 50));
  expect(readRpc()).toEqual([
    { machineId: null, fresh: false },
    { machineId: "linux-1", fresh: false },
    { machineId: null, fresh: true },
  ]);

  await app.press("id:resolve-refresh");
  await app.waitFor("text:2.1.5 · 1 models");
  expect(app.accessibility("id:next-runtimes-refresh-mac-1")?.disabled).toBe(
    false,
  );

  // Offline daemon becoming online triggers exactly one initial probe
  await app.press("id:bring-win-online");
  await new Promise((r) => setTimeout(r, 80));
  expect(readRpc()).toEqual([
    { machineId: null, fresh: false },
    { machineId: "linux-1", fresh: false },
    { machineId: null, fresh: true },
    { machineId: "win-1", fresh: false },
  ]);

  await app.press("id:resolve-win-1");
  await app.waitFor("text:Pi");
  expect(app.accessibility("id:next-runtimes-refresh-win-1")?.disabled).toBe(
    false,
  );
  expect(readRpc().length).toBe(4);
});

test("a runtime's row says its state, and what its own probe answered is under Diagnostics", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 820,
    locale: "en-US",
  });
  await app.press("id:next-settings-nav-runtimes");
  await app.press("id:resolve-linux-1");
  await app.waitFor("text:Codex");
  expect(app.texts()).toContain("0.9.0");
  expect(app.texts().join(" ")).not.toContain("Sign in required");
  await app.press("text:Codex");
  await app.waitFor("text:Diagnostics");
  expect(app.texts()).toContain("Sign in required");
});
