import { expect, open, test } from "nsh/test";
import { palette } from "../src/components/theme";
import { longModelName } from "./long-model-name";

const fixture = "./fixtures/model-select-bounds.tsx";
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
