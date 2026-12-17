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
