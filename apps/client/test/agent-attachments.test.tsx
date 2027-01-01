import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

// A file an agent sends (`send_file`) is a finished agent message with the file in
// `data.attachments`. The chat draws a picture as a picture chip and any other file as a file chip,
// also when the agent gave no caption and the message has no text.

const SHOT = "6a0d3f0e-0000-4000-8000-000000000021";
const network = {
  [`GET http://example.invalid/attachments/${SHOT}`]: {
    headers: { "content-type": "image/png" },
    body: "picture bytes",
  },
};
const attachmentRequests = (app: App) =>
  app.requests().filter((request) => request.url.includes("/attachments/"));

const desktop = () =>
  open("./fixtures/agent-attachments.tsx", {
    platform: "macos",
    width: 1024,
    height: 900,
    locale: "en-US",
    network,
  });

test("an agent's picture is shown with its caption, and opens large", async () => {
  const app = await desktop();
  await app.waitUntil(() => attachmentRequests(app).length === 1);
  expect(app.shows("text:the chart you asked for")).toBe(true);
  expect(app.shows("label:View picture chart.png · 2.0 KB")).toBe(true);
  await app.press("label:View picture chart.png · 2.0 KB");
  await app.waitFor("label:Close");
  expect(app.shows("id:picture-stage")).toBe(true);
});

test("an agent's file with no caption is a file chip that saves, not a picture", async () => {
  const app = await desktop();
  await app.waitUntil(() => attachmentRequests(app).length === 1);
  expect(app.shows("label:Save notes.txt · 1.0 KB")).toBe(true);
  expect(app.shows("label:View picture notes.txt · 1.0 KB")).toBe(false);
});

for (const skin of ["legacy", "next"]) {
  test(`${skin} video attachment streams via /attachments/<id>/media without downloading bytes`, async () => {
    const app = await open("./fixtures/agent-attachments.tsx", {
      platform: "linux",
      locale: "en-US",
      width: 1280,
      height: 800,
      urlScheme: `eta://videos/${skin}`,
      network: {
        "GET http://example.invalid/attachments/user/media": {
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            url: "/media/signed-user-cap",
            mime: "video/mp4",
            expiresAt: Date.now() + 3_600_000,
          }),
        },
      },
    });
    await app.waitFor("label:Open video recording.MP4 · 2.0 KB");
    expect(attachmentRequests(app).length).toBe(0);
    await app.press("label:Open video recording.MP4 · 2.0 KB");
    await app.waitFor("id:attachment-video-player");
    expect(app.shows("label:Download")).toBe(true);
    expect(attachmentRequests(app).map((r) => r.url)).toEqual([
      "http://example.invalid/attachments/user/media",
    ]);
    expect(attachmentRequests(app)[0]!.headers.authorization).toBe(
      "Bearer secret",
    );
    await app.keyboard.press("escape");
    await app.waitFor("id:attachment-video", { state: "gone" });
  });

  test(`${skin} video-only message and agent video fall back on 404 with auth and keep download on error`, async () => {
    const app = await open("./fixtures/agent-attachments.tsx", {
      platform: "linux",
      locale: "en-US",
      width: 1280,
      height: 800,
      urlScheme: `eta://videos/${skin}`,
      network: {
        "GET http://example.invalid/attachments/user/media": {
          status: 404,
          body: "not found",
        },
        "GET http://example.invalid/attachments/user": {
          status: 404,
          body: "not found",
        },
        "GET http://example.invalid/attachments/reply/media": {
          status: 404,
          body: "not found",
        },
        "GET http://example.invalid/attachments/reply": {
          status: 404,
          body: "not found",
        },
      },
    });
    await app.waitFor("label:Open video recording.MP4 · 2.0 KB");
    expect(attachmentRequests(app).length).toBe(0);
    for (const [id, label] of [
      ["user", "recording.MP4 · 2.0 KB"],
      ["reply", "cut.webm · 1.0 KB"],
    ]) {
      await app.press(`label:Open video ${label}`);
      await app.waitFor(
        "text:Can’t play this video here. Download it to open it in another player.",
      );
      expect(app.shows("label:Download")).toBe(true);
      const last = attachmentRequests(app).at(-1)!;
      expect(last.url).toBe(`http://example.invalid/attachments/${id}`);
      expect(last.headers.authorization).toBe("Bearer secret");
      await app.keyboard.press("escape");
      await app.waitFor("id:attachment-video", { state: "gone" });
    }
    expect(attachmentRequests(app).length).toBe(4);
  });
}

test("the native viewer removes its private copy on Android Back (404 fallback)", async () => {
  const local = new Map<string, number[]>();
  const app = await open("./fixtures/agent-attachments.tsx", {
    platform: "android",
    locale: "en-US",
    width: 390,
    height: 844,
    urlScheme: "eta://videos/next/native",
    network: {
      "GET http://example.invalid/attachments/user/media": {
        status: 404,
        body: "not found",
      },
      "GET http://example.invalid/attachments/user": { body: "mp4" },
    },
    modules: {
      "fs/promises": {
        mkdir: () => undefined,
        writeFile: (path: string, data: Record<number, number>) => {
          local.set(path, Object.values(data));
        },
        readdir: (path: string) =>
          path.includes("/preview-") ? ["video.mp4"] : [],
        unlink: (path: string) => {
          local.delete(path);
        },
        rmdir: () => undefined,
      },
    },
  });
  await app.press("label:Open video recording.MP4 · 2.0 KB");
  await app.waitFor("id:attachment-video-player");
  expect([...local.keys()][0]).toContain("artifact-exports/preview-");
  expect([...local.values()]).toEqual([[109, 112, 52]]);
  await app.back();
  await app.waitFor("id:attachment-video", { state: "gone" });
  await app.waitUntil(() => local.size === 0);
});
