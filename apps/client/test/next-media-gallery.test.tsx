import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-media-gallery.tsx";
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

test("NextMessageStream groups consecutive send_file image turns, renders expanded media cards by default, preserves captions, and navigates Lightbox", async () => {
  const app = await open(fixture, {
    platform: "web",
    width: 1200,
    height: 2400,
    locale: "en-US",
    network,
  });

  // 3 agent media galleries: 1-image attached to a1, 4-image attached to a2, 4-image standalone f7 (9 cards total).
  await app.waitUntil(() => app.count("id:picture-card") === 9);
  await app.waitUntil(() => attachmentRequests(app).length === 9);
  expect(app.count("id:next-media-gallery")).toBe(3);
  expect(app.count("id:next-picture-grid")).toBe(2);
  expect(app.count("id:next-picture-chip")).toBe(0);

  // Grouped agent rows: a1, a2 (with folded f6 non-image notes.txt), f7 (standalone 4-image turn) = 3 rows, NOT 12!
  expect(app.shows("id:next-agent-msg-a1")).toBe(true);
  expect(app.shows("id:next-agent-msg-a2")).toBe(true);
  expect(app.shows("id:next-agent-msg-f6")).toBe(false);
  expect(app.shows("id:next-att-tile-file")).toBe(true);
  expect(app.shows("id:next-agent-msg-f7")).toBe(true);
  expect(app.shows("id:next-agent-msg-f2")).toBe(false);
  expect(app.shows("id:next-agent-msg-f8")).toBe(false);

  // Captions from each send_file message are preserved on their cards; non-image notes.txt renders cleanly.
  expect(app.shows("text:Header alignment")).toBe(true);
  expect(app.shows("text:Desktop Light")).toBe(true);
  expect(app.shows("text:Desktop Dark")).toBe(true);
  expect(app.shows("text:Mobile layout")).toBe(true);
  expect(app.shows("text:Standalone 1")).toBe(true);
  expect(app.shows("text:Standalone 4")).toBe(true);
  expect(app.shows("text:notes.txt")).toBe(true);

  // Clicking a card in the 4-image gallery opens NextPictureLightbox with preserved caption & 1/4..4/4 navigation.
  await app.press("label:View picture light.png · 2.0 KB");
  await app.waitFor("id:next-picture-lightbox");
  await app.waitFor("text:Desktop Light");
  await app.waitFor("text:1 / 4 · light.png · 2.0 KB");

  await app.press("label:Next");
  await app.waitFor("text:Desktop Dark");
  await app.waitFor("text:2 / 4 · dark.png · 3.0 KB");

  await app.press("label:Next");
  await app.waitFor("text:3 / 4 · tablet.png · 4.0 KB");

  await app.press("label:Previous");
  await app.waitFor("text:2 / 4 · dark.png · 3.0 KB");

  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:next-picture-lightbox"));

  // Explicit compact mode collapses cards to compact chips while preserving Lightbox & captions.
  await app.press("id:test-pictures-compact");
  await app.waitUntil(() => app.count("id:next-picture-chip") === 9);
  expect(app.count("id:picture-card")).toBe(0);

  await app.press("label:View picture s2.png · 2.0 KB");
  await app.waitFor("id:next-picture-lightbox");
  await app.waitFor("text:Standalone 2");
  await app.waitFor("text:2 / 4 · s2.png · 2.0 KB");
  await app.press("label:Close");
  await app.waitUntil(() => !app.shows("id:next-picture-lightbox"));
});
