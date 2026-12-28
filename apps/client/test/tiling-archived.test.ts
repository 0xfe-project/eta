import { describe, expect, test } from "nsh/test";
import { archivedTiles } from "../src/shared/tiling-archived";

describe("archivedTiles", () => {
  test("an archived group picked is shown, and stays while it is archived", () => {
    expect(
      archivedTiles({ allowed: [], archived: ["x", "y"], picked: "x" }),
    ).toEqual(["x"]);
    expect(archivedTiles({ allowed: ["x"], archived: ["x", "y"] })).toEqual([
      "x",
    ]);
  });

  test("a group archived while its column is open (not picked archived) is not shown", () => {
    expect(archivedTiles({ allowed: [], archived: ["x"] })).toEqual([]);
  });

  test("unarchived or deleted groups leave the list", () => {
    expect(archivedTiles({ allowed: ["x", "y"], archived: ["y"] })).toEqual([
      "y",
    ]);
  });

  test("a live group picked is not added, and a group is listed once", () => {
    expect(
      archivedTiles({ allowed: [], archived: ["x"], picked: "live" }),
    ).toEqual([]);
    expect(
      archivedTiles({ allowed: ["x"], archived: ["x"], picked: "x" }),
    ).toEqual(["x"]);
  });
});
