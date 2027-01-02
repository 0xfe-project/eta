import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-previewers-parity.tsx";

function memoryFs() {
  const files = new Map<string, Uint8Array>();
  return {
    files,
    module: {
      mkdir: () => undefined,
      exists: (path: string) => files.has(path),
      writeFile: (path: string, data: Record<number, number>) => {
        files.set(path, Uint8Array.from(Object.values(data)));
      },
      stat: (path: string) => {
        const data = files.get(path);
        if (!data) throw new Error(`ENOENT: ${path}`);
        return { size: data.length, mtimeMs: 0 };
      },
      unlink: (path: string) => {
        files.delete(path);
      },
      readdir: () => [],
      rmdir: () => undefined,
      rename: () => undefined,
    },
  };
}

test("ArtifactPreviewModal provides full-bleed geometry, live version switcher, share/unshare, download ZIP, download-only, and error retry", async () => {
  const fs = memoryFs();
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    platform: "macos",
    network: {
      "GET https://eta.example.com/artifacts/art-1/3/archive.zip": {
        headers: { "content-type": "application/zip" },
        body: "PK\x03\x04demo",
      },
    },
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
  });

  // Open Artifacts tab and launch preview modal
  await app.press("id:next-rtab-artifacts");
  await app.waitFor("id:next-artifact-row-art-1");
  await app.press("id:next-artifact-row-art-1");
  await app.waitFor("id:next-artifact-preview-modal");
  await app.waitFor("id:next-artifact-preview-frame");

  // Full-bleed edge-to-edge geometry (44px toolbar, zero outer body padding / nested frame inset)
  const modalBox = app.layout("id:next-artifact-preview-modal")!;
  const toolbarBox = app.layout("id:next-artifact-preview-toolbar")!;
  const frameBox = app.layout("id:next-artifact-preview-frame")!;
  expect(toolbarBox.height).toBe(44);
  expect(toolbarBox.y).toBe(modalBox.y);
  expect(frameBox.x).toBe(modalBox.x);
  expect(frameBox.width).toBe(modalBox.width);
  expect(frameBox.y).toBe(toolbarBox.y + toolbarBox.height);
  expect(frameBox.y + frameBox.height).toBe(modalBox.y + modalBox.height);

  // Switch version from v2 to v1 via NextSelect
  await app.press("id:next-artifact-version-select");
  await app.waitFor("id:next-artifact-version-list");
  await app.press("label:Version 1");
  await app.waitUntil(() => app.texts().some((t) => t.includes("art-1@v1")));

  // Live host.artifacts() update adds Version 3 (latest)
  await app.host.send("push-v3");
  await app.press("id:next-artifact-version-select");
  await app.waitFor("label:Version 3 (latest)");
  await app.press("label:Version 3 (latest)");
  await app.waitUntil(() => app.texts().some((t) => t.includes("art-1@v3")));

  // Share publicly -> confirmation modal -> banner -> copy link -> unshare (without reloading preview)
  const callsBeforeShare = app
    .texts()
    .find((t) => t.startsWith("previewCalls:"));
  await app.press("id:next-artifact-share-btn");
  await app.waitFor("id:next-artifact-share-confirm");
  await app.press("id:next-artifact-share-confirm-btn");
  await app.waitFor("id:next-artifact-share-banner");
  expect(app.texts()).toContain("/share/tok-v3/");

  await app.press("id:next-artifact-copy-share-btn");
  await app.waitUntil(
    () => app.clipboard() === "https://eta.example.com/share/tok-v3/",
  );

  await app.press("id:next-artifact-share-btn");
  await app.waitFor("id:next-artifact-share-banner", { state: "gone" });
  expect(app.texts().find((t) => t.startsWith("previewCalls:"))).toBe(
    callsBeforeShare,
  );

  // Export PDF & Download ZIP controls trigger cleanly
  expect(app.shows("id:next-artifact-export-pdf-btn")).toBe(true);
  await app.press("id:next-artifact-export-pdf-btn");
  await app.press("id:next-artifact-download-btn");
  await app.waitFor("id:next-artifact-saved-banner");
  expect([...fs.files.keys()]).toEqual([
    `\${homeDir}/Downloads/Q4 Launch Metrics-v3.zip`,
  ]);

  await app.press("id:next-artifact-close-btn");
  await app.waitFor("id:next-artifact-preview-modal", { state: "gone" });

  // Download-only artifact renders download empty state
  await app.press("id:fixture-open-download-only");
  await app.waitFor("id:next-artifact-download-only");
  expect(app.texts()).toContain("Available as a ZIP download");
  expect(app.shows("id:next-artifact-export-pdf-btn")).toBe(false);
  await app.press("id:next-artifact-close-btn");
  await app.waitFor("id:next-artifact-preview-modal", { state: "gone" });

  // Preview failure shows error state and Retry recovers
  await app.press("id:fixture-enable-fail");
  await app.press("id:next-artifact-row-art-1");
  await app.waitFor("id:next-artifact-preview-error");
  await app.press("id:next-artifact-preview-error-retry");
  await app.waitFor("id:next-artifact-preview-frame");
});

test("NextFilesTab opens unified NextFilePreviewModal with Markdown preview, copy path, image preview, and @mention into composer", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.press("id:next-rtab-files");
  await app.waitFor("id:next-file-node-README.md");

  // Open README.md -> Source view -> toggle Markdown Preview -> Copy path -> Mention into composer
  await app.press("id:next-file-node-README.md");
  await app.waitFor("id:next-local-file-viewer");
  await app.waitFor("id:next-file-source-viewer");

  await app.press("label:Preview");
  await app.waitFor("id:next-file-markdown-preview");
  expect(app.texts().join(" ")).toContain("Rendered markdown preview.");

  await app.press("id:next-file-copy-path-btn");
  await app.waitUntil(() => app.clipboard() === "README.md");

  await app.press("id:next-file-mention-btn");
  await app.waitFor("id:next-local-file-viewer", { state: "gone" });
  await app.waitUntil(() => app.texts().some((t) => t.includes("@README.md")));

  // Open diagram.png -> renders image preview
  await app.press("id:next-file-node-diagram.png");
  await app.waitFor("id:next-local-file-viewer");
  await app.waitFor("label:diagram.png >> nth=1");
  await app.press("label:Close");
  await app.waitFor("id:next-local-file-viewer", { state: "gone" });

  // Open demo.mp4 -> renders streaming video player instead of Binary file
  await app.press("id:next-file-node-demo.mp4");
  await app.waitFor("id:next-local-file-viewer");
  await app.waitFor("id:file-video-player");
  expect(app.shows("text:Binary file")).toBe(false);
  await app.press("label:Close");
});

test("ArtifactPreviewModal keeps an opaque light canvas behind direct WebView previews in Dark mode", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    platform: "windows",
    colorScheme: "dark",
  });

  await app.press("id:next-rtab-artifacts");
  await app.waitFor("id:next-artifact-row-art-1");
  await app.press("id:next-artifact-row-art-1");
  await app.waitFor("id:next-artifact-preview-modal");
  await app.waitFor("id:next-artifact-preview-surface");

  expect(
    app.viewStyle("id:next-artifact-preview-surface")?.backgroundColor,
  ).toBe("#ffffffff");
  expect(
    app.viewStyle("id:next-artifact-preview-modal")?.backgroundColor,
  ).not.toBe("#ffffffff");
});
