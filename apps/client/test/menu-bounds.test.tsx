import type { ViewLayout } from "nsh/test";
import { expect, open, test } from "nsh/test";
import { longModelName } from "./long-model-name";

const fixture = "./fixtures/menu-bounds.tsx";
const models = "./fixtures/model-select-bounds.tsx";
const margin = 8;

function inside(frame: ViewLayout | null, height: number, top = 0) {
  expect(frame).not.toBeNull();
  expect(frame!.y).toBeGreaterThanOrEqual(top);
  expect(frame!.y + frame!.height).toBeLessThanOrEqual(height);
  expect(frame!.clipped).toBe(false);
}

test("a tall menu opened upward keeps its rows in the window and on one line", async () => {
  const height = 640;
  const app = await open(fixture, {
    width: 800,
    height,
    platform: "macos",
  });
  const trigger = app.layout("label:Short menu");
  await app.press("label:Short menu");
  await app.waitFor("label:Down one");
  const down = app.layout("label:Down one");
  inside(down, height);
  expect(down!.y).toBeGreaterThan(trigger!.y);

  await app.press("label:Down one");
  await app.waitUntil(() => !app.shows("label:Down two"));

  await app.press("label:Models");
  const long = longModelName(0);
  const last = longModelName(23);
  await app.waitFor(`label:${long}`);
  const short = app.layout("label:Runtime default");
  const row = app.layout(`label:${long}`);
  inside(short, height, margin);
  expect(row!.height).toBe(short!.height);

  const scroll = app.layout("id:menu-scroll");
  inside(scroll, height, margin);
  expect(scroll!.height).toBeLessThan(height - margin);

  await app.scroll("id:menu-scroll", 4000);
  await app.waitUntil(() => {
    const end = app.layout(`label:${last}`);
    return !!end && !end.clipped && end.y + end.height <= height;
  });
  inside(app.layout(`label:${last}`), height);
});

test("a phone-width model menu stays a sheet", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 640,
    platform: "ios",
  });
  await app.press("label:Models");
  await app.waitFor("label:Runtime default");
  expect(app.shows("id:menu-grabber")).toBe(true);
  expect(app.shows("id:menu-scroll")).toBe(false);
  const short = app.layout("label:Runtime default");
  const row = app.layout(`label:${longModelName(0)}`);
  expect(row!.height).toBe(short!.height);
});

test("the built-in model list stays inside a short window", async () => {
  const height = 480;
  const app = await open(models, {
    width: 800,
    height,
    platform: "macos",
  });
  await app.press("label:Model");
  await app.waitFor("label:Search models");
  inside(app.layout("label:Search models"), height);
  const first = longModelName(0);
  await app.waitFor(`text:${first}`);
  inside(app.layout(`text:${first}`), height);

  await app.scroll(`text:${first}`, 4000);
  const last = longModelName(23);
  await app.waitUntil(() => {
    const end = app.layout(`text:${last}`);
    return !!end && !end.clipped && end.y >= 0 && end.y + end.height <= height;
  });
  inside(app.layout(`text:${last}`), height);
});
