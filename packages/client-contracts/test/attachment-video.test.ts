import { expect, it } from "vitest";
import { attachmentVideoType } from "../src/product";

it("recognizes video metadata and historical binary uploads without treating active content as media", () => {
  expect(attachmentVideoType("film.MP4", "application/octet-stream")).toBe(
    "video/mp4",
  );
  expect(attachmentVideoType("film.m4v")).toBe("video/mp4");
  expect(attachmentVideoType("recording.mov")).toBe("video/quicktime");
  expect(attachmentVideoType("clip", "video/webm; codecs=vp9")).toBe(
    "video/webm",
  );
  expect(attachmentVideoType("film.mp4", "text/html")).toBeUndefined();
  expect(attachmentVideoType("film.mp4.html")).toBeUndefined();
  expect(attachmentVideoType("unknown", "video/unknown")).toBeUndefined();
  expect(attachmentVideoType("image.svg", "image/svg+xml")).toBeUndefined();
});
