import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

const start = async (surface: "legacy" | "next" | "pill" | "header") => {
  const app = await open("./fixtures/routine-submits.tsx", {
    width: 1280,
    height: 900,
    locale: "en-US",
  });
  await app.host.send(`show-${surface}`);
  return app;
};

const shown = (app: App, text: string) =>
  app.waitUntil(() => app.texts().includes(text));
const asked = (app: App, action: string) =>
  app.texts().filter((text) => text.includes(` routines.${action} `));
const sent = (app: App, count: number) => app.waitFor(`text:calls:${count}`);
const call = (app: App, index: number) =>
  app.texts().find((text) => text.startsWith(`#${index} `)) ?? "";
const line = (app: App, prefix: string) =>
  app.texts().find((text) => text.startsWith(prefix)) ?? "";
const quiet = (app: App) => expect(line(app, "toasts:")).toBe("toasts:");
const refused = (app: App) =>
  app.waitFor("text:banner:refused by host").then(() => quiet(app));

test("minimalist Run sends once, reports a failure in the banner and can be pressed again", async () => {
  const app = await start("legacy");
  await app.press("id:legacy-routine-row-alpha");
  await app.press("id:legacy-routine-run-btn");
  await sent(app, 1);
  expect(app.shows("id:legacy-routine-run-btn")).toBe(false);
  expect(call(app, 1)).toBe('#1 routines.run {"routineId":"alpha"}');
  await app.host.send("fail");
  await refused(app);
  await app.press("id:legacy-routine-run-btn");
  await sent(app, 2);
  expect(line(app, "banner:")).toBe("banner:");
});

test("colorful Run sends once per routine, reports a failure in the banner and can be pressed again", async () => {
  const app = await start("next");
  await app.press("id:next-auto-row-alpha");
  await app.press("id:next-auto-doc-run-btn");
  await sent(app, 1);
  expect(app.shows("id:next-auto-doc-run-btn")).toBe(false);
  expect(call(app, 1)).toBe('#1 routines.run {"routineId":"alpha"}');
  await app.host.send("fail");
  await refused(app);
  await app.press("id:next-auto-doc-run-btn");
  await sent(app, 2);
});

test("minimalist Stop sends once until the host answers", async () => {
  const app = await start("legacy");
  await app.press("id:legacy-routine-row-live");
  await app.press("id:legacy-routine-stop-btn");
  await sent(app, 1);
  expect(app.enabled("id:legacy-routine-stop-btn")).toBe(false);
  expect(call(app, 1)).toBe(
    '#1 routines.cancelRun {"routineId":"live","runId":"live-run"}',
  );
  await app.host.send("fail");
  await refused(app);
  await app.press("id:legacy-routine-stop-btn");
  await sent(app, 2);
});

test("colorful Stop is not held back, and its failure is written on the page", async () => {
  const app = await start("next");
  await app.press("id:next-auto-row-live");
  await app.press("id:next-auto-doc-stop-btn");
  await app.press("id:next-auto-doc-stop-btn");
  await sent(app, 2);
  expect(call(app, 2)).toBe(
    '#2 routines.cancelRun {"routineId":"live","runId":"live-run"}',
  );
  await app.host.send("fail");
  await app.waitFor("id:next-auto-error-banner");
  expect(app.texts()).toContain("refused by host");
  expect(line(app, "banner:")).toBe("banner:");
  quiet(app);
});

test("colorful pause flips at once and rolls back with the reason on the page", async () => {
  const app = await start("next");
  await app.press("id:next-auto-row-alpha");
  await app.press("id:next-auto-doc-toggle");
  await sent(app, 1);
  expect(call(app, 1)).toBe(
    '#1 routines.update {"routineId":"alpha","enabled":false}',
  );
  await app.press("id:next-auto-breadcrumb-back");
  await app.waitFor("text:3 active");
  await app.host.send("fail");
  await app.waitFor("text:4 active");
  await app.waitFor("id:next-auto-error-banner");
  expect(app.texts()).toContain("refused by host");
  quiet(app);
});

test("minimalist pause flips at once and offers Retry in a toast", async () => {
  const app = await start("legacy");
  await app.press("id:legacy-routine-row-alpha");
  await app.press("label:Pause");
  await sent(app, 1);
  await app.waitFor("label:Resume");
  await app.host.send("fail");
  await app.waitFor("label:Pause");
  await app.waitFor("text:toasts:Couldn’t save/refused by host");
});

test("colorful list delete is not held back and says why it failed", async () => {
  const app = await start("next");
  await app.press("id:next-auto-more-alpha");
  await app.press("label:Delete");
  await sent(app, 1);
  expect(call(app, 1)).toBe('#1 routines.delete {"routineId":"alpha"}');
  await app.host.send("fail");
  await app.waitFor("id:next-auto-error-banner");
  expect(app.texts()).toContain("refused by host");
  quiet(app);
});

test("colorful list copies the webhook address and writes a failure on the page", async () => {
  const app = await start("next");
  await app.host.send("hold-reads");
  await app.press("id:next-auto-more-hook");
  await app.press("label:Copy webhook URL");
  await sent(app, 1);
  expect(call(app, 1)).toBe('#1 routines.webhookInfo {"routineId":"hook"}');
  await app.host.send("fail");
  await app.waitFor("id:next-auto-error-banner");
  expect(app.texts()).toContain("refused by host");
  quiet(app);
  await app.press("id:next-auto-more-hook");
  await app.press("label:Copy webhook URL");
  await sent(app, 2);
  await app.host.send("ok");
  await app.waitFor("text:toasts:Copied/");
});

test("minimalist delete sends once, keeps the question open on failure and closes on success", async () => {
  const app = await start("legacy");
  await app.press("id:legacy-routine-row-alpha");
  await app.press("label:Routine actions");
  await app.press("label:Delete…");
  await app.press("label:Delete");
  await sent(app, 1);
  await app.press("label:Delete");
  expect(app.shows("text:calls:1")).toBe(true);
  await app.host.send("fail");
  await refused(app);
  expect(app.shows("text:Delete “Alpha”?")).toBe(true);
  await app.press("label:Delete");
  await sent(app, 2);
  await app.host.send("ok");
  await app.waitUntil(() => !app.shows("text:Delete “Alpha”?"));
});

test("colorful editor sends one save, holds delete meanwhile and writes the failure in the form", async () => {
  const app = await start("next");
  await app.press("id:next-auto-settings-alpha");
  await app.press("id:next-auto-save-btn");
  await sent(app, 1);
  expect(call(app, 1).startsWith('#1 routines.update {"name":"Alpha"')).toBe(
    true,
  );
  expect(app.enabled("id:next-auto-save-btn")).toBe(false);
  expect(app.enabled("id:next-auto-delete-btn")).toBe(false);
  expect(app.enabled("id:next-auto-cancel-btn")).toBe(false);
  await app.host.send("fail");
  await app.waitFor("text:refused by host");
  expect(line(app, "banner:")).toBe("banner:");
  quiet(app);

  await app.press("id:next-auto-delete-btn");
  await app.press("id:next-auto-delete-btn");
  await sent(app, 2);
  expect(call(app, 2)).toBe('#2 routines.delete {"routineId":"alpha"}');
  expect(app.shows("text:refused by host")).toBe(false);
  expect(app.enabled("id:next-auto-save-btn")).toBe(false);
  await app.host.send("fail");
  await app.waitFor("text:refused by host");
  await app.press("id:next-auto-save-btn");
  await sent(app, 3);
  await app.host.send("ok");
  await app.waitFor("id:next-auto-report-view");
});

test("minimalist editor sends one save, reports a failure in the banner and leaves on success", async () => {
  const app = await start("legacy");
  await app.press("id:legacy-routine-row-alpha");
  await app.press("id:legacy-routine-tab-config");
  await app.press("label:Save");
  await sent(app, 1);
  expect(call(app, 1).startsWith('#1 routines.update {"name":"Alpha"')).toBe(
    true,
  );
  await app.press("label:Save");
  expect(app.shows("text:calls:1")).toBe(true);
  expect(app.enabled("label:Cancel")).toBe(false);
  await app.host.send("fail");
  await refused(app);
  await app.press("label:Save");
  await sent(app, 2);
  await app.host.send("ok");
  await app.waitFor("id:legacy-routine-editor", { state: "gone" });
});

test("colorful dry run sends once and writes its failure in the form", async () => {
  const app = await start("next");
  await app.press("id:next-auto-settings-code");
  await app.press("id:next-auto-verify-script-btn");
  await sent(app, 1);
  expect(app.enabled("id:next-auto-verify-script-btn")).toBe(false);
  expect(
    call(app, 1).startsWith('#1 routines.verifyScript {"routineId":"code"'),
  ).toBe(true);
  await app.host.send("fail");
  await app.waitFor("text:refused by host");
  expect(line(app, "banner:")).toBe("banner:");
  quiet(app);
  await app.press("id:next-auto-verify-script-btn");
  await sent(app, 2);
  await app.host.send("ok");
  await app.waitFor("text:script refused");
  expect(app.shows("text:refused by host")).toBe(false);
});

test("minimalist dry run sends once and writes its failure in the form", async () => {
  const app = await start("legacy");
  await app.press("id:legacy-routine-row-code");
  await app.press("id:legacy-routine-tab-config");
  await app.press("id:legacy-routine-verify-script-btn");
  await sent(app, 1);
  expect(app.enabled("id:legacy-routine-verify-script-btn")).toBe(false);
  await app.host.send("fail");
  await app.waitFor("text:refused by host");
  expect(line(app, "banner:")).toBe("banner:");
  quiet(app);
  await app.press("id:legacy-routine-verify-script-btn");
  await sent(app, 2);
  await app.host.send("ok");
  await app.waitFor("text:script refused");
});

for (const skin of ["legacy", "next"] as const) {
  const save =
    skin === "legacy" ? "label:Save" : "id:next-auto-webhook-save-secret";
  const custom =
    skin === "legacy"
      ? "label:Custom secret"
      : "id:next-auto-webhook-custom-secret";
  const openHook = async (app: App) => {
    await app.press(
      skin === "next"
        ? "id:next-auto-settings-hook"
        : "id:legacy-routine-row-hook",
    );
  };

  test(`${skin} webhook panel says why it did not load and asks again on Retry`, async () => {
    const app = await start(skin);
    await app.host.send("fail-reads");
    await openHook(app);
    await app.waitFor("text:no webhook today");
    quiet(app);
    expect(line(app, "banner:")).toBe("banner:");
    await app.host.send("heal-reads");
    await app.press("label:Retry");
    await shown(app, "/hooks/first");
    expect(app.shows("text:no webhook today")).toBe(false);
  });

  test(`${skin} webhook secret saves once and keeps the typed value on failure`, async () => {
    const app = await start(skin);
    await openHook(app);
    await shown(app, "/hooks/first");
    await app.type(custom, "  typed-secret  ");
    await app.press(save);
    await app.waitUntil(() => asked(app, "webhookSetSecret").length === 1);
    expect(asked(app, "webhookSetSecret")[0]).toContain(
      '{"routineId":"hook","secret":"typed-secret"}',
    );
    expect(app.enabled(save)).toBe(false);
    await app.host.send("fail");
    if (skin === "legacy") await refused(app);
    else {
      await app.waitFor("text:refused by host");
      expect(line(app, "banner:")).toBe("banner:");
      quiet(app);
    }
    await app.press(save);
    await app.waitUntil(() => asked(app, "webhookSetSecret").length === 2);
    await app.host.send("ok");
    await app.waitFor("text:toasts:Webhook secret updated/");
    await app.waitUntil(() => !app.enabled(save));
  });

  test(`${skin} webhook rotation sends once and shows the new address`, async () => {
    const app = await start(skin);
    await openHook(app);
    await shown(app, "/hooks/first");
    await app.press("label:Rotate credentials");
    await app.press("label:Rotate");
    await app.waitUntil(() => asked(app, "webhookRotate").length === 1);
    expect(asked(app, "webhookRotate")[0]).toContain('{"routineId":"hook"}');
    if (skin === "next") expect(app.enabled("label:Rotate")).toBe(false);
    else await app.press("label:Rotate");
    expect(asked(app, "webhookRotate").length).toBe(1);
    await app.host.send("fail");
    await app.waitFor("text:refused by host").catch(() => refused(app));
    await app.press("label:Rotate");
    await app.waitUntil(() => asked(app, "webhookRotate").length === 2);
    await app.host.send("ok");
    await shown(app, "/hooks/rotated");
  });
}

test("minimalist: a routine change asks for the webhook again and drops the save it overtook", async () => {
  const app = await start("legacy");
  await app.press("id:legacy-routine-row-hook");
  await shown(app, "/hooks/first");
  await app.type("label:Custom secret", "typed-secret");
  await app.press("label:Save");
  await app.waitUntil(() => asked(app, "webhookSetSecret").length === 1);
  const reads = asked(app, "webhookInfo").length;
  await app.host.send("touch-hook");
  await app.waitUntil(() => asked(app, "webhookInfo").length === reads + 1);
  expect(app.texts()).toContain("/hooks/first");
  await app.type("label:Custom secret", "second-secret");
  expect(app.enabled("label:Save")).toBe(true);
  await app.host.send("ok");
  await app.press("label:Show");
  await shown(app, "first-secret");
  expect(app.texts().includes("typed-secret")).toBe(false);
  quiet(app);
});

test("minimalist: the failure of an overtaken save still reaches the banner", async () => {
  const app = await start("legacy");
  await app.press("id:legacy-routine-row-hook");
  await shown(app, "/hooks/first");
  await app.type("label:Custom secret", "typed-secret");
  await app.press("label:Save");
  await app.waitUntil(() => asked(app, "webhookSetSecret").length === 1);
  await app.host.send("touch-hook");
  await app.press("label:Show");
  await app.host.send("fail");
  await refused(app);
});

for (const skin of ["legacy", "next"] as const) {
  const save =
    skin === "legacy" ? "label:Save" : "id:next-auto-webhook-save-secret";
  const custom =
    skin === "legacy"
      ? "label:Custom secret"
      : "id:next-auto-webhook-custom-secret";
  const frees = skin === "legacy";

  test(`${skin}: a rotation overtakes the secret save still out, which ${frees ? "frees" : "keeps holding"} its button`, async () => {
    const app = await start(skin);
    await app.press(
      skin === "next"
        ? "id:next-auto-settings-hook"
        : "id:legacy-routine-row-hook",
    );
    await shown(app, "/hooks/first");
    await app.type(custom, "typed-secret");
    await app.press(save);
    await app.waitUntil(() => asked(app, "webhookSetSecret").length === 1);
    await app.press("label:Rotate credentials");
    await app.press("label:Rotate");
    await app.waitUntil(() => asked(app, "webhookRotate").length === 1);
    await app.host.send("ok");
    await app.host.send("ok");
    await shown(app, "/hooks/rotated");
    expect(app.enabled(save)).toBe(frees);
    expect(line(app, "toasts:")).not.toContain("Webhook secret updated");
  });
}

for (const skin of ["legacy", "next"] as const)
  test(`${skin} turning Captain on sends once and reports a failure`, async () => {
    const app = await start(skin);
    await app.host.send("captain-off");
    await app.press("label:Turn Captain on");
    await sent(app, 1);
    if (skin === "next")
      expect(app.enabled("label:Turn Captain on")).toBe(false);
    else await app.press("label:Turn Captain on");
    expect(app.shows("text:calls:1")).toBe(true);
    expect(call(app, 1)).toBe(
      '#1 captain.setSetting {"key":"supervisorEnabled","value":true}',
    );
    await app.host.send("fail");
    await refused(app);
    await app.press("label:Turn Captain on");
    await sent(app, 2);
  });

test("feedback sends once, keeps the text on failure and clears it on success", async () => {
  const app = await start("legacy");
  await app.press("id:legacy-routine-row-alpha");
  await app.type("label:Feedback", "  shorter  ");
  await app.press("label:Send feedback");
  await sent(app, 1);
  expect(call(app, 1)).toBe(
    '#1 routines.feedback {"routineId":"alpha","runId":"alpha-done","text":"shorter"}',
  );
  expect(app.enabled("label:Send feedback")).toBe(false);
  await app.host.send("fail");
  await refused(app);
  await app.press("label:Send feedback");
  await sent(app, 2);
  await app.host.send("ok");
  await app.waitUntil(() => !app.enabled("label:Send feedback"));
  expect(app.shows("text:calls:2")).toBe(true);
});

for (const surface of ["pill", "header"] as const) {
  const prefix = surface === "pill" ? "legacy-chat" : "next-chat";

  test(`${surface}: Run now sends once per routine and toasts why it failed`, async () => {
    const app = await start(surface);
    await app.press(`id:${prefix}-routines-pill`);
    const run =
      surface === "pill"
        ? `id:${prefix}-routine-run-alpha >> role:button`
        : `id:${prefix}-routine-run-alpha`;
    await app.press(run);
    await sent(app, 1);
    expect(app.enabled(run)).toBe(false);
    await app.host.send("fail");
    await app.waitFor("text:toasts:Run failed/refused by host");
    expect(line(app, "banner:")).toBe("banner:");
    await app.press(run);
    await sent(app, 2);
  });

  test(`${surface}: the switch flips at once, is not held back and toasts a failure`, async () => {
    const app = await start(surface);
    await app.press(`id:${prefix}-routines-pill`);
    const toggle =
      surface === "pill"
        ? `id:${prefix}-routine-toggle-alpha >> role:switch`
        : `id:${prefix}-routine-toggle-alpha`;
    await app.press(toggle);
    await sent(app, 1);
    expect(call(app, 1)).toBe(
      '#1 routines.update {"routineId":"alpha","enabled":false}',
    );
    await app.press(toggle);
    await sent(app, 2);
    expect(call(app, 2)).toBe(
      '#2 routines.update {"routineId":"alpha","enabled":true}',
    );
    await app.host.send("fail");
    await app.waitFor("text:toasts:Couldn’t save/refused by host");
  });
}

for (const skin of ["legacy", "next"] as const) {
  const prefix = skin === "legacy" ? "legacy-routine" : "next-auto";
  const run =
    skin === "legacy"
      ? "id:legacy-routine-run-btn"
      : "id:next-auto-doc-run-btn";
  const hook =
    skin === "legacy"
      ? "id:legacy-routine-row-hook"
      : "id:next-auto-settings-hook";
  const openHook = async (app: App) => {
    await app.press(hook);
    if (skin === "legacy") await app.press("id:legacy-routine-tab-config");
  };

  test(`${skin}: a successful Run opens the report of that run`, async () => {
    const app = await start(skin);
    await app.press(`id:${prefix}-row-alpha`);
    await app.press(run);
    await sent(app, 1);
    expect(app.texts()).not.toContain("Body of the new run");
    await app.host.send("ok");
    await shown(app, "Body of the new run");
  });

  test(`${skin}: testing the trigger of a prompt routine sends a script that does nothing`, async () => {
    const app = await start(skin);
    await openHook(app);
    await app.press(`id:${prefix}-test-trigger-btn`);
    await app.waitUntil(() => asked(app, "verifyScript").length === 1);
    expect(asked(app, "verifyScript")[0]).toContain("routine.noNews()");
  });

  test(`${skin}: the dry run and the trigger test do not hold each other back`, async () => {
    const app = await start(skin);
    await openHook(app);
    await app.press(`id:${prefix}-mode-script`);
    await app.type(
      `id:${prefix}-script-input`,
      "export async function run() {}",
    );
    await app.press(`id:${prefix}-verify-script-btn`);
    await app.waitUntil(() => asked(app, "verifyScript").length === 1);
    await app.press(`id:${prefix}-test-trigger-btn`);
    await app.waitUntil(() => asked(app, "verifyScript").length === 2);
  });
}

test("minimalist: a routine change hides the shown secret and clears what was typed", async () => {
  const app = await start("legacy");
  await app.press("id:legacy-routine-row-hook");
  await shown(app, "/hooks/first");
  await app.press("label:Show");
  await shown(app, "first-secret");
  await app.type("label:Custom secret", "typed-secret");
  expect(app.enabled("label:Save")).toBe(true);
  await app.host.send("touch-hook");
  await app.waitUntil(() => !app.texts().includes("first-secret"));
  expect(app.enabled("label:Save")).toBe(false);
});

test("minimalist: an ask still out when the secret is saved says nothing when it fails", async () => {
  const app = await start("legacy");
  await app.press("id:legacy-routine-row-hook");
  await shown(app, "/hooks/first");
  await app.host.send("hold-reads");
  await app.host.send("touch-hook");
  await app.waitUntil(() => asked(app, "webhookInfo").length === 2);
  await app.type("label:Custom secret", "typed-secret");
  await app.press("label:Save");
  await app.waitUntil(() => asked(app, "webhookSetSecret").length === 1);
  await app.host.send("fail");
  await app.press("label:Show");
  await shown(app, "first-secret");
  expect(app.texts()).not.toContain("refused by host");
  quiet(app);
});
