import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

const start = async () => {
  const app = await open("./fixtures/use-read.tsx", {
    width: 900,
    height: 900,
  });
  await app.waitFor("text:calls:none");
  return app;
};

const idle = async (app: App) => {
  await app.press("label:cache");
};

const asked = (app: App, calls: string) => app.waitFor(`text:calls:${calls}`);

test("nothing is asked without vars, and changing them never shows or keeps the previous answer", async () => {
  const app = await start();
  expect(app.shows("text:loading:false")).toBe(true);
  await idle(app);
  expect(app.shows("text:calls:none")).toBe(true);

  await app.press("label:a");
  await asked(app, "webhookInfo:a");
  await app.waitFor("text:loading:true");
  await app.press("label:resolve 0");
  await app.waitFor("text:data:/hooks/answer0");
  await app.waitFor("text:loading:false");

  await app.press("label:b");
  await asked(app, "webhookInfo:a,webhookInfo:b");
  expect(app.shows("text:data:-")).toBe(true);
  await app.press("label:none");
  await app.waitFor("text:loading:false");
  await app.press("label:a");
  await asked(app, "webhookInfo:a,webhookInfo:b,webhookInfo:a");
  expect(app.shows("text:data:-")).toBe(true);

  await app.press("label:resolve 1");
  await idle(app);
  expect(app.shows("text:data:-")).toBe(true);
  await app.press("label:resolve 2");
  await app.waitFor("text:data:/hooks/answer2");
});

test("an old failure never replaces the newer target's state", async () => {
  const app = await start();
  await app.press("label:a");
  await asked(app, "webhookInfo:a");
  await app.press("label:b");
  await asked(app, "webhookInfo:a,webhookInfo:b");
  await app.press("label:fail 0");
  await idle(app);
  expect(app.shows("text:error:none")).toBe(true);
  expect(app.shows("text:loading:true")).toBe(true);
  await app.press("label:resolve 1");
  await app.waitFor("text:data:/hooks/answer1");
  expect(app.shows("text:error:none")).toBe(true);
});

test("a remount asks again and leaves nothing in the cache behind", async () => {
  const app = await start();
  await app.press("label:a");
  await asked(app, "webhookInfo:a");
  await app.press("label:resolve 0");
  await app.waitFor("text:data:/hooks/answer0");
  await app.press("label:close");
  await app.waitUntil(() => !app.shows("text:data:/hooks/answer0"));
  await app.press("label:cache");
  await app.waitFor("text:cached:0");
  await app.press("label:open");
  await asked(app, "webhookInfo:a,webhookInfo:a");
  expect(app.shows("text:data:-")).toBe(true);
});

test("a failure is the thrown object, without a toast or banner", async () => {
  const app = await start();
  await app.press("label:a");
  await asked(app, "webhookInfo:a");
  await app.press("label:fail 0");
  await app.waitFor("text:error:wire|same|the routine is gone");
  expect(app.shows("text:loading:false")).toBe(true);
  expect(app.shows("text:data:-")).toBe(true);
  expect(app.shows("text:toasts:0")).toBe(true);
  expect(app.shows("text:banner:")).toBe(true);
  await idle(app);
  expect(app.shows("text:calls:webhookInfo:a")).toBe(true);
});

test("reload keeps the answer, a failed reload keeps it beside the error, a good one clears it", async () => {
  const app = await start();
  await app.press("label:a");
  await asked(app, "webhookInfo:a");
  await app.press("label:resolve 0");
  await app.waitFor("text:data:/hooks/answer0");

  await app.press("label:reload");
  await asked(app, "webhookInfo:a,webhookInfo:a");
  await app.waitFor("text:loading:true");
  expect(app.shows("text:data:/hooks/answer0")).toBe(true);
  await app.press("label:fail 1");
  await app.waitFor("text:error:wire|same|the routine is gone");
  expect(app.shows("text:data:/hooks/answer0")).toBe(true);
  expect(app.shows("text:loading:false")).toBe(true);

  await app.press("label:reload");
  await asked(app, "webhookInfo:a,webhookInfo:a,webhookInfo:a");
  await app.waitFor("text:error:none");
  await app.press("label:resolve 2");
  await app.waitFor("text:data:/hooks/answer2");
  expect(app.shows("text:error:none")).toBe(true);
});

test("the last reload wins, also while the first ask is still out", async () => {
  const app = await start();
  await app.press("label:a");
  await asked(app, "webhookInfo:a");
  await app.press("label:reload");
  await asked(app, "webhookInfo:a,webhookInfo:a");
  await app.press("label:resolve 1");
  await app.waitFor("text:data:/hooks/answer1");
  await app.press("label:resolve 0");
  await idle(app);
  expect(app.shows("text:data:/hooks/answer1")).toBe(true);
});

test("a read that lands after set does not replace it", async () => {
  const app = await start();
  await app.press("label:a");
  await asked(app, "webhookInfo:a");
  await app.press("label:set");
  await app.waitFor("text:data:/hooks/written");
  await app.waitFor("text:loading:false");
  await app.press("label:resolve 0");
  await idle(app);
  expect(app.shows("text:data:/hooks/written")).toBe(true);

  await app.press("label:reload");
  await asked(app, "webhookInfo:a,webhookInfo:a");
  await app.press("label:set");
  await app.press("label:fail 1");
  await idle(app);
  expect(app.shows("text:data:/hooks/written")).toBe(true);
  expect(app.shows("text:error:none")).toBe(true);
});

test("a dropped connection fails at once, and reconnecting asks nothing again", async () => {
  const app = await start();
  await app.press("label:drop");
  await app.press("label:a");
  await app.waitFor("text:error:wire|same|not connected");
  expect(app.shows("text:calls:webhookInfo:a")).toBe(true);
  await app.press("label:reconnect");
  await idle(app);
  expect(app.shows("text:calls:webhookInfo:a")).toBe(true);
  expect(app.shows("text:error:wire|same|not connected")).toBe(true);
});

test("in the same tick as a change of target, neither the old answer nor its failure shows", async () => {
  const app = await start();
  await app.press("label:a");
  await asked(app, "webhookInfo:a");
  await app.press("label:resolve 0");
  await app.waitFor("text:data:/hooks/answer0");
  await app.press("label:reload");
  await asked(app, "webhookInfo:a,webhookInfo:a");
  await app.press("label:fail 1");
  await app.waitFor("text:error:wire|same|the routine is gone");
  await app.press("label:switch to b and look");
  await app.waitFor("text:peek:-|none");
});

test("an operation without arguments is asked on mount", async () => {
  const app = await start();
  await app.press("label:catalog");
  await app.waitFor("text:providers:0");
  expect(app.shows("text:calls:triggers:undefined")).toBe(true);
});

const frames = async (app: App) => {
  await app.press("label:show frames");
  const shown = app.texts().find((text) => text.startsWith("frames:")) ?? "";
  return shown.slice("frames:".length).split(" ").filter(Boolean);
};

test("reload and set over an ask that is out show nothing in between", async () => {
  const app = await start();
  await app.press("label:a");
  await asked(app, "webhookInfo:a");
  await app.waitFor("text:loading:true");
  await app.press("label:mark");
  await app.press("label:reload");
  await asked(app, "webhookInfo:a,webhookInfo:a");
  await idle(app);
  expect(await frames(app)).not.toContain("-,false,ok");

  await app.press("label:mark");
  await app.press("label:set");
  await app.waitFor("text:data:/hooks/written");
  expect(await frames(app)).not.toContain("-,false,ok");
});

test("reloading again while asking after a failure does not flash the old error", async () => {
  const app = await start();
  await app.press("label:a");
  await asked(app, "webhookInfo:a");
  await app.press("label:fail 0");
  await app.waitFor("text:error:wire|same|the routine is gone");
  await app.press("label:reload");
  await asked(app, "webhookInfo:a,webhookInfo:a");
  await app.waitFor("text:error:none");
  await app.press("label:mark");
  await app.press("label:reload");
  await asked(app, "webhookInfo:a,webhookInfo:a,webhookInfo:a");
  await idle(app);
  const seen = await frames(app);
  expect(seen).not.toContain("-,false,err");
  expect(seen).not.toContain("-,false,ok");
});

test("the caller's error policy reaches the read", async () => {
  const app = await start();
  await app.press("label:close");
  await app.press("label:banner policy");
  await app.press("label:open");
  await app.press("label:a");
  await asked(app, "webhookInfo:a");
  await app.press("label:fail 0");
  await app.waitFor("text:banner:the routine is gone");
});

test("two readers of one target keep their own answers", async () => {
  const app = await start();
  await app.press("label:twin");
  await app.press("label:a");
  await asked(app, "webhookInfo:a,webhookInfo:a");
  await app.press("label:set");
  await app.waitFor("text:data:/hooks/written");
  await idle(app);
  expect(app.shows("text:twin:-")).toBe(true);
});

test("drop discards the ask that is out, its failure too, and keeps the answer", async () => {
  const app = await start();
  await app.press("label:a");
  await asked(app, "webhookInfo:a");
  await app.press("label:resolve 0");
  await app.waitFor("text:data:/hooks/answer0");
  await app.press("label:reload");
  await asked(app, "webhookInfo:a,webhookInfo:a");
  await app.press("label:fail 1");
  await app.waitFor("text:error:wire|same|the routine is gone");

  await app.press("label:drop ask");
  await idle(app);
  expect(app.shows("text:error:wire|same|the routine is gone")).toBe(true);

  await app.press("label:reload");
  await asked(app, "webhookInfo:a,webhookInfo:a,webhookInfo:a");
  await app.press("label:drop ask");
  await app.waitFor("text:loading:false");
  await idle(app);
  expect(app.shows("text:error:none")).toBe(true);
  expect(app.shows("text:data:/hooks/answer0")).toBe(true);
  await app.press("label:fail 2");
  await idle(app);
  expect(app.shows("text:error:none")).toBe(true);
  expect(app.shows("text:data:/hooks/answer0")).toBe(true);
});

test("reload, set and drop called from an effect subscribe it to nothing", async () => {
  const app = await start();
  await app.press("label:a");
  await asked(app, "webhookInfo:a");
  await app.press("label:watch");
  await asked(app, "webhookInfo:a,webhookInfo:a");
  await app.press("label:b");
  await asked(app, "webhookInfo:a,webhookInfo:a,webhookInfo:b");
  await idle(app);
  expect(
    app.shows("text:calls:webhookInfo:a,webhookInfo:a,webhookInfo:b"),
  ).toBe(true);
});

test("a write landing after the reader is gone leaves nothing in the cache", async () => {
  const app = await start();
  await app.press("label:a");
  await asked(app, "webhookInfo:a");
  await app.press("label:resolve 0");
  await app.waitFor("text:data:/hooks/answer0");
  await app.press("label:close");
  await app.waitUntil(() => !app.shows("text:data:/hooks/answer0"));
  await app.press("label:cache");
  await app.waitFor("text:cached:0");
  await app.press("label:write late");
  await app.press("label:close");
  await app.press("label:cache");
  await app.waitFor("text:cached:0");
  expect(app.shows("text:calls:webhookInfo:a")).toBe(true);
});
