import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/legacy-media-gallery.tsx";
const pngHeader = { headers: { "content-type": "image/png" }, body: "png" };
const network = {
  "GET http://example.invalid/attachments/img-single": pngHeader,
  "GET http://example.invalid/attachments/img-1": pngHeader,
  "GET http://example.invalid/attachments/img-2": pngHeader,
  "GET http://example.invalid/attachments/img-3": pngHeader,
  "GET http://example.invalid/attachments/img-4": pngHeader,
  "GET http://example.invalid/attachments/img-s1": pngHeader,
  "GET http://example.invalid/attachments/img-s2": pngHeader,
  "GET http://example.invalid/attachments/img-s3": pngHeader,
  "GET http://example.invalid/attachments/img-s4": pngHeader,
};

const attachmentRequests = (app: App) =>
  app.requests().filter((request) => request.url.includes("/attachments/"));

test("Legacy ConversationTimeline groups consecutive send_file image turns, renders expanded media cards by default, preserves captions, and navigates Lightbox", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 1200,
    height: 2400,
    locale: "en-US",
    network,
  });

  await app.waitUntil(() => app.count("id:picture-card") === 9);
  await app.waitUntil(() => attachmentRequests(app).length === 9);
  expect(app.count("id:legacy-media-gallery")).toBe(3);
  expect(app.count("id:legacy-picture-grid")).toBe(2);

  // Grouped message rows: u1, a1, u2, a2, f6 (notes.txt), u3, f7 (standalone 4-image) -> f2..f5 and f8..f10 are grouped.
  expect(app.shows("id:message-a1")).toBe(true);
  expect(app.shows("id:message-a2")).toBe(true);
  expect(app.shows("id:message-f6")).toBe(true);
  expect(app.shows("id:message-f7")).toBe(true);
  expect(app.shows("id:message-f2")).toBe(false);
  expect(app.shows("id:message-f8")).toBe(false);

  // Captions are preserved on image cards; non-image notes.txt renders cleanly as Save chip.
  expect(app.shows("text:Header alignment")).toBe(true);
  expect(app.shows("text:Desktop Light")).toBe(true);
  expect(app.shows("text:Desktop Dark")).toBe(true);
  expect(app.shows("text:Mobile layout")).toBe(true);
  expect(app.shows("text:Standalone 1")).toBe(true);
  expect(app.shows("text:Standalone 4")).toBe(true);
  expect(app.shows("label:Save notes.txt · 1.0 KB")).toBe(true);

  // Clicking a card opens Legacy Lightbox with caption & 1/4..4/4 navigation.
  await app.press("label:View picture light.png · 2.0 KB");
  await app.waitFor("id:picture-stage");
  await app.waitFor("text:Desktop Light");
  await app.waitFor("text:1 / 4 · light.png · 2.0 KB");

  await app.press("label:Next");
  await app.waitFor("text:Desktop Dark");
  await app.waitFor("text:2 / 4 · dark.png · 3.0 KB");

  await app.keyboard.press("right");
  await app.waitFor("text:3 / 4 · tablet.png · 4.0 KB");

  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:picture-stage"));

  // Explicit compact mode collapses cards to chips while preserving Lightbox & captions.
  await app.press("id:test-pictures-compact");
  await app.waitUntil(() => app.count("id:picture-card") === 0);
  expect(app.count("id:legacy-media-compact-row")).toBe(3);

  await app.press("label:View picture s2.png · 2.0 KB");
  await app.waitFor("id:picture-stage");
  await app.waitFor("text:Standalone 2");
  await app.waitFor("text:2 / 4 · s2.png · 2.0 KB");
  await app.press("label:Close");
  await app.waitUntil(() => !app.shows("id:picture-stage"));
});
