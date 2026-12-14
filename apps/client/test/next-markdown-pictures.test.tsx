import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";
import { light } from "../src/shared/theme";

const fixture = "./fixtures/next-markdown-pictures.tsx";
const pngHeader = { headers: { "content-type": "image/png" }, body: "png" };
const network = {
  "GET http://example.invalid/attachments/p1": pngHeader,
  "GET http://example.invalid/attachments/p2": pngHeader,
  "GET http://example.invalid/diagram.png": pngHeader,
};

const rgbaHex = (hex: string) =>
  hex.length === 7 ? `${hex.toLowerCase()}ff` : hex.toLowerCase();

const attachmentRequests = (app: App) =>
  app.requests().filter((request) => request.url.includes("/attachments/"));

test("NextMarkdown defaults to compact picture chips, supports live PictureModes switching, and opens NextPictureLightbox", async () => {
  const app = await open(fixture, {
    platform: "web",
    width: 1200,
    height: 800,
    locale: "en-US",
    network,
  });

  // 1. Default PictureModes === "compact": inline Next picture chips, 0 expanded cards, deduplicated fetches.
  await app.waitUntil(() => app.count("id:next-picture-chip") === 4);
  await app.waitUntil(() => attachmentRequests(app).length === 2);
  expect(app.count("id:picture-card")).toBe(0);
  expect(app.viewStyle("id:next-picture-chip >> nth=0")?.backgroundColor).toBe(
    rgbaHex(light.selected),
  );

  const urls = attachmentRequests(app)
    .map((r) => r.url)
    .sort();
  expect(urls).toEqual([
    "http://example.invalid/attachments/p1",
    "http://example.invalid/attachments/p2",
  ]);
  expect(app.shows("text:spec.pdf")).toBe(true);
  expect(app.shows("text:diagram.png")).toBe(true);
  expect(app.shows("text:before.png")).toBe(true);
  expect(app.shows("text:after.png")).toBe(true);

  // Hovering compact picture chip opens Next picture preview tooltip.
  await app.hover("label:View picture diagram.png");
  await app.waitFor("id:next-picture-preview");

  // Clicking compact chip opens NextPictureLightbox with 0 extra HTTP GETs and Prev/Next/Close.
  // In headless TextView, multiple inline custom spans share the line, so press the left edge of the first attachment chip,
  // or press the standalone follow-up chip directly.
  await app.press("label:View picture before.png · 2.0 KB >> nth=0", {
    position: { x: 8, y: 12 },
  });
  await app.waitFor("id:next-picture-lightbox");
  await app.waitFor("id:picture-stage");
  await app.waitFor("text:2 / 3 · before.png · 2.0 KB");
  expect(attachmentRequests(app).length).toBe(2);

  await app.press("label:Next");
  await app.waitFor("text:3 / 3 · after.png · 3.0 KB");
  expect(attachmentRequests(app).length).toBe(2);

  await app.press("label:Close");
  await app.waitUntil(() => !app.shows("id:next-picture-lightbox"));

  // Standalone follow-up chip and Markdown image chip also open NextPictureLightbox.
  await app.press("label:View picture before.png · 2.0 KB >> nth=1");
  await app.waitFor("id:next-picture-lightbox");
  await app.waitFor("text:before.png · 2.0 KB");
  await app.press("label:Close");
  await app.waitUntil(() => !app.shows("id:next-picture-lightbox"));

  // 2. Live switch to "expanded": compact chips disappear, expanded cards appear.
  await app.press("id:test-pictures-expanded");
  await app.waitUntil(() => app.count("id:picture-card") === 4);
  expect(app.count("id:next-picture-chip")).toBe(0);
  expect(app.shows("text:before.png · 2.0 KB")).toBe(true);
  expect(app.shows("text:after.png · 3.0 KB")).toBe(true);

  await app.press("label:View picture before.png · 2.0 KB >> nth=0");
  await app.waitFor("id:next-picture-lightbox");
  await app.waitFor("text:2 / 3 · before.png · 2.0 KB");
  await app.press("label:Close");
  await app.waitUntil(() => !app.shows("id:next-picture-lightbox"));

  // 3. Live switch back to "compact": cards disappear, compact chips return.
  await app.press("id:test-pictures-compact");
  await app.waitUntil(() => app.count("id:next-picture-chip") === 4);
  expect(app.count("id:picture-card")).toBe(0);
});

test("NextMarkdown honors persisted PictureModes 'expanded' setting on startup", async () => {
  const app = await open(fixture, {
    platform: "web",
    width: 1200,
    height: 800,
    locale: "en-US",
    network,
    storage: { "eta.messages.pictures": "expanded" },
  });

  await app.waitUntil(() => app.count("id:picture-card") === 4);
  expect(app.count("id:next-picture-chip")).toBe(0);
  expect(app.shows("text:spec.pdf")).toBe(true);
});
