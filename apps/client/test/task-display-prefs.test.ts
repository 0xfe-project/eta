import { expect, test } from "nsh/test";
import { parseTaskDisplayPrefs } from "../src/shared/task-display-prefs";

test("task display prefs keep only valid stored fields and ignore bad ones", () => {
  expect(parseTaskDisplayPrefs(null)).toBeUndefined();
  expect(parseTaskDisplayPrefs("not json")).toBeUndefined();
  expect(parseTaskDisplayPrefs("[]")).toBeUndefined();
  expect(
    parseTaskDisplayPrefs(
      JSON.stringify({
        view: "board",
        groupBy: "parent",
        showDone: true,
        showArchived: true,
        showWorkers: true,
        showProps: { run: false, usage: "bad", time: false },
      }),
    ),
  ).toEqual({
    view: "board",
    groupBy: "parent",
    showDone: true,
    showArchived: true,
    showWorkers: true,
    showProps: { run: false, time: false },
  });
  expect(
    parseTaskDisplayPrefs(
      JSON.stringify({
        view: "gride",
        groupBy: "date",
        showDone: "yes",
        showArchived: 1,
        showWorkers: "true",
        showProps: [],
      }),
    ),
  ).toEqual({});
});
