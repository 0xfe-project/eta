import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-markdown-pictures.tsx";
const pngHeader = { headers: { "content-type": "image/png" }, body: "png" };
const network = {
  "GET http://example.invalid/attachments/p1": pngHeader,
  "GET http://example.invalid/attachments/p2": pngHeader,
};

const attachmentRequests = (app: App) =>
  app.requests().filter((request) => request.url.includes("/attachments/"));

test("NextMarkdown renders picture attachment cards (deduplicated) + lightbox while keeping non-picture files as pills", async () => {
  const app = await open(fixture, {
    platform: "web",
    width: 1200,
    height: 800,
    locale: "en-US",
    network,
  });

  await app.waitUntil(() => app.count("id:picture-card") === 3);
  await app.waitUntil(() => attachmentRequests(app).length === 2);

  // Deduplication: p1 appears in both messages (3 cards total), yet each unique image fetches once.
  const urls = attachmentRequests(app)
    .map((r) => r.url)
    .sort();
  expect(urls).toEqual([
    "http://example.invalid/attachments/p1",
    "http://example.invalid/attachments/p2",
  ]);
  expect(app.shows("text:spec.pdf")).toBe(true);
  expect(app.shows("text:before.png · 2.0 KB")).toBe(true);
  expect(app.shows("text:after.png · 3.0 KB")).toBe(true);

  // Opening a card launches the Next UI lightbox with 0 extra HTTP GETs and supports Prev/Next/Close.
  await app.press("label:View picture before.png · 2.0 KB >> nth=0");
  await app.waitFor("id:picture-stage");
  await app.waitFor("text:1 / 2 · before.png · 2.0 KB");
  expect(attachmentRequests(app).length).toBe(2);

  await app.press("label:Next");
  await app.waitFor("text:2 / 2 · after.png · 3.0 KB");
  expect(attachmentRequests(app).length).toBe(2);

  await app.press("label:Close");
  await app.waitUntil(() => !app.shows("id:picture-stage"));
});
