import { expect, open, test } from "nsh/test";
import { buildTaskSharePayload } from "../src/shared/share-format";

const fixture = "./fixtures/system-share-surfaces.tsx";

interface RecordedShare {
  title: string | null;
  text: string | null;
  url: string | null;
  files: string[];
  anchored: boolean;
}

function memoryFiles() {
  const files = new Map<string, Uint8Array>();
  const missing = (path: string) =>
    Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
  const module = {
    mkdir: () => undefined,
    exists: (path: string) => files.has(path),
    writeFile: (path: string, data: Record<number, number>) => {
      files.set(path, Uint8Array.from(Object.values(data)));
    },
    stat: (path: string) => {
      const data = files.get(path);
      if (!data) throw missing(path);
      return { size: data.length, mtimeMs: 0 };
    },
    unlink: (path: string) => {
      if (!files.delete(path)) throw missing(path);
    },
    readdir: () => [],
    rmdir: () => undefined,
    rename: (from: string, to: string) => {
      const data = files.get(from);
      if (!data) throw missing(from);
      files.delete(from);
      files.set(to, data);
    },
  };
  return { files, module };
}

test("buildTaskSharePayload formats summaries, descriptions, status labels, and PR URLs", () => {
  expect(
    buildTaskSharePayload({
      number: 1180,
      title: "Expand native Share sheet",
      statusLabel: "In review",
      summary: "All surfaces wired.",
      description: "Ignored when summary is present.",
      primaryPrUrl: "https://github.com/0xfe-project/eta/pull/1180",
    }),
  ).toEqual({
    title: "#1180 Expand native Share sheet",
    text: "#1180 Expand native Share sheet (In review)\n\nAll surfaces wired.",
    url: "https://github.com/0xfe-project/eta/pull/1180",
  });

  expect(
    buildTaskSharePayload({
      number: 42,
      title: "Fallback task",
      description: "Uses description when summary is missing.",
    }),
  ).toEqual({
    title: "#42 Fallback task",
    text: "#42 Fallback task\n\nUses description when summary is missing.",
  });

  expect(
    buildTaskSharePayload({
      number: 7,
      title: "Reject invalid URL",
      primaryPrUrl: "javascript:alert(1)",
    }),
  ).toEqual({
    title: "#7 Reject invalid URL",
    text: "#7 Reject invalid URL",
  });
});

test("hides all Share actions when Share.available() resolves false", async () => {
  const app = await open(fixture, {
    width: 1024,
    height: 800,
    locale: "en-US",
  });
  await app.press("id:probe-share-available");
  await app.waitFor("text:unavailable");

  expect(app.shows("id:next-share-btn-m-user")).toBe(false);
  expect(app.shows("id:next-share-btn-m-agent")).toBe(false);

  await app.press("id:mode-chat-legacy");
  await app.waitFor("text:Please check the release notes.");
  expect(app.shows("label:Share message")).toBe(false);

  await app.press("id:mode-code");
  await app.waitFor("text:export const answer = 42;");
  expect(app.shows("label:Share code")).toBe(false);

  await app.press("id:mode-task-docked");
  await app.waitFor("id:next-docked-task-detail");
  expect(app.shows("id:next-docked-share-btn")).toBe(false);
  expect(app.shows("id:next-docked-pr-share-1180")).toBe(false);

  await app.press("id:mode-task-pane");
  await app.waitFor("id:next-task-detail-pane");
  expect(app.shows("id:next-task-detail-share-btn")).toBe(false);
  expect(app.shows("id:next-task-pane-pr-share-1180")).toBe(false);

  await app.press("id:mode-task-modal");
  await app.waitFor("id:next-task-detail-modal");
  expect(app.shows("id:next-modal-share-task-btn")).toBe(false);
  expect(app.shows("id:next-modal-pr-share-1180")).toBe(false);
  await app.press("id:next-modal-close");

  await app.press("id:mode-inbox");
  await app.waitFor("id:next-inbox-triage-dock");
  expect(app.shows("id:next-inbox-share-task")).toBe(false);
  expect(app.shows("id:next-inbox-pr-share-1180")).toBe(false);

  await app.press("id:mode-artifact");
  await app.waitFor("id:next-artifact-share-banner");
  expect(app.shows("id:next-artifact-native-share-btn")).toBe(false);
});

test("shares messages, code, tasks, and PR URLs with anchor ViewRef via real nsh-extra fake", async () => {
  const app = await open(fixture, {
    width: 1024,
    height: 800,
    locale: "en-US",
  });
  await app.fake("nsh-extra/share", "answer", [
    { action: "shared", target: "mail" },
  ]);
  await app.press("id:probe-share-available");
  await app.waitFor("text:available");

  const readShares = async () =>
    (await app.fake("nsh-extra/share", "shares")) as RecordedShare[];
  const waitForShares = async (expected: number): Promise<RecordedShare[]> => {
    for (let i = 0; i < 100; i += 1) {
      const shares = await readShares();
      if (shares.length >= expected) return shares;
      await app.wait(20);
    }
    return readShares();
  };

  // Next UI user and agent messages
  await app.waitFor("id:next-share-btn-m-user");
  await app.press("id:next-share-btn-m-user");
  expect((await waitForShares(1))[0]).toMatchObject({
    text: "Please check the release notes.",
    anchored: true,
  });

  await app.press("id:next-share-btn-m-agent");
  const afterAgent = await waitForShares(2);
  expect(afterAgent[1]).toMatchObject({
    title: "Ada",
    anchored: true,
  });
  expect(afterAgent[1]?.text).toContain("Here is the summary:");

  // Legacy UI chat message (both user & agent rows render Share message)
  await app.press("id:mode-chat-legacy");
  await app.waitFor("label:Share message >> nth=0");
  await app.press("label:Share message >> nth=0");
  expect((await waitForShares(3))[2]).toMatchObject({
    text: "Please check the release notes.",
    anchored: true,
  });

  // Code block action
  await app.press("id:mode-code");
  await app.waitFor("label:Share code");
  await app.press("label:Share code");
  expect((await waitForShares(4))[3]).toMatchObject({
    title: "ts",
    text: "export const answer = 42;",
    anchored: true,
  });

  // DockedTaskDetail task & PR deliverables (also verify no "Open" text leak)
  await app.press("id:mode-task-docked");
  await app.waitFor("id:next-docked-share-btn");
  expect(app.texts()).not.toContain("Open");
  await app.press("id:next-docked-share-btn");
  expect((await waitForShares(5))[4]).toMatchObject({
    title: "#1180 Expand native Share sheet",
    url: "https://github.com/0xfe-project/eta/pull/1180",
    anchored: true,
  });

  await app.press("id:next-docked-pr-share-1180");
  expect((await waitForShares(6))[5]).toMatchObject({
    url: "https://github.com/0xfe-project/eta/pull/1180",
    anchored: true,
  });

  // NextTaskDetailPane
  await app.press("id:mode-task-pane");
  await app.waitFor("id:next-task-detail-share-btn");
  await app.press("id:next-task-detail-share-btn");
  expect((await waitForShares(7))[6]).toMatchObject({
    title: "#1180 Expand native Share sheet",
    url: "https://github.com/0xfe-project/eta/pull/1180",
    anchored: true,
  });

  // NextTaskDetailModal
  await app.press("id:mode-task-modal");
  await app.waitFor("id:next-modal-share-task-btn");
  await app.press("id:next-modal-share-task-btn");
  expect((await waitForShares(8))[7]).toMatchObject({
    title: "#1180 Expand native Share sheet",
    url: "https://github.com/0xfe-project/eta/pull/1180",
    anchored: true,
  });
  await app.press("id:next-modal-close");

  // Legacy TaskDetail (Share task inside ⋯ Task actions menu)
  await app.press("id:mode-task-legacy");
  await app.waitFor("label:Task actions");
  await app.press("label:Task actions");
  await app.waitFor("label:Share task");
  await app.press("label:Share task");
  expect((await waitForShares(9))[8]).toMatchObject({
    title: "#1180 Expand native Share sheet",
    url: "https://github.com/0xfe-project/eta/pull/1180",
    anchored: true,
  });

  // Inbox deliverable PR & triage dock task Share
  await app.press("id:mode-inbox");
  await app.waitFor("id:next-inbox-pr-share-1180");
  await app.press("id:next-inbox-pr-share-1180");
  expect((await waitForShares(10))[9]).toMatchObject({
    url: "https://github.com/0xfe-project/eta/pull/1180",
    anchored: true,
  });

  await app.press("id:next-inbox-share-task");
  expect((await waitForShares(11))[10]).toMatchObject({
    title: "#1180 Expand native Share sheet",
    url: "https://github.com/0xfe-project/eta/pull/1180",
    anchored: true,
  });
});

test("artifact preview passes trigger button anchor ViewRef for ZIP download and public share URL on iOS", async () => {
  const fs = memoryFiles();
  const shared: {
    title?: string;
    url?: string;
    files?: string[];
    anchor?: unknown;
  }[] = [];
  const app = await open(fixture, {
    width: 1024,
    height: 800,
    locale: "en-US",
    platform: "ios",
    network: {
      "GET http://host.test/artifacts/art-1/2/archive.zip": {
        headers: { "content-type": "application/zip" },
        body: "PKzipdata",
      },
    },
    modules: {
      "fs/promises": fs.module,
      os: { homedir: "/var/mobile" },
      "nsh-directories": {
        "Directories.available": true,
        "Directories.userDirs": {
          homeDir: "/var/mobile",
          documentDir: "/var/mobile/Documents",
        },
      },
      "nsh-extra": {
        "Share.available": () => true,
        "Share.show": (content: {
          title?: string;
          url?: string;
          files?: string[];
          anchor?: unknown;
        }) => {
          shared.push(content);
          return { action: "shared" };
        },
      },
    },
  });

  await app.press("id:probe-share-available");
  await app.waitFor("text:available");
  await app.press("id:mode-artifact");
  await app.waitFor("id:next-artifact-native-share-btn");

  await app.press("id:next-artifact-native-share-btn");
  await app.waitUntil(() => shared.length === 1);
  expect(shared[0]?.url).toBe("http://host.test/share/tok-123/");
  expect(shared[0]?.anchor).toBeTruthy();

  await app.press("id:next-artifact-download-btn");
  await app.waitUntil(() => shared.length === 2);
  expect(shared[1]?.files?.[0]).toMatch(/\.zip$/);
  expect(shared[1]?.anchor).toBeTruthy();
});
