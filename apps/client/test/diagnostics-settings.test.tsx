import { expect, open, test } from "nsh/test";

const SIZE = { width: 768, height: 640, locale: "en-US" };
const PHONE = { width: 390, height: 844, locale: "en-US" };
const FIXTURE = "./fixtures/diagnostics-settings.tsx";

const at = (page: string) => ({ ...SIZE, urlScheme: `eta://test/${page}` });

test("the entries are listed and one opens in place to all it says", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.waitFor("text:host started");
  await app.press("text:slow page");
  await app.waitFor("label:Copy as JSON");
  await app.press("label:Copy as JSON");
  await app.waitUntil(() => app.clipboard()?.includes('"slow page"') === true);
});

test("an opened entry shows its detail and its attributes", async () => {
  const app = await open(FIXTURE, SIZE);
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
  await app.waitFor("text:host started");
  await app.press("label:Level");
  await app.press("label:Warnings and errors");
  await app.waitFor("text:host started", { state: "gone" });
  expect(app.shows("text:slow page")).toBe(true);
});

test("a search that matches nothing says so and can be undone", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.waitFor("text:host started");
  await app.type("label:Search logs", "no such words");
  await app.waitFor("text:No entries match");
  await app.press("label:Show all");
  await app.waitFor("text:host started");
});

test("the late answer of an earlier search is dropped", async () => {
  const app = await open(FIXTURE, at("held"));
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

test("a problem narrows the log to its entries, and removing the chip shows all again", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.waitFor("text:host started");
  await app.press("role:tab[Problems]");
  await app.waitFor("text:2 times");
  await app.press("text:2 times");
  await app.waitFor("label:Show all entries");
  await app.waitFor("text:host started", { state: "gone" });
  expect(app.shows("text:slow page")).toBe(false);
  await app.press("label:Show all entries");
  await app.waitFor("text:host started");
});

test("no problems says that nothing has gone wrong", async () => {
  const app = await open(FIXTURE, at("clean"));
  await app.press("role:tab[Problems]");
  await app.waitFor("text:Nothing has gone wrong");
});

test("Load more appends older entries and goes away with the last of them", async () => {
  const app = await open(FIXTURE, at("many"));
  await app.waitFor("text:entry 103");
  await app.scroll("text:entry 103", 4000);
  await app.waitFor("label:Load more");
  await app.press("label:Load more");
  await app.waitFor("text:entry 1");
  await app.waitFor("label:Load more", { state: "gone" });
});

test("a new entry appears by itself and an opened one stays open", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.waitFor("text:slow page");
  await app.press("text:slow page");
  await app.waitFor("label:Copy as JSON");
  await app.press("label:Log one more");
  await app.waitFor("text:just now");
  expect(app.shows("label:Copy as JSON")).toBe(true);
});

test("a new entry does not move what a reader further down is looking at", async () => {
  const app = await open(FIXTURE, at("many"));
  await app.waitFor("text:entry 103");
  await app.scroll("text:entry 103", 600);
  await app.waitFor("text:entry 78");
  const before = app.layout("text:entry 78")?.y;
  await app.press("label:Log one more");
  await app.waitFor("text:2 reads");
  expect(app.layout("text:entry 78")?.y).toBe(before);
});

test("Copy report puts the host's report on the clipboard", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.press("label:Log actions");
  await app.press("label:Copy report");
  await app.waitUntil(() => app.clipboard() === "eta report");
});

test("Clear asks first, and then the log is empty", async () => {
  const app = await open(FIXTURE, SIZE);
  await app.waitFor("text:host started");
  await app.press("label:Log actions");
  await app.press("label:Clear…");
  await app.waitFor("text:Clear logs and runs?");
  expect(app.shows("text:host started")).toBe(true);
  await app.press("label:Clear");
  await app.waitFor("text:Nothing logged yet");
});

test("on a phone the log opens too", async () => {
  const app = await open(FIXTURE, PHONE);
  await app.waitFor("text:host started");
});

test("a host without diagnostics asks to be updated", async () => {
  const app = await open(FIXTURE, at("old"));
  await app.waitFor("text:Update the host to see its logs and runs.");
});
