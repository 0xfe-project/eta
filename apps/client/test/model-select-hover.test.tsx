import { expect, open, test } from "nsh/test";
import { palette } from "../src/components/theme";
import { longModelName } from "./long-model-name";

const fixture = "./fixtures/model-select-groups.tsx";
const selected = `${palette("light").selected.toLowerCase()}ff`;

test("a model select's rows show a hover ground on a desktop", async () => {
  const app = await open(fixture, {
    width: 800,
    height: 640,
    platform: "macos",
  });
  await app.press("label:Model");
  await app.waitFor("label:Search models");
  const first = longModelName(0);
  await app.waitFor(`text:${first}`);
  const row = "id:model-item-0";
  // A resting row has no fill of its own.
  expect(app.viewStyle(row)?.backgroundColor ?? null).toBeNull();
  await app.hover(row);
  expect(app.viewStyle(row)?.backgroundColor).toBe(selected);
});

test("a model select's trigger shows a hover ground on a desktop", async () => {
  const app = await open(fixture, {
    width: 800,
    height: 640,
    platform: "macos",
  });
  const trigger = "label:Model";
  expect(app.shows(trigger)).toBe(true);
  // The trigger is the model picker's own box; a hover fills it.
  await app.hover(trigger);
  expect(app.viewStyle(trigger)?.backgroundColor).toBe(selected);
});

test("a scrolled model select row keeps its hover ground on a desktop", async () => {
  const app = await open(fixture, {
    width: 800,
    height: 640,
    platform: "macos",
  });
  await app.press("label:Model");
  await app.waitFor("label:Search models");
  // 24 Gateway rows do not all fit the popup's room; scroll the list down
  // until a row that starts below the fold is in view.
  await app.scroll("id:model-item-0", 400);
  const mid = "id:model-item-15";
  await app.waitFor(mid);
  // A row scrolled into the middle of the list responds to hover too, not
  // just the first rows drawn when the popup opened.
  await app.hover(mid);
  expect(app.viewStyle(mid)?.backgroundColor).toBe(selected);
});

test("a grouped model select row keeps its hover ground on a desktop", async () => {
  const app = await open(fixture, {
    width: 800,
    height: 640,
    platform: "macos",
  });
  await app.press("label:Model");
  await app.waitFor("label:Search models");
  // The second group, a configured provider below the Gateway's own rows,
  // is only reached by scrolling. Its row is a grouped subitem.
  await app.scroll("id:model-item-0", 600);
  const grouped = "id:model-item-24";
  await app.waitFor(grouped);
  await app.hover(grouped);
  expect(app.viewStyle(grouped)?.backgroundColor).toBe(selected);
});
