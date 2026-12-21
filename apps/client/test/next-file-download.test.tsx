import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-file-download.tsx";
const home = `\${homeDir}`;
const downloads = `${home}/Downloads`;
const pptxName = "Boss-AgentOS-端侧可信计算白皮书.pptx";
const pptxBody = "P".repeat(49152);

const network = {
  "GET http://host.test/attachments/a-file-1": {
    headers: {
      "content-type": "application/octet-stream",
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(pptxName)}`,
    },
    body: pptxBody,
  },
  "GET http://host.test/attachments/u-file-1": {
    headers: {
      "content-type": "application/octet-stream",
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent("用户需求.txt")}`,
    },
    body: "user-notes",
  },
};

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

function openFixture(
  fs = memoryFiles(),
  overrides: Record<string, unknown> = {},
) {
  return open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    platform: "macos",
    network,
    modules: {
      "fs/promises": fs.module,
      os: { homedir: "/Users/tester" },
      "nsh-directories": {
        "Directories.available": true,
        "Directories.userDirs": {
          homeDir: "/Users/tester",
          downloadDir: "/Users/tester/Downloads",
        },
      },
    },
    ...overrides,
  }).then((app) => ({ app, files: fs.files }));
}

test("Next UI folds agent send_file into Artifact-style card and downloads ~48KB Chinese .pptx on click", async () => {
  const { app, files } = await openFixture();

  // Folded into r1's attachment tray, not rendered as a separate agent message row.
  expect(app.count("id:next-agent-msg-r1")).toBe(1);
  expect(app.count("id:next-agent-msg-f1")).toBe(0);
  expect(app.count("id:next-att-tray")).toBe(1);
  expect(app.count("id:next-att-tile-file")).toBe(1);

  expect(app.shows(`text:${pptxName}`)).toBe(true);
  expect(app.shows("text:PPTX")).toBe(true);
  expect(app.shows("text:48.0 KB · 可信计算白皮书")).toBe(true);

  await app.press("id:next-att-tile-file");
  await app.waitFor(`text:Saved to your Downloads folder · ${pptxName}`);
  expect([...files.keys()]).toContain(`${downloads}/${pptxName}`);
  expect(new TextDecoder().decode(files.get(`${downloads}/${pptxName}`))).toBe(
    pptxBody,
  );
});

test("NextMarkdown DOC_NODES.file chip is clickable and downloads user-sent Chinese filename", async () => {
  const { app, files } = await openFixture();

  expect(app.count("id:next-file-chip")).toBe(1);
  expect(app.shows("text:用户需求.txt")).toBe(true);

  await app.press("id:next-file-chip");
  await app.waitFor("text:Saved to your Downloads folder · 用户需求.txt");
  expect([...files.keys()]).toContain(`${downloads}/用户需求.txt`);
  expect(new TextDecoder().decode(files.get(`${downloads}/用户需求.txt`))).toBe(
    "user-notes",
  );
});

test("Attachment download reports failure on HTTP 404 without crashing", async () => {
  const { app } = await openFixture(memoryFiles(), {
    network: {
      "GET http://host.test/attachments/a-file-1": {
        status: 404,
        body: "not found",
      },
    },
  });

  await app.press("id:next-att-tile-file");
  await app.waitFor(`text:Couldn't save ${pptxName}`);
});

const longFileName =
  "client_secret_242223239683-fjjks6s1788hic3dq34f7h67re71buoa.apps.googleusercontent.com.json";
const longAgentName = "ExtremelyLongCustomExternalAgentDisplayName2026";
const longPicture = { headers: { "content-type": "image/png" }, body: "png" };
const overflowNetwork = {
  ...network,
  "GET http://host.test/attachments/u-img-1": longPicture,
  "GET http://host.test/long.png": longPicture,
};

function assertInside(
  outer: { x: number; y: number; width: number; height: number },
  inner: { x: number; y: number; width: number; height: number },
) {
  expect(inner.width).toBeGreaterThan(0);
  expect(inner.x).toBeGreaterThanOrEqual(outer.x - 0.5);
  expect(inner.x + inner.width).toBeLessThanOrEqual(
    outer.x + outer.width + 0.5,
  );
}

for (const [name, width, height, theme] of [
  ["desktop-light", 1280, 800, "light"],
  ["tablet-dark", 1024, 768, "dark"],
  ["phone-light", 390, 844, "light"],
  ["phone-dark", 390, 844, "dark"],
] as const) {
  test(`long file chip and sibling inline chips stay strictly inside user and agent bubbles (${name})`, async () => {
    const { app } = await openFixture(memoryFiles(), {
      width,
      height,
      network: overflowNetwork,
      urlScheme: `eta://fixture/overflow-${theme}-compact`,
    });

    await app.waitFor("id:next-user-bubble-u-only >> id:next-file-chip");
    await app.waitFor("id:next-user-bubble-u-mixed >> id:next-file-chip");
    await app.waitFor("id:next-agent-msg-a-mixed >> id:next-pr-chip-12345");
    // Wait one tick for onLayout LineRoom + chip width feedback to settle.
    await app.wait(50);

    for (const bubbleId of [
      "next-user-bubble-u-only",
      "next-user-bubble-u-mixed",
    ]) {
      const bubbleBox = app.layout(`id:${bubbleId}`)!;
      expect(bubbleBox.x).toBeGreaterThanOrEqual(0);
      expect(bubbleBox.x + bubbleBox.width).toBeLessThanOrEqual(width + 0.5);

      const chipBox = app.layout(`id:${bubbleId} >> id:next-file-chip`)!;
      assertInside(bubbleBox, chipBox);

      const sizeBox = app.layout(
        `id:${bubbleId} >> id:next-file-chip >> text:2.4 KB`,
      )!;
      assertInside(chipBox, sizeBox);
    }

    const mixedBubble = app.layout("id:next-user-bubble-u-mixed")!;
    for (const sel of [
      "id:next-paste-chip",
      "id:next-pr-chip-12345",
      "id:next-picture-chip",
      `label:@${longAgentName}`,
    ]) {
      const box = app.layout(`id:next-user-bubble-u-mixed >> ${sel}`)!;
      assertInside(mixedBubble, box);
    }

    const agentBox = app.layout("id:next-agent-msg-a-mixed")!;
    expect(agentBox.x).toBeGreaterThanOrEqual(0);
    expect(agentBox.x + agentBox.width).toBeLessThanOrEqual(width + 0.5);
    for (const sel of [
      "id:next-paste-chip",
      "id:next-pr-chip-12345",
      "id:next-picture-chip",
      `label:@${longAgentName}`,
    ]) {
      const box = app.layout(`id:next-agent-msg-a-mixed >> ${sel}`)!;
      assertInside(agentBox, box);
    }

    // Hovering next-file-chip exposes the full filename via BaseTooltip.
    await app.hover("id:next-user-bubble-u-only >> id:next-file-chip");
    await app.waitFor("id:next-file-tooltip");
    expect(app.shows(`id:next-file-tooltip >> text:${longFileName}`)).toBe(
      true,
    );
  });
}
