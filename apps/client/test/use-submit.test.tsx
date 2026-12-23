import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

const start = async () => {
  const app = await open("./fixtures/use-submit.tsx", {
    width: 900,
    height: 900,
  });
  await app.waitFor("text:row:todo");
  return app;
};

const line = (app: App, prefix: string) =>
  app.texts().find((text) => text.startsWith(prefix)) ?? "";

const events = (app: App) => line(app, "log:").slice(4).split(" ");

const sent = async (app: App, count: number) => {
  await app.waitFor(`text:attempts:${count}`);
};

test("a second run in the same press is turned away until the first settles", async () => {
  const app = await start();
  await app.press("label:one twice");
  await sent(app, 1);
  await app.waitFor("text:one:true:none");
  expect(events(app)).toEqual(["now:true", "one#2=false"]);

  await app.press("label:resolve");
  await app.waitFor("text:one:false:none");
  await app.waitUntil(() => events(app).includes("one#1=true"));
  expect(events(app)).toContain("one#1:ok");
  expect(app.shows("text:attempts:1")).toBe(true);

  await app.press("label:one");
  await sent(app, 2);
  await app.press("label:refuse");
  await app.waitUntil(() => events(app).includes("one=false"));
  await app.press("label:one");
  await sent(app, 3);
});

test("a failure is the thrown object itself and is never shown as idle without it", async () => {
  const app = await start();
  await app.press("label:one");
  await sent(app, 1);
  await app.press("label:refuse");
  await app.waitFor(
    "text:one:false:wire|same|the task is archived|task_archived",
  );
  await app.waitUntil(() => events(app).includes("one=false"));
  expect(line(app, "log:")).toContain("one:fail:wire|same|");
  await app.press("label:show frames");
  expect(line(app, "frames:")).toBe("frames:false,false true,false false,true");

  await app.press("label:one clear");
  await app.waitFor("text:one:false:none");

  await app.press("label:one");
  await sent(app, 2);
  await app.press("label:break");
  await app.waitFor(
    "text:one:false:plain|same|Connect to an Eta host first.|-",
  );
});

test("banner failures use the error bar without a toast and the next run clears it", async () => {
  const app = await start();
  await app.press("label:one");
  await sent(app, 1);
  await app.press("label:refuse");
  await app.waitFor("text:banner:the task is archived");
  expect(app.shows("text:toasts:0")).toBe(true);

  await app.press("label:one");
  await app.waitFor("text:banner:");
  await app.waitFor("text:one:true:none");
  await app.press("label:resolve");
  await app.waitFor("text:one:false:none");
  expect(app.shows("text:banner:")).toBe(true);

  await app.press("label:one");
  await sent(app, 3);
  await app.press("label:drop");
  await app.waitUntil(() => line(app, "detail:") === "detail:Connection lost");
  expect(line(app, "banner:")).not.toBe("banner:Connection lost");
  expect(app.shows("text:toasts:0")).toBe(true);

  await app.press("label:loud");
  await sent(app, 4);
  await app.press("label:refuse");
  await app.waitFor("text:toasts:1");
});

test("a lock per key blocks the same key only", async () => {
  const app = await start();
  await app.press("label:each");
  await sent(app, 2);
  expect(line(app, "calls:")).toBe("calls:tasks.rerun:a,tasks.rerun:b");
  await app.waitFor("text:each:true,true,true");
  await app.press("label:resolve");
  await app.waitFor("text:each:false,true,true");
  await app.press("label:resolve");
  await app.waitFor("text:each:false,false,false");
  expect(events(app)).toEqual(["a2=false", "a1=true", "b1=true"]);
});

test("an open lock sends both and stays pending until both settle", async () => {
  const app = await start();
  await app.press("label:open");
  await sent(app, 2);
  await app.press("label:resolve");
  await app.waitUntil(() => events(app).includes("o1=true"));
  expect(app.shows("text:open:true")).toBe(true);
  await app.press("label:resolve");
  await app.waitFor("text:open:false");
});

test("a shared lock blocks the others without touching them, and frees before the handlers", async () => {
  const app = await start();
  await app.press("label:second");
  await sent(app, 1);
  await app.press("label:refuse");
  await app.waitUntil(() => events(app).includes("second=false"));

  await app.press("label:first then chain");
  await sent(app, 2);
  await app.waitFor("text:shared:true,false,true");
  const before = events(app).length;
  await app.press("label:banner stays");
  await app.press("label:second");
  await app.waitUntil(() => events(app).length > before);
  expect(events(app).slice(before)).toEqual(["second=false"]);
  expect(app.shows("text:attempts:2")).toBe(true);
  expect(app.shows("text:banner:stays")).toBe(true);
  expect(line(app, "second:")).toContain("the task is archived");

  await app.press("label:resolve");
  await sent(app, 3);
  await app.waitFor("text:shared:false,true,true");
  await app.press("label:resolve");
  await app.waitFor("text:shared:false,false,false");
});

test("a dropped connection fails at once, is not replayed, and blocks only for the same wire", async () => {
  const app = await start();
  await app.press("label:offline");
  await app.press("label:one");
  await sent(app, 1);
  await app.press("label:drop");
  await app.waitFor("text:disconnected:true");
  await app.press("label:online");
  await app.waitFor("text:disconnected:false");
  await app.wait(150);
  expect(app.shows("text:attempts:1")).toBe(true);

  await app.press("label:offline");
  await app.press("label:one");
  await sent(app, 2);
  await app.press("label:other wire");
  await app.press("label:drop");
  await app.waitUntil(() => line(app, "banner:") !== "banner:");
  expect(app.shows("text:disconnected:false")).toBe(true);
});

test("useSubmit stays on the socket while the same factory under useMutation takes HTTP", async () => {
  const app = await start();
  await app.press("label:http");
  await app.press("label:one");
  await sent(app, 1);
  await app.press("label:resolve");
  await app.waitFor("text:one:false:none");
  expect(app.shows("text:fetches:0")).toBe(true);
  await app.press("label:raw");
  await app.waitFor("text:fetches:1");
  expect(app.shows("text:attempts:1")).toBe(true);
});

test("the factory's optimistic row is shown while in flight and rolled back on failure", async () => {
  const app = await start();
  await app.press("label:update");
  await app.waitFor("text:row:in_progress");
  await sent(app, 1);
  await app.press("label:refuse");
  await app.waitFor("text:row:todo");
  await app.waitFor("text:update:false");
});

test("an operation without variables runs with and without handlers", async () => {
  const app = await start();
  await app.press("label:void");
  await sent(app, 1);
  await app.press("label:resolve");
  await app.waitUntil(() => events(app).includes("void=true"));
  await app.press("label:void with handlers");
  await sent(app, 2);
  await app.press("label:resolve");
  await app.waitUntil(() => events(app).includes("void:ok"));
});

test("settling after unmount still calls the handlers and ends the run", async () => {
  const app = await start();
  await app.press("label:one");
  await sent(app, 1);
  await app.press("label:unmount");
  await app.press("label:resolve");
  await app.waitUntil(() => events(app).includes("one=true"));
  expect(events(app)).toContain("one:ok");
});

test("a run started after unmount still sends, locks, calls handlers and reports", async () => {
  const app = await start();
  await app.press("label:unmount");
  await app.press("label:late twice");
  await sent(app, 1);
  await app.waitUntil(() => events(app).includes("late#2=false"));
  await app.press("label:refuse");
  await app.waitUntil(() => events(app).includes("late#1=false"));
  expect(line(app, "log:")).toContain("late#1:fail:wire|same|");
  await app.waitFor("text:banner:the task is archived");

  await app.press("label:late twice");
  await sent(app, 2);
  await app.press("label:resolve");
  await app.waitUntil(() => events(app).includes("late#1:ok"));
  await app.press("label:count cache");
  await app.waitFor("text:cached:0");
});

test("a finished submit leaves nothing in the mutation cache once unmounted", async () => {
  const app = await start();
  await app.press("label:one");
  await sent(app, 1);
  await app.press("label:resolve");
  await app.waitUntil(() => events(app).includes("one=true"));
  await app.press("label:open");
  await sent(app, 3);
  await app.press("label:refuse");
  await app.press("label:resolve");
  await app.waitFor("text:open:false");
  await app.press("label:one");
  await sent(app, 4);
  await app.press("label:unmount");
  await app.press("label:resolve");
  await app.waitUntil(
    () => events(app).filter((event) => event === "one=true").length === 2,
  );
  await app.wait(50);
  await app.press("label:count cache");
  await app.waitFor("text:cached:0");
});

test("the cache count does see a plain mutation that was kept", async () => {
  const app = await start();
  await app.press("label:raw");
  await sent(app, 1);
  await app.press("label:resolve");
  await app.press("label:unmount");
  await app.press("label:count cache");
  await app.waitFor("text:cached:1");
});

test("the factory's invalidated queries are read again after a success", async () => {
  const app = await start();
  await app.waitFor("text:counted:1");
  await app.press("label:counted");
  await sent(app, 1);
  expect(app.shows("text:counted:1")).toBe(true);
  await app.press("label:resolve");
  await app.waitFor("text:counted:2");
});

test("a submit after the host changed leaves nothing in the new cache", async () => {
  const app = await start();
  await app.press("label:one");
  await sent(app, 1);
  await app.press("label:resolve");
  await app.waitUntil(() => events(app).includes("one=true"));

  await app.press("label:other host");
  await app.press("label:one");
  await sent(app, 2);
  await app.press("label:resolve");
  await app.waitUntil(
    () => events(app).filter((event) => event === "one=true").length === 2,
  );
  await app.press("label:count cache");
  await app.waitFor("text:cached:0");
});

test("nothing runs between the lock coming free and the handler", async () => {
  const app = await start();
  await app.press("label:gap");
  await sent(app, 1);
  await app.press("label:resolve");
  await app.waitUntil(() => events(app).includes("micro"));
  await app.press("label:gap");
  await sent(app, 2);
  await app.press("label:refuse");
  await app.waitUntil(
    () => events(app).filter((event) => event === "micro").length === 2,
  );
  const order = events(app)
    .filter((event) => event === "micro" || event.startsWith("gap:"))
    .map((event) => event.split(":").slice(0, 2).join(":"));
  expect(order).toEqual(["gap:ok", "micro", "gap:fail", "micro"]);
});

test("a key names what is in flight without widening what the lock lets through", async () => {
  const app = await start();
  await app.press("label:own key");
  await sent(app, 1);
  await app.waitFor("text:own key:true,false,true");
  await app.press("label:resolve");
  await app.waitFor("text:own key:false,false,false");
  expect(events(app)).toEqual(["k2=false", "k1=true"]);

  await app.press("label:shared key");
  await sent(app, 2);
  await app.waitFor("text:shared key:true,false,true");
  await app.press("label:resolve");
  await app.waitFor("text:shared key:false,false,false");
  expect(events(app).slice(2)).toEqual(["s2=false", "s1=true"]);
  expect(app.shows("text:attempts:2")).toBe(true);
});

test("onSettled follows success or failure, and not a run that was turned away", async () => {
  const app = await start();
  await app.press("label:settle twice");
  await sent(app, 1);
  await app.waitUntil(() => events(app).includes("t2=false"));
  expect(events(app)).toEqual(["t2=false"]);
  await app.press("label:resolve");
  await app.waitUntil(() => events(app).includes("t1=true"));
  expect(events(app)).toEqual(["t2=false", "t1:ok", "t1:settled", "t1=true"]);

  await app.press("label:settle twice");
  await sent(app, 2);
  await app.press("label:refuse");
  await app.waitUntil(
    () => events(app).filter((event) => event === "t1=false").length === 1,
  );
  const after = events(app).slice(5).join(" ");
  expect(after.indexOf("t1:fail:")).toBeLessThan(after.indexOf("t1:settled"));
  expect(after).toContain("t1:fail:");
  expect(after).not.toContain("t2:settled");
});

test("a settled submit leaves the cache while the one still in flight stays", async () => {
  const app = await start();
  await app.press("label:open a b");
  await sent(app, 2);
  await app.press("label:list cache");
  await app.waitFor("text:held:pending:a,pending:b");
  await app.press("label:resolve");
  await app.waitUntil(() => events(app).includes("oa=true"));
  await app.press("label:list cache");
  await app.waitFor("text:held:pending:b");
  await app.press("label:refuse");
  await app.waitUntil(() => events(app).includes("ob=false"));
  await app.press("label:list cache");
  await app.waitFor("text:held:");
});

test("no timer keeps what was submitted after it settled", async () => {
  const app = await start();
  await app.press("label:one");
  await sent(app, 1);
  await app.press("label:time in cache");
  await app.waitFor("text:kept for:Infinity");
});

test("submits in flight across a host change all land, each leaving its own cache", async () => {
  const app = await start();
  await app.press("label:open a b");
  await sent(app, 2);
  await app.press("label:other host");
  await app.press("label:open a b");
  await sent(app, 4);
  await app.press("label:list cache");
  await app.waitFor("text:held:pending:a,pending:b");

  await app.press("label:resolve");
  await app.press("label:resolve");
  await app.waitUntil(() => events(app).includes("ob=true"));
  expect(events(app)).toEqual(["oa:ok", "oa=true", "ob:ok", "ob=true"]);
  await app.press("label:list cache");
  await app.waitFor("text:held:pending:a,pending:b");

  await app.press("label:resolve");
  await app.press("label:resolve");
  await app.waitUntil(() => events(app).length === 8);
  await app.press("label:list cache");
  await app.waitFor("text:held:");
});
