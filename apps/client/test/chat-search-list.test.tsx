import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/chat-search-list.tsx";
const phone = { width: 390, height: 844 };
const tablet = { width: 834, height: 1112 };
const desktop = { width: 1440, height: 900 };

const search = "label:Search conversations";
const input = "label:Search groups and messages";
const list = "id:chat-list";
const releaseRow = "id:chat-list >> label:Release";
const hit = (id: string) => `id:search-hit-${id}`;
const tooLong = "text:Keep the search to 200 characters or fewer";
const retry = "id:chat-list >> label:Retry";

async function start(
  scenario: string,
  size: { width: number; height: number },
  options: { clock?: Record<string, never> } = {},
) {
  const app = await open(fixture, {
    ...size,
    locale: "en-US",
    urlScheme: `eta://fixture/${scenario}`,
    ...options,
  });
  await app.waitFor(releaseRow);
  return app;
}

async function openSearch(app: Awaited<ReturnType<typeof start>>) {
  await app.press(search);
  await app.waitFor(input);
}

const requestCount = (app: Awaited<ReturnType<typeof start>>) =>
  Number(
    app
      .texts()
      .find((text) => text.startsWith("requests: "))
      ?.slice("requests: ".length),
  );

const lastSearch = (app: Awaited<ReturnType<typeof start>>) =>
  JSON.parse(
    app
      .texts()
      .find((text) => text.startsWith("last search: "))!
      .slice("last search: ".length),
  );

const lastHistory = (app: Awaited<ReturnType<typeof start>>) =>
  JSON.parse(
    app
      .texts()
      .find((text) => text.startsWith("last history: "))!
      .slice("last history: ".length),
  );

test("on a phone the search button opens the input under the list, and a second press closes it", async () => {
  const app = await start("ok", phone);
  expect(app.shows(input)).toBe(false);
  await openSearch(app);
  await app.press(search);
  await app.waitUntil(() => !app.shows(input));
});

test("on a tablet the search button opens the input under the list, and a second press closes it", async () => {
  const app = await start("ok", tablet);
  expect(app.shows(input)).toBe(false);
  await openSearch(app);
  await app.press(search);
  await app.waitUntil(() => !app.shows(input));
});

test("on a desktop the search button sits by the new group button and opens the input", async () => {
  const app = await start("ok", desktop);
  expect(app.shows(input)).toBe(false);
  await openSearch(app);
  expect(app.shows("text:GROUPS")).toBe(true);
  await app.press(search);
  await app.waitUntil(() => !app.shows(input));
  expect(app.shows("text:GROUPS")).toBe(true);
});

test("on a tablet folding the list while searching ends the search", async () => {
  const app = await start("ok", tablet);
  await openSearch(app);
  await app.press("label:Collapse sidebar");
  await app.press("label:Expand sidebar");
  expect(app.shows(input)).toBe(false);
  expect(app.shows(releaseRow)).toBe(true);
});

test("on a desktop collapsing the sidebar while searching hides the search button and ends the search", async () => {
  const app = await start("ok", desktop);
  await openSearch(app);
  await app.press("label:Collapse sidebar");
  await app.waitUntil(() => !app.shows(input));
  expect(app.shows(search)).toBe(false);
  await app.press("label:Expand sidebar");
  expect(app.shows(search)).toBe(true);
});

test("Escape clears the text first, and a second Escape closes the input", async () => {
  const app = await start("ok", desktop);
  await openSearch(app);
  await app.type(input, "ship");
  await app.keyboard.press("escape");
  await app.waitUntil(() => app.value(input) === "");
  expect(app.shows(input)).toBe(true);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows(input));
});

test("clearing the input goes back to the plain list", async () => {
  const app = await start("ok", desktop);
  await openSearch(app);
  await app.type(input, "ship");
  await app.waitFor(hit("m10"));
  await app.clear(input);
  await app.waitUntil(() => !app.shows("text:MESSAGES"));
  expect(app.shows(releaseRow)).toBe(true);
});

test("a host that cannot search filters by name only and sends no request", async () => {
  const app = await start("unsupported", desktop);
  await openSearch(app);
  await app.type(input, "rel");
  await app.waitFor(releaseRow);
  expect(app.shows("text:MESSAGES")).toBe(false);
  await app.clear(input);
  await app.type(input, "ship");
  await app.waitUntil(() => !app.shows(releaseRow));
  expect(app.shows("text:MESSAGES")).toBe(false);
  expect(requestCount(app)).toBe(0);
});

test("the results show each section that has something, under its heading", async () => {
  const app = await start("ok", desktop);
  await openSearch(app);
  await app.type(input, "ship");
  await app.waitFor(hit("m10"));
  expect(app.shows("text:MESSAGES")).toBe(true);
  expect(app.shows("text:IN ARCHIVED GROUPS")).toBe(true);
  expect(app.shows(hit("m12"))).toBe(true);
  expect(app.shows(hit("m4"))).toBe(true);
  expect(app.shows("text:GROUPS")).toBe(false);
});

test("a group whose name matches is listed first, under Groups", async () => {
  const app = await start("ok", desktop);
  await openSearch(app);
  await app.type(input, "rel");
  await app.waitFor(hit("m10"));
  expect(app.shows("text:GROUPS")).toBe(true);
  const group = app.layout(releaseRow);
  const message = app.layout(hit("m10"));
  expect(group).not.toBe(null);
  expect(message).not.toBe(null);
  expect(group!.y).toBeLessThan(message!.y);
});

test("a message row says the group, who said it and the snippet, with ellipses where the text goes on", async () => {
  const app = await start("ok", desktop);
  await openSearch(app);
  await app.type(input, "ship");
  await app.waitFor(hit("m10"));
  expect(app.accessibility(hit("m10"))?.label).toBe(
    "Release, Ada: …We will ship it on Friday, and…",
  );
  expect(app.accessibility(hit("m12"))?.label).toBe(
    "Release, You: Ｓｈｉｐ the fix",
  );
  expect(app.accessibility(hit("m4"))?.label).toBe("Old, You: shipping notes");
});

test("the matched part of a snippet is marked, with the host's folding of the query", async () => {
  const app = await start("ok", desktop);
  await openSearch(app);
  await app.type(input, "ship");
  await app.waitFor(hit("m12"));
  expect(app.spanStyle("text:Ｓｈｉｐ").backgroundColor).not.toBe(null);
  expect(app.spanStyle(`${hit("m10")} >> text:ship`).backgroundColor).not.toBe(
    null,
  );
});

test("a message row's text is one line high, the same as a group row", async () => {
  const app = await start("ok", desktop);
  await openSearch(app);
  await app.type(input, "rel");
  await app.waitFor(hit("m10"));
  const row = app.layout(hit("m10"));
  const group = app.layout(releaseRow);
  expect(row!.height).toBe(group!.height);
});

test("pressing a message opens its group at that message, and the search stays as it was", async () => {
  const app = await start("ok", desktop);
  await openSearch(app);
  await app.type(input, "ship");
  await app.waitFor(hit("m10"));
  await app.press(hit("m10"));
  await app.waitUntil(() => lastHistory(app)?.aroundSeq === 10);
  expect(lastHistory(app)).toEqual({
    conversationId: "release",
    aroundSeq: 10,
  });
  expect(app.value(input)).toBe("ship");
  expect(app.shows("text:MESSAGES")).toBe(true);
  expect(app.accessibility(hit("m10"))?.selected).toBe(true);
});

test("pressing a group in the results opens it, and the search stays", async () => {
  const app = await start("ok", desktop);
  await openSearch(app);
  await app.type(input, "rel");
  await app.waitFor(hit("m10"));
  await app.press(releaseRow);
  expect(app.value(input)).toBe("rel");
  expect(app.shows(hit("m10"))).toBe(true);
});

test("a search waits for a pause before it is sent, and sends the whole query", async () => {
  const app = await start("ok", desktop, { clock: {} });
  await openSearch(app);
  await app.type(input, "ship");
  expect(requestCount(app)).toBe(0);
  await app.wait(250);
  expect(requestCount(app)).toBe(1);
  expect(lastSearch(app)).toEqual({ query: "ship" });
});

test("a search for one character is sent", async () => {
  const app = await start("ok", desktop, { clock: {} });
  await openSearch(app);
  await app.type(input, "r");
  await app.wait(250);
  expect(lastSearch(app)).toEqual({ query: "r" });
});

test("scrolled to the end, the list asks for the next page with its cursor and the rows join it", async () => {
  const app = await start("paged", desktop);
  await openSearch(app);
  await app.type(input, "ship");
  await app.waitFor(hit("a1"));
  expect(app.shows(hit("b1"))).toBe(false);
  await app.scroll(list, 5000);
  await app.waitFor(hit("b1"));
  expect(requestCount(app)).toBe(2);
  expect(lastSearch(app)).toEqual({ query: "ship", cursor: "p2" });
});

test("a page with no hits but a cursor is followed without scrolling", async () => {
  const app = await start("empty-then-hit", desktop);
  await openSearch(app);
  await app.type(input, "ship");
  await app.waitFor(hit("m40"));
  expect(requestCount(app)).toBe(4);
  expect(lastSearch(app)).toEqual({ query: "ship", cursor: "e3" });
});

test("after 20 empty pages in a row the search stops, says it has not finished, and Keep searching goes on", async () => {
  const app = await start("always-empty", desktop);
  await openSearch(app);
  await app.type(input, "zzz");
  await app.waitFor(
    "text:Nothing yet for “zzz”. Earlier messages have not been searched.",
  );
  await app.wait(400);
  expect(requestCount(app)).toBe(21);
  expect(app.shows("text:Nothing matches “zzz”")).toBe(false);
  await app.press("label:Keep searching");
  await app.waitUntil(() => requestCount(app) === 42);
  await app.waitFor(
    "text:Nothing yet for “zzz”. Earlier messages have not been searched.",
  );
});

test("a search with no hits and no cursor says nothing matches at once", async () => {
  const app = await start("nothing", desktop);
  await openSearch(app);
  await app.type(input, "qqq");
  await app.waitFor("text:Nothing matches “qqq”");
  expect(requestCount(app)).toBe(1);
});

test("a failed search says so where the messages are, the groups still show, and Retry sends it again", async () => {
  const app = await start("fail", desktop);
  await openSearch(app);
  await app.type(input, "release");
  await app.waitFor("text:Search didn't finish");
  expect(app.shows(releaseRow)).toBe(true);
  await app.press(retry);
  await app.waitFor(hit("m50"));
  expect(requestCount(app)).toBe(2);
});

test("a query over 200 characters is not sent, and the list says so", async () => {
  const app = await start("ok", desktop);
  await openSearch(app);
  await app.type(input, "a".repeat(201));
  await app.waitFor(tooLong);
  expect(requestCount(app)).toBe(0);
});

test("a message the host gives twice is listed once", async () => {
  const app = await start("dupes", desktop);
  await openSearch(app);
  await app.type(input, "ship");
  await app.waitFor(hit("a1"));
  await app.scroll(list, 5000);
  await app.waitFor(hit("b1"));
  expect(app.count(hit("a30"))).toBe(1);
});

test("the indexing progress shows a line after the results", async () => {
  const app = await start("indexing", desktop);
  await openSearch(app);
  await app.type(input, "ship");
  await app.waitFor("text:Older messages are still being indexed");
  expect(app.shows(hit("m10"))).toBe(true);
});

test("a first page that leaves the list short is followed by the next page without a scroll", async () => {
  const app = await start("short-pages", desktop);
  await openSearch(app);
  await app.type(input, "ship");
  await app.waitFor(hit("b1"));
  expect(requestCount(app)).toBe(2);
  expect(lastSearch(app)).toEqual({ query: "ship", cursor: "s2" });
  expect(app.shows(hit("a1"))).toBe(true);
  expect(app.shows(hit("a2"))).toBe(true);
});

test("once a page makes the list taller than the screen, the next page waits for a scroll", async () => {
  const app = await start("short-then-tall", desktop);
  await openSearch(app);
  await app.type(input, "ship");
  await app.waitFor(hit("x1"));
  await app.wait(400);
  expect(requestCount(app)).toBe(2);
  expect(app.shows(hit("z1"))).toBe(false);
  await app.scroll(list, 5000);
  await app.waitFor(hit("z1"));
  expect(requestCount(app)).toBe(3);
  expect(lastSearch(app)).toEqual({ query: "ship", cursor: "t3" });
});

test("a list that fits and has no cursor asks for nothing more", async () => {
  const app = await start("ok", desktop);
  await openSearch(app);
  await app.type(input, "ship");
  await app.waitFor(hit("m10"));
  await app.wait(400);
  expect(requestCount(app)).toBe(1);
});

test("on a phone, a group whose name matches is listed under Groups, and pressing it opens the group", async () => {
  const app = await start("ok", phone);
  await openSearch(app);
  await app.type(input, "rel");
  await app.waitFor(releaseRow);
  expect(app.shows("text:GROUPS")).toBe(true);
  await app.press(releaseRow);
  await app.waitUntil(() => !app.shows(input));
  expect(app.shows("label:Back")).toBe(true);
});

test("on a desktop, the search button puts the cursor in its input: typing goes there", async () => {
  const app = await start("ok", desktop);
  await app.press(search);
  await app.waitFor(input);
  await app.keyboard.press("s");
  await app.waitUntil(() => app.value(input) === "s");
});

test("on a phone, the search button puts the cursor in its input: typing goes there", async () => {
  const app = await start("ok", phone);
  await app.press(search);
  await app.waitFor(input);
  await app.keyboard.press("s");
  await app.waitUntil(() => app.value(input) === "s");
});

test("on a tablet, the search button puts the cursor in its input: typing goes there", async () => {
  const app = await start("ok", tablet);
  await app.press(search);
  await app.waitFor(input);
  await app.keyboard.press("s");
  await app.waitUntil(() => app.value(input) === "s");
});

test("on a phone, back from a message returns to the results with the query, the rows and the scroll position", async () => {
  const app = await start("paged", phone);
  await openSearch(app);
  await app.type(input, "ship");
  await app.waitFor(hit("a1"));
  await app.scroll(list, 5000);
  await app.waitFor(hit("b2"));
  const before = app.layout(hit("b2"))!.y;
  await app.press(hit("b1"));
  await app.waitUntil(() => !app.shows(input));
  await app.press("label:Back");
  await app.waitFor(input);
  expect(app.value(input)).toBe("ship");
  expect(app.shows(hit("b1"))).toBe(true);
  expect(app.layout(hit("b2"))!.y).toBe(before);
});

test("a stopped search with a group name matching shows Keep searching at the end of the list, not the explanation", async () => {
  const app = await start("always-empty", desktop);
  await openSearch(app);
  await app.type(input, "rel");
  await app.waitFor(releaseRow);
  await app.waitUntil(() => requestCount(app) === 21);
  await app.waitFor("label:Keep searching");
  expect(app.texts().some((text) => text.startsWith("Nothing yet"))).toBe(
    false,
  );
});

test("a stopped search with hits shows Keep searching under them, and pressing it goes on from the cursor", async () => {
  const app = await start("hit-then-empty", desktop);
  await openSearch(app);
  await app.type(input, "ship");
  await app.waitFor(hit("h1"));
  await app.waitFor("label:Keep searching");
  const stopped = requestCount(app);
  expect(app.texts().some((text) => text.startsWith("Nothing yet"))).toBe(
    false,
  );
  await app.press("label:Keep searching");
  await app.waitUntil(() => requestCount(app) === stopped + 21);
  await app.waitFor("label:Keep searching");
});

test("a search that ends without a cursor shows no Keep searching", async () => {
  const app = await start("hit-then-end", desktop);
  await openSearch(app);
  await app.type(input, "ship");
  await app.waitFor(hit("h1"));
  await app.wait(400);
  expect(requestCount(app)).toBe(2);
  expect(app.shows("label:Keep searching")).toBe(false);
  expect(app.texts().some((text) => text.startsWith("Nothing yet"))).toBe(
    false,
  );
});

test("a message shown for one query is shown again for the next query that finds it", async () => {
  const app = await start("ok", desktop);
  await openSearch(app);
  await app.type(input, "ship");
  await app.waitFor(hit("m10"));
  await app.clear(input);
  await app.type(input, "shipping");
  await app.waitUntil(() => requestCount(app) === 2);
  await app.waitFor(hit("m10"));
});

test("Escape after the search input has lost focus leaves the search, its text and its results as they were", async () => {
  const app = await start("ok", desktop);
  await openSearch(app);
  await app.type(input, "ship");
  await app.waitFor(hit("m10"));
  await app.press(hit("m10"));
  await app.waitUntil(() => lastHistory(app)?.aroundSeq === 10);
  await app.keyboard.press("enter");
  await app.keyboard.press("escape");
  await app.wait(300);
  expect(app.value(input)).toBe("ship");
  expect(app.shows(hit("m10"))).toBe(true);
  expect(app.shows(input)).toBe(true);
});

test("on a tablet with Settings open over the list, the search is not the layer the back key closes, and its text stays", async () => {
  const app = await start("ok", tablet);
  await openSearch(app);
  await app.type(input, "ship");
  await app.waitFor(hit("m10"));
  await app.waitFor("text:top:dismissable");
  await app.press("label:Settings");
  await app.waitFor("text:top:blocked");
  await app.press("label:Back");
  await app.waitFor("text:top:dismissable");
  expect(app.value(input)).toBe("ship");
  expect(app.shows(hit("m10"))).toBe(true);
});

test("with no search open, coming back to the group list starts it at the top, as before", async () => {
  const app = await start("many-groups", phone);
  const top = app.layout(releaseRow)!.y;
  await app.scroll(list, 5000);
  await app.waitUntil(() => app.layout(releaseRow)!.y < top);
  await app.press("label:Team 20");
  await app.waitFor("label:Back");
  await app.press("label:Back");
  await app.waitFor(releaseRow);
  expect(app.layout(releaseRow)!.y).toBe(top);
});
