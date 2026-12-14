import { expect, open, test } from "nsh/test";

const SIZE = { width: 768, height: 640, locale: "en-US" };
const PHONE = { width: 390, height: 844, locale: "en-US" };
const FIXTURE = "./fixtures/diagnostics-settings.tsx";

const at = (page: string) => ({ ...SIZE, urlScheme: `eta://test/${page}` });

type App = Awaited<ReturnType<typeof open>>;

async function saveAddress(app: App, address: string) {
  await app.press("role:tab[OpenTelemetry]");
  await app.waitFor("label:Collector address");
  await app.clear("label:Collector address");
  await app.type("label:Collector address", address);
  await app.press("label:Save");
}

test("the entries are listed and one opens in place to all it says", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.press("role:tab[Logs]");
  await app.waitFor("text:host started");
  await app.press("text:slow page");
  await app.waitFor("label:Copy as JSON");
  await app.press("label:Copy as JSON");
  await app.waitUntil(() => app.clipboard()?.includes('"slow page"') === true);
});

test("an opened entry shows its detail and its attributes", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.press("role:tab[Logs]");
  await app.waitFor("text:host started");
  await app.press("label:Level");
  await app.press("label:Errors");
  await app.waitFor("text:host started", { state: "gone" });
  await app.type("label:Search logs", "refused");
  await app.press("text:model refused >> nth=0");
  await app.waitFor("text:401");
  expect(app.texts().some((text) => text.includes("at call (llm.ts:1)"))).toBe(
    true,
  );
});

test("the level menu keeps that level and the ones above it", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.press("role:tab[Logs]");
  await app.waitFor("text:host started");
  await app.press("label:Level");
  await app.press("label:Warnings and errors");
  await app.waitFor("text:host started", { state: "gone" });
  expect(app.shows("text:slow page")).toBe(true);
});

test("a search that matches nothing says so and can be undone", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.press("role:tab[Logs]");
  await app.waitFor("text:host started");
  await app.type("label:Search logs", "no such words");
  await app.waitFor("text:No entries match");
  await app.press("label:Show all");
  await app.waitFor("text:host started");
});

test("the late answer of an earlier search is dropped", async () => {
  const app = await open(FIXTURE, at("held"));
  await app.press("role:tab[Logs]");
  await app.waitFor("text:host started");
  await app.type("label:Search logs", "slow");
  await app.waitFor("text:search held");
  await app.clear("label:Search logs");
  await app.type("label:Search logs", "started");
  await app.waitFor("text:slow page", { state: "gone" });
  await app.waitFor("text:host started");
  await app.press("label:Answer the held search");
  await app.waitFor("text:search answered");
  expect(app.shows("text:slow page")).toBe(false);
  expect(app.shows("text:host started")).toBe(true);
});

test("a problem on the overview narrows the log to its entries, and removing the chip shows all again", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.waitFor("text:2 times");
  await app.press("text:2 times");
  await app.waitFor("label:Show all entries");
  await app.waitFor("text:host started", { state: "gone" });
  expect(app.shows("text:slow page")).toBe(false);
  await app.press("label:Show all entries");
  await app.waitFor("text:host started");
});

test("with nothing wrong, the overview says so", async () => {
  const app = await open(FIXTURE, at("clean"));
  await app.waitFor("text:Nothing needs a look");
});

test("the overview says the host's version, how long it has run and when the run before stopped", async () => {
  const app = await open(FIXTURE, at("clean"));
  await app.waitUntil(() =>
    app
      .texts()
      .some((text) =>
        text.startsWith(
          "Version 0.9.3 · running for 3 h · last stopped normally",
        ),
      ),
  );
});

test("a run before this one that did not stop normally is brought up, and leads to the log", async () => {
  const app = await open(FIXTURE, at("crashed"));
  const line = () =>
    app
      .texts()
      .find((text) => text.startsWith("The last run did not stop normally"));
  await app.waitUntil(() => line() !== undefined);
  await app.press(`text:${line()}`);
  await app.waitUntil(
    () => app.accessibility("role:tab[Logs]")?.selected === true,
  );
});

test("a database another version wrote is brought up, with the migration this one lacks", async () => {
  const app = await open(FIXTURE, at("ahead"));
  await app.waitFor("text:Another version of the host wrote this database");
  expect(
    app.texts().some((text) => text.includes("the last 0072-run-labels")),
  ).toBe(true);
});

test("a daily backup that failed is brought up with the host's reason", async () => {
  const app = await open(FIXTURE, at("failing"));
  await app.waitUntil(() =>
    app.texts().some((text) => text.startsWith("The daily backup failed")),
  );
  expect(
    app.texts().some((text) => text.startsWith("EACCES: permission denied")),
  ).toBe(true);
});

test("a backup that went bad is brought up, and leads to the backups", async () => {
  const app = await open(FIXTURE, at("failing"));
  await app.press("text:Damaged backups: 1");
  await app.waitFor("label:Back up now");
});

test("a copy to the other folder that failed is brought up with the host's reason", async () => {
  const app = await open(FIXTURE, at("failing"));
  await app.waitUntil(() =>
    app
      .texts()
      .some((text) =>
        text.startsWith("Copying backups to the other folder failed"),
      ),
  );
  expect(app.texts().some((text) => text.startsWith("ENOENT"))).toBe(true);
});

test("the folder that also gets the backups is saved, and one the host refuses is said", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.press("role:tab[Data]");
  await app.press("label:Backup settings");
  await app.type("label:Also copy to", "/Volumes/Backup/eta");
  await app.press("label:Save");
  await app.waitUntil(() => !app.enabled("label:Save"));
  await app.clear("label:Also copy to");
  await app.type("label:Also copy to", "copies");
  await app.press("label:Save");
  await app.waitUntil(() =>
    app.texts().some((text) => text.startsWith("The host can't use this")),
  );
});

test("with the daily backups off, an old newest backup is not brought up", async () => {
  const app = await open(FIXTURE, at("off"));
  await app.waitFor("text:Nothing needs a look");
});

test("Load more appends older entries and goes away with the last of them", async () => {
  const app = await open(FIXTURE, at("many"));
  await app.press("role:tab[Logs]");
  await app.waitFor("text:entry 103");
  await app.scroll("text:entry 103", 4000);
  await app.waitFor("label:Load more");
  await app.press("label:Load more");
  await app.waitFor("text:entry 1");
  await app.waitFor("label:Load more", { state: "gone" });
});

test("a new entry appears by itself and an opened one stays open", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.press("role:tab[Logs]");
  await app.waitFor("text:slow page");
  await app.press("text:slow page");
  await app.waitFor("label:Copy as JSON");
  await app.press("label:Log one more");
  await app.waitFor("text:just now");
  expect(app.shows("label:Copy as JSON")).toBe(true);
});

test("a new entry does not move what a reader further down is looking at", async () => {
  const app = await open(FIXTURE, at("many"));
  await app.press("role:tab[Logs]");
  await app.waitFor("text:entry 103");
  await app.scroll("text:entry 103", 600);
  await app.waitFor("text:entry 78");
  const before = app.layout("text:entry 78")?.y;
  await app.press("label:Log one more");
  await app.waitFor("text:2 reads");
  expect(app.layout("text:entry 78")?.y).toBe(before);
});

test("a run opens its timeline with its entries, and back returns to the runs", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.press("role:tab[Runs]");
  await app.waitFor("text:Plan the trip · Bo");
  await app.press("text:Plan the trip · Bo");
  await app.waitFor("text:Model sonnet");
  expect(app.shows("text:Tool bash")).toBe(true);
  expect(app.shows("text:1,200 tokens in · 34 out")).toBe(true);
  expect(app.shows("text:exit status 2")).toBe(true);
  expect(app.shows("text:model refused")).toBe(true);
  await app.press("label:Back");
  await app.waitFor("text:Model sonnet", { state: "gone" });
  expect(app.accessibility("role:tab[Runs]")?.selected).toBe(true);
});

test("a run that took no time still has a timeline", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.press("role:tab[Runs]");
  await app.waitFor("text:01234567");
  await app.press("text:01234567");
  await app.waitFor("label:Whole run, 0ms");
  expect(app.shows("text:0ms")).toBe(true);
});

test("an entry opens the run it was written about, and back returns to the log", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.press("role:tab[Logs]");
  await app.waitFor("text:host started");
  await app.type("label:Search logs", "refused");
  await app.waitFor("text:host started", { state: "gone" });
  await app.press("text:model refused >> nth=0");
  await app.press("label:Show run");
  await app.waitFor("text:Model sonnet");
  await app.press("label:Back");
  await app.waitFor("label:Show run");
});

test("Copy report puts the host's report on the clipboard", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.press("label:Export");
  await app.press("label:Copy report");
  await app.waitUntil(() => app.clipboard() === "eta report");
});

test("Clear asks first, and then the log is empty", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.press("role:tab[Logs]");
  await app.waitFor("text:host started");
  await app.press("role:tab[Tools]");
  await app.press("label:Clear…");
  await app.waitFor("text:Clear logs and runs?");
  await app.press("label:Clear");
  await app.press("role:tab[Logs]");
  await app.waitFor("text:Nothing logged yet");
});

test("the export switch and the headers are off until there is an address", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.press("role:tab[OpenTelemetry]");
  await app.waitFor("label:Send to the collector");
  expect(app.enabled("label:Send to the collector")).toBe(false);
  expect(app.accessibility("label:Header name")?.disabled).toBe(true);
  await saveAddress(app, "http://localhost:4318");
  await app.waitUntil(() => app.enabled("label:Send to the collector"));
  expect(app.accessibility("label:Header name")?.disabled).toBe(false);
});

test("an address that is not one is explained", async () => {
  const app = await open(FIXTURE, SIZE);
  await saveAddress(app, "nowhere");
  await app.waitFor(
    "text:Enter a full address, such as http://localhost:4318.",
  );
});

test("a saved header shows its name and not its value", async () => {
  const app = await open(FIXTURE, SIZE);
  await saveAddress(app, "http://localhost:4318");
  await app.waitUntil(() => app.enabled("label:Send to the collector"));
  await app.type("label:Header name", "Authorization");
  await app.type("label:Header value", "Bearer secret");
  await app.press("label:Add header");
  await app.waitFor("text:authorization");
  expect(app.value("label:Header value")).toBe("");
  expect(app.texts().some((text) => text.includes("secret"))).toBe(false);
});

test("an address elsewhere warns that the saved headers go with the old one", async () => {
  const app = await open(FIXTURE, SIZE);
  const warning =
    "text:Saving this address removes the headers saved for the current one.";
  await saveAddress(app, "http://localhost:4318");
  await app.waitUntil(() => app.enabled("label:Send to the collector"));
  await app.type("label:Header name", "x-token");
  await app.type("label:Header value", "secret");
  await app.press("label:Add header");
  await app.waitFor("text:x-token");
  await app.type("label:Collector address", "/otlp");
  expect(app.shows(warning)).toBe(false);
  await app.clear("label:Collector address");
  await app.type("label:Collector address", "http://other.test:4318");
  expect(app.shows(warning)).toBe(true);
  await app.press("label:Save");
  await app.waitFor("text:x-token", { state: "gone" });
});

test("a header is not added while the address shown is not the saved one", async () => {
  const app = await open(FIXTURE, SIZE);
  await saveAddress(app, "http://localhost:4318");
  await app.waitUntil(() => app.enabled("label:Send to the collector"));
  await app.type("label:Header name", "x-token");
  await app.type("label:Header value", "secret");
  expect(app.enabled("label:Add header")).toBe(true);
  await app.clear("label:Collector address");
  await app.type("label:Collector address", "http://other.test:4318");
  expect(app.enabled("label:Add header")).toBe(false);
});

test("a test shows the collector's own answer", async () => {
  const app = await open(FIXTURE, SIZE);
  await saveAddress(app, "http://localhost:4318");
  await app.waitUntil(() => app.enabled("label:Send test"));
  await app.press("label:Send test");
  await app.waitFor("text:HTTP 401");
});

test("on a phone the log and a run open too", async () => {
  const app = await open(FIXTURE, PHONE);
  await app.press("role:tab[Logs]");
  await app.waitFor("text:host started");
  await app.press("role:tab[Runs]");
  await app.waitFor("text:Plan the trip · Bo");
  await app.press("text:Plan the trip · Bo");
  await app.waitFor("text:Model sonnet");
});

test("a host without diagnostics asks to be updated", async () => {
  const app = await open(FIXTURE, at("old"));
  await app.waitFor("text:Update the host to see its logs and runs.");
});

test("Data makes a backup now and lists it", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.press("role:tab[Data]");
  await app.waitFor("text:Daily · 1.0.0 · 40 MB");
  await app.press("label:Back up now");
  await app.waitFor("text:Manual · 1.0.0 · 40 MB");
});

test("a backup is deleted once that is confirmed", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.press("role:tab[Data]");
  await app.waitFor("text:Daily · 1.0.0 · 40 MB");
  await app.press("label:Backup actions");
  await app.press("label:Delete…");
  await app.waitFor("text:This cannot be undone.");
  await app.press("label:Delete");
  await app.waitFor("text:No backups yet");
});

test("restoring shows the whole command for the host's machine, ready to copy", async () => {
  const app = await open(FIXTURE, SIZE);
  const command =
    "/Applications/Eta.app/Contents/eta-host restore daily-20261201T090000Z-1.0.0.sqlite --yes";
  await app.press("role:tab[Data]");
  await app.waitFor("text:Daily · 1.0.0 · 40 MB");
  await app.press("label:Restore…");
  await app.waitUntil(() => app.texts().includes(command));
  await app.press("label:Copy");
  await app.waitUntil(() => app.clipboard() === command);
});

test("a backup is restored from the page: the host is asked, and the page says where it is", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.press("role:tab[Data]");
  await app.waitFor("text:Daily · 1.0.0 · 40 MB");
  await app.press("label:Restore…");
  await app.waitFor(
    "text:Or stop the host yourself and run this in a terminal on its machine:",
  );
  await app.press("label:Restore");
  await app.waitFor("text:Restoring: stopping the host…");
});

test("a factory reset is not started from another device, and its command still is there", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.press("role:tab[Data]");
  await app.press("label:Factory reset…");
  await app.waitUntil(() =>
    app
      .texts()
      .some((text) =>
        text.startsWith("Only from Eta on the host's own computer"),
      ),
  );
  expect(app.enabled("role:button[Factory reset]")).toBe(false);
  await app.waitUntil(() =>
    app
      .texts()
      .includes(
        "/Applications/Eta.app/Contents/eta-host reset --factory --yes",
      ),
  );
});

test("the space is measured when the page opens, and the tasks' checkouts when asked", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.press("role:tab[Data]");
  await app.waitFor("text:100 MB without the worktrees");
  expect(app.enabled("label:Back up now")).toBe(true);
  await app.press("text:100 MB without the worktrees");
  await app.waitFor("text:eta.sqlite");
  await app.press("label:Measure");
  await app.waitFor("text:worktrees · 200 MB");
  await app.press("text:worktrees · 200 MB");
  await app.waitFor("text:task-1");
});

test("the daily backups keep as many as chosen", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.press("role:tab[Data]");
  await app.press("label:Backup settings");
  await app.press("label:Keep");
  await app.press("label:14 backups");
  await app.waitFor("text:14 backups");
});

test("the overview opens first, and what needs a look leads to its tab", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.waitFor("text:2 times");
  await app.waitFor("text:Plan the trip · Bo");
  await app.press("text:The database has not been checked");
  await app.waitFor("label:Back up now");
});

test("the element picker is turned on from Tools", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.press("role:tab[Tools]");
  expect(app.accessibility("label:Element picker")?.checked).toBe("false");
  await app.press("label:Element picker");
  await app.waitUntil(
    () => app.accessibility("label:Element picker")?.checked === "true",
  );
});

test("the element picker is there on a host without diagnostics", async () => {
  const app = await open(FIXTURE, at("old"));
  await app.waitFor("label:Element picker");
});

test("no runs says what a run is", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.press("role:tab[Tools]");
  await app.press("label:Clear…");
  await app.press("label:Clear");
  await app.press("role:tab[Runs]");
  await app.waitFor("text:No runs yet");
  expect(
    app.texts().some((text) => text.includes("model calls and tool calls")),
  ).toBe(true);
});

test("the element picker outlines the rows of the panel", async () => {
  const app = await open(FIXTURE, {
    ...SIZE,
    platform: "macos",
    storage: { "eta.appearance.element-picker": "true" },
  });
  await app.press("role:tab[Data]");
  await app.hover("text:Integrity check");
  await app.waitFor("text:<ListRow> ⇧⌘E");
  await app.press("role:tab[Logs]");
  await app.hover("text:host started");
  await app.waitFor("text:<LogRow> ⇧⌘E");
});

test("a run is named by its conversation and agent, says why it failed, and opens its own log", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.press("role:tab[Runs]");
  await app.waitFor("text:Plan the trip · Bo");
  await app.press("text:Plan the trip · Bo");
  await app.waitFor("text:Model sonnet");
  expect(app.texts()).toContain("model refused");
  await app.press("label:Logs");
  await app.waitFor("text:This run");
  expect(app.shows("text:host started")).toBe(false);
});

test("a step of a run opens to what was recorded of it", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.press("role:tab[Runs]");
  await app.press("text:Plan the trip · Bo");
  await app.waitFor("text:Tool bash");
  await app.press("text:Tool bash");
  await app.waitUntil(() =>
    app.texts().some((text) => text.startsWith("process.exit.code: 2")),
  );
});

test("the log narrows to one source", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.press("role:tab[Logs]");
  await app.waitFor("text:host started");
  await app.press("label:Source");
  await app.press("label:llm");
  await app.waitFor("text:host started", { state: "gone" });
  expect(app.shows("text:model refused >> nth=0")).toBe(true);
});

test("where the host keeps things is said in full, and can be copied; a remote host's folders are not opened here", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.press("role:tab[Data]");
  await app.waitUntil(() => app.texts().includes("/Users/jo/.eta/backups"));
  expect(app.shows("label:Open")).toBe(false);
  await app.press("label:Copy path >> nth=0");
  await app.waitUntil(() => app.clipboard() === "/Users/jo/.eta");
});

test("the bundle is saved where the user picks, starting in Downloads, and shown in its folder", async () => {
  const saved: unknown[][] = [];
  const shown: string[] = [];
  const app = await open(FIXTURE, {
    ...SIZE,
    modules: {
      "nsh-file-dialogs": {
        "FileDialogs.available": () => true,
        "FileDialogs.save": (...args: unknown[]) => {
          saved.push(args);
          return "/Users/jo/Desktop/eta-diagnostics.json";
        },
        "FileDialogs.reveal": (path: string) => {
          shown.push(path);
        },
      },
    },
  });
  await app.press("label:Export");
  await app.press("label:Export diagnostics bundle…");
  await app.waitFor("text:Diagnostics bundle saved");
  expect(saved[0]![0]).toBe("eta-diagnostics-20261203T010000Z.json");
  expect(saved[0]![2]).toMatchObject({
    filters: [{ name: "JSON", extensions: ["json"] }],
  });
  await app.press("label:Show in folder");
  await app.waitUntil(
    () => shown[0] === "/Users/jo/Desktop/eta-diagnostics.json",
  );
});

test("a bundle holds what the user picked: nothing that was said unless they tick it, redacted unless they say not", async () => {
  const saved: unknown[][] = [];
  const app = await open(FIXTURE, {
    ...at("picks"),
    modules: {
      "nsh-file-dialogs": {
        "FileDialogs.available": () => true,
        "FileDialogs.save": (...args: unknown[]) => {
          saved.push(args);
          return "/Users/jo/Desktop/eta-diagnostics.json";
        },
      },
    },
  });
  await app.press("label:Export");
  await app.press("label:Export diagnostics bundle…");
  await app.waitFor("text:Export diagnostics bundle");
  const size = () => app.texts().find((text) => text.startsWith("About "));
  await app.waitUntil(() => size() !== undefined);
  const before = size();
  await app.press("label:Show sessions");
  await app.press("label:Fix the login redirect");
  // The bundle is made again for the new choice.
  await app.waitUntil(() => size() !== undefined && size() !== before);
  await app.press("label:Redact credentials in trajectories");
  await app.waitFor(
    "text:Keys and tokens in the trajectories go into the file as they are.",
  );
  await app.press("label:Save…");
  await app.waitFor("text:Diagnostics bundle saved");
  expect(JSON.parse(String(saved[0]![1]))).toMatchObject({
    parts: ["system", "log", "runs", "database", "crashReports", "sessionIds"],
    sessions: ["eta-s1"],
    redactions: ["home"],
  });
  expect(app.shows("text:Export diagnostics bundle")).toBe(false);
});

test("the trajectories row ticks every session in the range from none or some, clears them from all, and drops a session that leaves the range", async () => {
  const app = await open(FIXTURE, at("picks"));
  await app.press("label:Export");
  await app.press("label:Export diagnostics bundle…");
  await app.waitFor("text:2 sessions · 6.0 KB");
  expect(app.shows("label:Fix the login redirect")).toBe(false);
  await app.press("label:Trajectories");
  await app.waitFor("text:2 of 2 · 6.0 KB");
  expect(app.accessibility("label:Trajectories")?.checked).toBe("true");
  await app.press("label:Show sessions");
  await app.press("label:Rename the settings page");
  await app.waitFor("text:1 of 2 · 2.0 KB");
  expect(app.accessibility("label:Trajectories")?.checked).toBe("mixed");
  await app.press("label:Trajectories");
  await app.waitFor("text:2 of 2 · 6.0 KB");
  await app.press("label:Trajectories");
  await app.waitFor("text:2 sessions · 6.0 KB");
  expect(app.accessibility("label:Fix the login redirect")?.checked).toBe(
    "false",
  );
  await app.press("label:Trajectories");
  await app.waitFor("text:2 of 2 · 6.0 KB");
  await app.press("label:Last 24 hours");
  await app.waitFor("text:1 of 1 · 2.0 KB");
  await app.press("label:Last 3 days");
  await app.waitFor("text:1 of 2 · 2.0 KB");
});

test("a bundle's preview shows the text that is saved", async () => {
  const saved: unknown[][] = [];
  const app = await open(FIXTURE, {
    ...at("picks"),
    modules: {
      "nsh-file-dialogs": {
        "FileDialogs.available": () => true,
        "FileDialogs.save": (...args: unknown[]) => {
          saved.push(args);
          return "/Users/jo/Desktop/eta-diagnostics.json";
        },
      },
    },
  });
  await app.press("label:Export");
  await app.press("label:Export diagnostics bundle…");
  await app.waitUntil(() =>
    app.texts().some((text) => text.startsWith("About ")),
  );
  await app.press("label:Preview");
  await app.waitUntil(() =>
    app.texts().some((text) => text.includes('"redactions"')),
  );
  const shown = app.texts().find((text) => text.includes('"redactions"'));
  await app.press("label:Save…");
  await app.waitFor("text:Diagnostics bundle saved");
  expect(saved[0]![1]).toBe(shown);
});

test("a save the user cancels says nothing", async () => {
  let asked = 0;
  const app = await open(FIXTURE, {
    ...SIZE,
    modules: {
      "nsh-file-dialogs": {
        "FileDialogs.available": () => true,
        "FileDialogs.save": () => {
          asked += 1;
          return null;
        },
      },
    },
  });
  await app.press("label:Export");
  await app.press("label:Export diagnostics bundle…");
  await app.waitUntil(() => asked === 1);
  await app.press("label:Export");
  expect(app.shows("text:Diagnostics bundle saved")).toBe(false);
});
