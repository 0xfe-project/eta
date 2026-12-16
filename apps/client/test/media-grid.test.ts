import { expect, test } from "nsh/test";
import {
  mediaGridColumns,
  mediaGridImageHeight,
  mediaGridPreferredCellWidth,
  mediaGridRows,
  singlePictureBox,
} from "../src/shared/media-grid";

test("singlePictureBox preserves landscape, portrait, square, and narrow aspect ratios", () => {
  // Unknown natural size falls back to balanced 16:10 box inside container.
  expect(singlePictureBox(undefined, 680)).toEqual({ width: 360, height: 225 });
  expect(singlePictureBox(undefined, 260)).toEqual({ width: 260, height: 163 });

  // Landscape (1600x900) clamps to max 440 width while keeping 16:9 ratio.
  const landscape = singlePictureBox({ width: 1600, height: 900 }, 680);
  expect(landscape).toEqual({ width: 440, height: 248 });

  // Portrait (600x1200) clamps height to max 320 and scales width proportionally, respecting minWidth 180.
  const portrait = singlePictureBox({ width: 600, height: 1200 }, 680);
  expect(portrait).toEqual({ width: 180, height: 320 });

  // Square (300x300) fits natively without upscaling or cropping.
  expect(singlePictureBox({ width: 300, height: 300 }, 680)).toEqual({
    width: 300,
    height: 300,
  });

  // Ultra-wide (1200x200) respects minHeight 120 without exceeding maxWidth.
  const ultrawide = singlePictureBox({ width: 1200, height: 200 }, 680);
  expect(ultrawide).toEqual({ width: 440, height: 120 });

  // Narrow viewport clamps width to containerWidth.
  const narrow = singlePictureBox({ width: 800, height: 600 }, 240);
  expect(narrow).toEqual({ width: 240, height: 180 });
});

test("mediaGridColumns and mediaGridRows produce balanced equal-width layouts across counts and widths", () => {
  expect(mediaGridColumns(1, 680)).toBe(1);
  expect(mediaGridColumns(2, 680)).toBe(2);
  expect(mediaGridColumns(3, 680)).toBe(3);
  expect(mediaGridColumns(3, 380)).toBe(2);
  expect(mediaGridColumns(4, 680)).toBe(2);
  expect(mediaGridColumns(5, 680)).toBe(3);
  expect(mediaGridColumns(5, 420)).toBe(2);
  expect(mediaGridColumns(4, 210)).toBe(1);

  expect(mediaGridRows(["a", "b", "c", "d"], 2)).toEqual([
    ["a", "b"],
    ["c", "d"],
  ]);
  expect(mediaGridRows(["a", "b", "c", "d", "e"], 3)).toEqual([
    ["a", "b", "c"],
    ["d", "e"],
  ]);

  expect(mediaGridPreferredCellWidth(1)).toBe(360);
  expect(mediaGridPreferredCellWidth(2)).toBe(220);
  expect(mediaGridPreferredCellWidth(3)).toBe(180);

  expect(mediaGridImageHeight(2, 680, 8)).toBe(200);
  expect(mediaGridImageHeight(3, 680, 8)).toBe(138);
  expect(mediaGridImageHeight(2, 300, 8)).toBe(112);
});
