import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

type Skin = "legacy" | "next";

const start = async (
  skin: Skin,
  before: string[] = [],
  modules: NonNullable<Parameters<typeof open>[1]>["modules"] = {},
) => {
  const app = await open("./fixtures/data-submits.tsx", {
    width: 1280,
    height: 2400,
    locale: "en-US",
    platform: "macos",
    modules,
  });
  for (const command of before) await app.host.send(command);
  await app.host.send(`show-${skin}`);
  return app;
};

/** A press that may find the control already disabled. */
const again = (app: App, target: string) => app.press(target).catch(() => {});

const line = (app: App, prefix: string) =>
  app.texts().find((text) => text.startsWith(prefix)) ?? "";
const sent = (app: App, count: number) => app.waitFor(`text:calls:${count}`);
const settledAt = async (app: App, count: number) => {
  await app.wait(100);
  expect(line(app, "calls:")).toBe(`calls:${count}`);
};
const call = (app: App, index: number) => line(app, `#${index} `);
const count = (app: App, text: string) =>
  app.texts().filter((one) => one === text).length;
const refused = (app: App) =>
  app.waitUntil(() => count(app, "refused by host") > 0);
const cleared = (app: App) =>
  app.waitUntil(() => count(app, "refused by host") === 0);
const untouched = (app: App) => {
  expect(line(app, "banner:")).toBe("banner:");
  expect(line(app, "toasts:")).toBe("toasts:");
};

/** Presses twice, expects one call, fails it in place, and sends it again. */
async function onceThenAgain(
  app: App,
  target: string,
  text: string,
  before = 0,
) {
  await app.press(target);
  await again(app, target);
  await sent(app, before + 1);
  await settledAt(app, before + 1);
  expect(call(app, before + 1)).toBe(`#${before + 1} ${text}`);
  await app.host.send("fail");
  await refused(app);
  untouched(app);
  await app.press(target);
  await sent(app, before + 2);
  expect(call(app, before + 2)).toBe(`#${before + 2} ${text}`);
  await cleared(app);
}

const legacyData = async (before: string[] = []) => {
  const app = await start("legacy", before);
  await app.press("role:tab[Data]");
  await app.waitFor("label:Back up now");
  return app;
};
const nextData = async (before: string[] = []) => {
  const app = await start("next", before);
  await app.press("label:Data");
  await app.waitFor("id:next-diagnostics-tab-data");
  return app;
};

test("legacy integrity check and backup send once, fail in place and go again", async () => {
  const app = await legacyData();
  await onceThenAgain(app, "label:Check now", "data.check {}");
  await app.host.send("ok");
  await onceThenAgain(app, "label:Back up now", "data.backupNow {}", 2);
});

test("legacy data actions share one lock, and a press it turns away leaves what is said", async () => {
  const app = await legacyData();
  await app.press("label:Measure again");
  await app.press("label:Check now");
  await sent(app, 2);
  await app.host.send("fail");
  await refused(app);
  await again(app, "label:Back up now");
  await app.press("label:Backup settings");
  await again(app, "label:Daily backups");
  await settledAt(app, 2);
  expect(count(app, "refused by host")).toBe(1);
  await app.host.send("ok");
  await app.press("label:Back up now");
  await sent(app, 3);
  await cleared(app);
});

test("legacy backup settings send what was chosen and lock the rest while out", async () => {
  const app = await legacyData();
  await app.press("label:Backup settings");
  await app.press("label:Daily backups");
  await again(app, "label:Back up now");
  await sent(app, 1);
  await settledAt(app, 1);
  expect(call(app, 1)).toBe('#1 data.setSettings {"auto":false}');
  await app.host.send("fail");
  await refused(app);
  untouched(app);
  await app.press("label:Keep");
  await app.press("label:14 backups");
  await sent(app, 2);
  expect(call(app, 2)).toBe('#2 data.setSettings {"keepDaily":14}');
  await cleared(app);
});

test("legacy copy folder keeps what was typed when refused, and says so on the field only", async () => {
  const app = await legacyData();
  await app.press("label:Backup settings");
  await app.type("label:Also copy to", "/srv/copy");
  await app.press("label:Save");
  await again(app, "label:Save");
  await sent(app, 1);
  await settledAt(app, 1);
  expect(call(app, 1)).toBe('#1 data.setSettings {"copyTo":"/srv/copy"}');
  await app.host.send("fail");
  await app.waitUntil(() =>
    app.texts().some((text) => text.startsWith("The host can't use this")),
  );
  expect(count(app, "refused by host")).toBe(0);
  expect(app.value("label:Also copy to")).toBe("/srv/copy");
  await app.press("label:Save");
  await sent(app, 2);
  await app.host.send("ok");
  await app.waitUntil(() => !app.enabled("label:Save"));
});

test("legacy backup delete sends once, fails in the dialog and closes on success", async () => {
  const app = await legacyData();
  await app.press("label:Backup actions");
  await app.press("label:Delete…");
  await app.press("label:Delete");
  await again(app, "label:Delete");
  await sent(app, 1);
  await settledAt(app, 1);
  expect(call(app, 1)).toBe('#1 data.delete {"name":"daily-a.sqlite"}');
  await app.host.send("fail");
  await refused(app);
  untouched(app);
  await app.press("label:Delete");
  await sent(app, 2);
  await app.host.send("ok");
  await app.waitFor("text:This cannot be undone.", { state: "gone" });
});

test("legacy restore sends once, fails in the dialog and closes on success", async () => {
  const app = await legacyData();
  await app.press("label:Restore…");
  const run = "role:button[Restore]";
  await onceThenAgain(
    app,
    run,
    'data.maintain {"kind":"restore","name":"daily-a.sqlite"}',
  );
  await app.host.send("ok");
  await app.waitUntil(
    () => !app.texts().includes("eta-host restore daily-a.sqlite --yes"),
  );
});

test("legacy measures the space once on open, and a measure blocks only a measure", async () => {
  const app = await legacyData(["no-space"]);
  await sent(app, 1);
  await settledAt(app, 1);
  expect(call(app, 1)).toBe("#1 data.space {}");
  await again(app, "label:Measure again");
  await settledAt(app, 1);
  await app.press("label:Check now");
  await sent(app, 2);
  await app.host.send("fail");
  await refused(app);
  untouched(app);
  await app.press("label:Measure again");
  await sent(app, 3);
  await app.host.send("ok");
  await app.host.send("ok");
  await app.waitUntil(() =>
    app.texts().some((text) => text.includes("without the worktrees")),
  );
});

test("legacy checkouts are measured by every press, and stopping does not wait for it", async () => {
  const app = await legacyData();
  await app.press("text:100 MB without the worktrees");
  await app.press("role:button[Measure] >> nth=0");
  await app.press("role:button[Measure] >> nth=0");
  await sent(app, 2);
  expect(call(app, 2)).toBe("#2 data.measureWorktrees {}");
  await app.host.send("fail");
  await refused(app);
  untouched(app);
  await app.host.send("walking");
  await app.press("label:Stop");
  await app.press("label:Stop");
  await sent(app, 4);
  expect(call(app, 4)).toBe("#4 data.stopWorktrees {}");
});

test("legacy reveal sends every press and says why it could not", async () => {
  const app = await legacyData();
  const reveal = "label:Data directory: Open";
  await app.press(reveal);
  await app.press(reveal);
  await sent(app, 2);
  expect(call(app, 2)).toBe('#2 data.reveal {"place":"data"}');
  await app.host.send("fail");
  await refused(app);
  untouched(app);
});

test("legacy report is asked by every press, toasts a failure and fills the clipboard", async () => {
  const app = await start("legacy");
  const copy = async () => {
    await app.press("label:Export");
    await app.press("label:Copy report");
  };
  await copy();
  await copy();
  await sent(app, 2);
  expect(call(app, 2)).toBe("#2 diagnostics.report {}");
  await app.host.send("fail");
  await app.waitFor("text:toasts:refused by host/");
  expect(line(app, "banner:")).toBe("banner:");
  await app.host.send("ok");
  await app.waitUntil(() => app.clipboard() === "eta report");
  await app.waitUntil(() => line(app, "toasts:").includes("Report copied"));
});

test("legacy bundle of an older host is made by every press and toasts a failure", async () => {
  const app = await start("legacy");
  const ask = async () => {
    await app.press("label:Export");
    await app.press("label:Export diagnostics bundle…");
  };
  await ask();
  await ask();
  await sent(app, 2);
  expect(call(app, 2)).toBe("#2 diagnostics.bundle {}");
  await app.host.send("fail");
  await app.waitFor("text:toasts:refused by host/");
});

test("legacy bundle dialog makes the bundle once and says why it could not", async () => {
  const app = await start("legacy", ["picks"]);
  await app.press("label:Export");
  await app.press("label:Export diagnostics bundle…");
  await app.waitFor("text:About 10 B");
  await app.press("label:Preview");
  await again(app, "label:Preview");
  await again(app, "label:Save…");
  await sent(app, 1);
  await settledAt(app, 1);
  expect(call(app, 1).startsWith('#1 diagnostics.bundle {"parts":')).toBe(true);
  await app.host.send("fail");
  await refused(app);
  untouched(app);
  await app.press("label:Preview");
  await sent(app, 2);
  await cleared(app);
  await app.host.send("ok");
  await app.waitFor("text:bundle body text");
});

test("legacy clear sends once, fails in the dialog, and a reopened dialog is clean", async () => {
  const app = await start("legacy");
  await app.press("role:tab[Tools]");
  await app.press("label:Clear…");
  await onceThenAgain(app, "label:Clear", "diagnostics.clear {}");
  await app.host.send("fail");
  await refused(app);
  await app.press("label:Cancel");
  await app.press("label:Clear…");
  expect(count(app, "refused by host")).toBe(0);
  await app.press("label:Clear");
  await sent(app, 3);
  await app.host.send("ok");
  await app.waitFor("text:Clear logs and runs?", { state: "gone" });
});

test("legacy log sources are read once, and a failure to read them says nothing", async () => {
  const app = await start("legacy", ["fail-sources"]);
  await app.press("role:tab[Logs]");
  await app.waitFor("text:source-reads:1");
  await app.wait(100);
  expect(line(app, "source-reads:")).toBe("source-reads:1");
  untouched(app);
});

const legacyExport = async () => {
  const app = await start("legacy");
  await app.press("role:tab[OpenTelemetry]");
  await app.waitFor("label:Collector address");
  return app;
};

test("legacy export switches and headers share one lock and each fails under its own part", async () => {
  const app = await legacyExport();
  await app.press("label:Send to the collector");
  await again(app, "label:Remove header x-old");
  await again(app, "label:Send to the collector");
  await sent(app, 1);
  await settledAt(app, 1);
  expect(call(app, 1)).toBe('#1 diagnostics.setExport {"enabled":true}');
  await app.host.send("fail");
  await refused(app);
  untouched(app);
  await app.press("label:Remove header x-old");
  await sent(app, 2);
  expect(call(app, 2)).toBe(
    '#2 diagnostics.setHeader {"name":"x-old","value":null}',
  );
  await app.host.send("fail");
  await refused(app);
  expect(count(app, "refused by host")).toBe(2);
});

test("legacy address is saved once, keeps the draft on failure", async () => {
  const app = await legacyExport();
  await app.type("label:Collector address", "/otlp");
  await onceThenAgain(
    app,
    "label:Save",
    'diagnostics.setExport {"endpoint":"http://collector.test:4318/otlp"}',
  );
  expect(app.value("label:Collector address")).toBe(
    "http://collector.test:4318/otlp",
  );
});

test("legacy clearing the address also turns the export off", async () => {
  const app = await legacyExport();
  await app.clear("label:Collector address");
  await app.press("label:Save");
  await sent(app, 1);
  expect(call(app, 1)).toBe(
    '#1 diagnostics.setExport {"endpoint":"","enabled":false}',
  );
});

test("legacy header is added once, keeps what was typed on failure and clears it on success", async () => {
  const app = await legacyExport();
  await app.type("label:Header name", "x-token");
  await app.type("label:Header value", "secret");
  await onceThenAgain(
    app,
    "label:Add header",
    'diagnostics.setHeader {"name":"x-token","value":"secret"}',
  );
  expect(app.value("label:Header name")).toBe("x-token");
  await app.host.send("ok");
  await app.waitUntil(() => app.value("label:Header value") === "");
});

test("legacy export test sends once, apart from the settings, and shows its answer", async () => {
  const app = await legacyExport();
  await app.press("label:Send test");
  await again(app, "label:Send test");
  await sent(app, 1);
  await settledAt(app, 1);
  await app.press("label:Send to the collector");
  await sent(app, 2);
  await app.host.send("fail");
  await refused(app);
  untouched(app);
  await app.host.send("ok");
  await app.press("label:Send test");
  await sent(app, 3);
  await cleared(app);
  await app.host.send("ok");
  await app.waitFor("text:HTTP 401");
});

test("next integrity check and backup send once, fail in place and go again", async () => {
  const app = await nextData();
  await onceThenAgain(app, "id:next-data-check-btn", "data.check {}");
  await app.host.send("ok");
  await onceThenAgain(
    app,
    "id:next-data-backup-now-btn",
    "data.backupNow {}",
    2,
  );
});

test("next data actions do not block one another", async () => {
  const app = await nextData();
  await app.press("id:next-data-check-btn");
  await app.press("id:next-data-backup-now-btn");
  await app.press("id:next-data-measure-space-btn");
  await app.press("id:next-data-worktrees-btn");
  await sent(app, 4);
  expect(call(app, 3)).toBe("#3 data.space {}");
  expect(call(app, 4)).toBe("#4 data.measureWorktrees {}");
});

test("next backup settings lock one another and put a failure on the form", async () => {
  const app = await nextData();
  await app.press("id:next-data-backup-settings-toggle");
  await app.press("label:Daily backups");
  await again(app, "label:Daily backups");
  await again(app, "label:Save");
  await sent(app, 1);
  await settledAt(app, 1);
  expect(call(app, 1)).toBe('#1 data.setSettings {"auto":false}');
  await app.host.send("fail");
  await refused(app);
  untouched(app);
  await app.type("label:Also copy to", "/srv/copy");
  await app.press("label:Save");
  await again(app, "label:Save");
  await again(app, "label:Daily backups");
  await sent(app, 2);
  await settledAt(app, 2);
  expect(call(app, 2)).toBe('#2 data.setSettings {"copyTo":"/srv/copy"}');
  await cleared(app);
  await app.host.send("fail");
  await refused(app);
});

test("next copy folder the host cannot use is said in the reader's words", async () => {
  const app = await nextData();
  await app.press("id:next-data-backup-settings-toggle");
  await app.type("label:Also copy to", "/srv/copy");
  await app.press("label:Save");
  await sent(app, 1);
  await app.host.send("fail-path");
  await app.waitUntil(() =>
    app.texts().some((text) => text.startsWith("The host can't use this")),
  );
  expect(count(app, "copy path is not writable")).toBe(0);
});

test("next backup delete sends once, fails in the dialog, and a reopened dialog is clean", async () => {
  const app = await nextData();
  await app.press("label:Delete…");
  const confirm = "label:Delete";
  await onceThenAgain(app, confirm, 'data.delete {"name":"daily-a.sqlite"}');
  await app.host.send("fail");
  await refused(app);
  await app.press("label:Cancel");
  await app.press("label:Delete…");
  expect(count(app, "refused by host")).toBe(0);
  await app.press(confirm);
  await sent(app, 3);
  await app.host.send("ok");
  await app.waitFor("id:next-data-delete-modal", { state: "gone" });
});

test("next restore sends once, fails in the dialog and closes on success", async () => {
  const app = await nextData();
  await app.press("label:Restore…");
  await onceThenAgain(
    app,
    "id:next-data-maintain-confirm-btn",
    'data.maintain {"kind":"restore","name":"daily-a.sqlite"}',
  );
  await app.host.send("ok");
  await app.waitFor("id:next-data-maintain-modal", { state: "gone" });
});

test("next space button sends once while the empty row sends every press", async () => {
  const app = await nextData(["no-space"]);
  await app.press("id:next-data-measure-space-btn");
  await again(app, "id:next-data-measure-space-btn");
  await sent(app, 1);
  await settledAt(app, 1);
  expect(call(app, 1)).toBe("#1 data.space {}");
  await app.press("text:Measure again");
  await sent(app, 2);
  await app.host.send("fail");
  await refused(app);
  untouched(app);
  await app.host.send("ok");
  await app.press("id:next-data-measure-space-btn");
  await sent(app, 3);
  await cleared(app);
});

test("next checkouts button sends once, keeps a failure until the space is measured, and stops a walk", async () => {
  const app = await nextData();
  const button = "id:next-data-worktrees-btn";
  await app.press(button);
  await again(app, button);
  await sent(app, 1);
  await settledAt(app, 1);
  expect(call(app, 1)).toBe("#1 data.measureWorktrees {}");
  await app.host.send("fail");
  await refused(app);
  untouched(app);
  await app.press(button);
  await sent(app, 2);
  expect(count(app, "refused by host")).toBe(1);
  await app.host.send("ok");
  await app.press("id:next-data-measure-space-btn");
  await cleared(app);
  await app.host.send("ok");
  await app.host.send("walking");
  await app.press(button);
  await sent(app, 4);
  expect(call(app, 4)).toBe("#4 data.stopWorktrees {}");
});

test("next reveal sends every press and says nothing when it cannot", async () => {
  const app = await nextData();
  await app.press("label:Open");
  await app.press("label:Open");
  await sent(app, 2);
  await app.host.send("fail");
  await app.wait(100);
  expect(count(app, "refused by host")).toBe(0);
  untouched(app);
});

test("next report is asked once, says nothing on failure and fills the clipboard", async () => {
  const app = await start("next");
  const copy = "id:next-diagnostics-copy-report-btn";
  await app.press(copy);
  await again(app, copy);
  await sent(app, 1);
  await settledAt(app, 1);
  await app.host.send("fail");
  await app.wait(100);
  expect(count(app, "refused by host")).toBe(0);
  untouched(app);
  await app.press(copy);
  await sent(app, 2);
  await app.host.send("ok");
  await app.waitUntil(() => app.clipboard() === "eta report");
  await app.waitFor("text:Report copied");
});

test("next bundle is made once and says why it could not", async () => {
  const app = await start("next");
  await app.press("id:next-diagnostics-export-bundle-btn");
  const preview = "id:next-diagnostics-bundle-preview-btn";
  await app.press(preview);
  await again(app, preview);
  await again(app, "id:next-diagnostics-bundle-save-btn");
  await sent(app, 1);
  await settledAt(app, 1);
  expect(call(app, 1).startsWith('#1 diagnostics.bundle {"parts":')).toBe(true);
  await app.host.send("fail");
  await refused(app);
  untouched(app);
  await app.press(preview);
  await sent(app, 2);
  await cleared(app);
  await app.host.send("ok");
  await app.waitFor("text:bundle body text");
});

for (const previewed of [false, true]) {
  test(`next bundle ${previewed ? "previewed first" : "saved at once"} hands over what was made`, async () => {
    const written: [string, string][] = [];
    const app = await start("next", [], {
      "fs/promises": {
        mkdir: () => undefined,
        exists: () => false,
        writeFile: (path: string, data: Record<number, number>) => {
          const text = new TextDecoder().decode(
            Uint8Array.from(Object.values(data)),
          );
          written.push([path, text]);
        },
        // Never the real ones: a failed save removes the file it began.
        unlink: () => undefined,
        rmdir: () => undefined,
        rename: () => undefined,
        readdir: () => [],
      },
      os: { homedir: "/Users/tester" },
      "nsh-directories": {
        "Directories.available": true,
        "Directories.userDirs": {
          homeDir: "/Users/tester",
          downloadDir: "/Users/tester/Downloads",
        },
      },
    });
    await app.press("id:next-diagnostics-export-bundle-btn");
    const save = "id:next-diagnostics-bundle-save-btn";
    if (previewed) {
      await app.press("id:next-diagnostics-bundle-preview-btn");
      await sent(app, 1);
      await app.host.send("ok");
      await app.waitFor("text:bundle body text");
      await app.press(save);
    } else {
      await app.press(save);
      await sent(app, 1);
      await app.host.send("ok");
    }
    const file = "Downloads/bundle.json";
    await app.waitFor(`text:Diagnostics bundle saved: /Users/tester/${file}`);
    await settledAt(app, 1);
    // nsh fills the home folder in below the functions replaced here.
    expect(written).toEqual([[`\${homeDir}/${file}`, "bundle body text"]]);
  });
}

test("next clear sends once, fails in the dialog, and a reopened dialog is clean", async () => {
  const app = await start("next");
  await app.press("label:Tools");
  await app.press("id:next-diagnostics-clear-btn");
  const confirm = "id:next-diagnostics-clear-confirm-btn";
  await onceThenAgain(app, confirm, "diagnostics.clear {}");
  await app.host.send("fail");
  await refused(app);
  await app.press("label:Cancel");
  await app.press("id:next-diagnostics-clear-btn");
  expect(count(app, "refused by host")).toBe(0);
  await app.press(confirm);
  await sent(app, 3);
  await app.host.send("ok");
  await app.waitFor("id:next-diagnostics-clear-modal", { state: "gone" });
});

const nextTelemetry = async () => {
  const app = await start("next");
  await app.press("label:OpenTelemetry");
  await app.waitFor("id:next-diagnostics-tab-telemetry");
  return app;
};

test("next address is saved once and fails on its field", async () => {
  const app = await nextTelemetry();
  await app.type("id:next-diagnostics-otel-endpoint", "/otlp");
  await onceThenAgain(
    app,
    "id:next-diagnostics-otel-save",
    'diagnostics.setExport {"endpoint":"http://collector.test:4318/otlp"}',
  );
});

test("next header add and remove share one lock and one place for a failure", async () => {
  const app = await nextTelemetry();
  await app.type("label:Header name", "x-token");
  await app.type("label:Header value", "secret");
  await app.press("label:Add header");
  await again(app, "label:Add header");
  await again(app, "label:Remove header x-old");
  await sent(app, 1);
  await settledAt(app, 1);
  expect(call(app, 1)).toBe(
    '#1 diagnostics.setHeader {"name":"x-token","value":"secret"}',
  );
  await app.host.send("fail");
  await refused(app);
  untouched(app);
  expect(app.value("label:Header name")).toBe("x-token");
  await app.press("label:Remove header x-old");
  await sent(app, 2);
  expect(call(app, 2)).toBe(
    '#2 diagnostics.setHeader {"name":"x-old","value":null}',
  );
  await cleared(app);
  await app.host.send("ok");
  await app.press("label:Add header");
  await sent(app, 3);
  await app.host.send("ok");
  await app.waitUntil(() => app.value("label:Header value") === "");
});

test("next header the host refuses is explained", async () => {
  const app = await nextTelemetry();
  await app.type("label:Header name", "x token");
  await app.type("label:Header value", "secret");
  await app.press("label:Add header");
  await sent(app, 1);
  await app.host.send("fail-header");
  await app.waitUntil(() =>
    app.texts().includes("This can't be used as a header name."),
  );
});

test("next export switches share one lock, apart from the test", async () => {
  const app = await nextTelemetry();
  await app.press("id:next-diagnostics-otel-enabled");
  await again(app, "label:Logs >> nth=1");
  await sent(app, 1);
  await settledAt(app, 1);
  expect(call(app, 1)).toBe('#1 diagnostics.setExport {"enabled":true}');
  await app.press("id:next-diagnostics-otel-test");
  await again(app, "id:next-diagnostics-otel-test");
  await sent(app, 2);
  await settledAt(app, 2);
  await app.host.send("fail");
  await refused(app);
  untouched(app);
  await app.host.send("fail");
  await app.waitUntil(() => count(app, "refused by host") === 2);
  await app.press("id:next-diagnostics-otel-test");
  await sent(app, 3);
  await app.waitUntil(() => count(app, "refused by host") === 1);
  await app.host.send("ok");
  await app.waitFor("text:HTTP 401");
});
