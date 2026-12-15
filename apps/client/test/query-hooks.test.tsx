import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/query-hooks.tsx";

test("useQuery deduplicates concurrent observers, hits staleTime cache, refetches after expiry, and preserves keepPreviousData", async () => {
  const app = await open(fixture, {
    width: 900,
    height: 700,
    clock: { time: 1000 },
  });

  await app.waitFor("text:q1:val:alpha");
  expect(app.shows("text:ctxPresent:false")).toBe(true);
  expect(app.shows("text:q2:val:alpha")).toBe(true);
  expect(app.shows("text:q1Settled:ready")).toBe(true);
  // Two concurrent sibling observers share one fetch.
  expect(app.shows("text:itemFetches:1")).toBe(true);

  // Within staleTime (10s): mounting a third observer hits cache with 0 additional fetches.
  await app.wait(4000);
  await app.press("label:Mount third observer");
  await app.waitFor("text:q3:val:alpha");
  expect(app.shows("text:itemFetches:1")).toBe(true);

  // Past staleTime: mounting a fourth observer refetches cleanly.
  await app.wait(8000);
  await app.press("label:Mount fourth observer");
  await app.waitFor("text:itemFetches:2");

  // Reactive key switching keeps previous placeholder data while new query is in flight.
  await app.press("label:Switch to beta deferred");
  await app.waitFor("text:q1Placeholder:true");
  expect(app.shows("text:q1:val:alpha")).toBe(true);
  expect(app.shows("text:q1Fetching:true")).toBe(true);

  await app.press("label:Resolve beta");
  await app.waitFor("text:q1:val:beta");
  expect(app.shows("text:q1Placeholder:false")).toBe(true);
});

test("useInfiniteQuery, useQueries, useSubscription domain ready predicate, and QueryProvider work end-to-end", async () => {
  const app = await open(fixture, {
    width: 900,
    height: 700,
    clock: { time: 1000 },
  });

  await app.waitFor("text:inf:p0-a,p0-b");
  expect(app.shows("text:infHasNext:true")).toBe(true);
  expect(app.shows("text:combined:q1+q2")).toBe(true);
  expect(app.shows("text:memSub:ready")).toBe(true);
  expect(app.shows("text:memEntries:0")).toBe(true);

  // Domain-locked ready predicate ignores summary rows when detail section is absent.
  expect(app.shows("text:taskStatus:loading")).toBe(true);
  expect(app.shows("text:taskTitle:none")).toBe(true);

  await app.press("label:Fetch next infinite page");
  await app.waitFor("text:inf:p0-a,p0-b|p1-c");
  expect(app.shows("text:infHasNext:false")).toBe(true);

  await app.press("label:Add query q3");
  await app.waitFor("text:combined:q1+q2+q3");

  await app.press("label:Push task detail");
  await app.waitFor("text:taskStatus:ready");
  expect(app.shows("text:taskTitle:Real Detail")).toBe(true);

  await app.press("label:Patch optimistic task");
  await app.waitFor("text:taskTitle:Optimistic Detail");
  await app.press("label:Release optimistic");
  await app.waitFor("text:taskTitle:Real Detail");

  // Explicit <QueryProvider> mounts context cleanly.
  await app.press("label:Toggle QueryProvider");
  await app.waitFor("text:ctxPresent:true");
});

test("onlineManager pauses queries when disconnected, resumes on open, retains same-origin cache, and clears across origin switch", async () => {
  const app = await open(fixture, {
    width: 900,
    height: 700,
    clock: { time: 1000 },
  });

  await app.waitFor("text:q1:val:alpha");
  expect(app.shows("text:itemFetches:1")).toBe(true);

  // Transient same-origin reconnect keeps cached data and does not increment fetches.
  await app.press("label:Reconnect same origin");
  await app.waitFor("text:q1:val:alpha");
  expect(app.shows("text:itemFetches:1")).toBe(true);

  // Different host origin isolates and clears old cache, triggering fresh fetch for beta.
  await app.press("label:Switch origin");
  await app.waitFor("text:q1:beta-host:val:alpha");
  expect(app.shows("text:itemFetches:2")).toBe(true);

  // Offline WS pauses new query and resumes automatically when WS transitions to open.
  await app.press("label:Drop offline and mount probe");
  await app.waitFor("text:probePaused:true");
  expect(app.shows("text:probeFetches:0")).toBe(true);
  expect(app.shows("text:probeData:none")).toBe(true);

  await app.press("label:Open connection");
  await app.waitFor("text:probeData:online-ok");
  expect(app.shows("text:probePaused:false")).toBe(true);
  expect(app.shows("text:probeFetches:1")).toBe(true);
});
