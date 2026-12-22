import type { ArtifactView } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import {
  artifactFilename,
  artifactPreviewBackdrop,
  artifactVersionLabel,
  previewDocument,
  readResponseBytes,
  resolveArtifactState,
  savedNotice,
} from "../src/shared/artifact-preview";
import {
  canShareArtifact,
  hostArtifactUrl,
  validateArtifactShareUrl,
} from "../src/shared/preview-url";
import { light } from "../src/shared/theme";

test("hostArtifactUrl validates origin, path prefix, and credentials", () => {
  const host = { address: () => ({ origin: "http://127.0.0.1:8787" }) };
  expect(
    hostArtifactUrl(host, "/preview/abc/index.html", "/preview/").href,
  ).toBe("http://127.0.0.1:8787/preview/abc/index.html");
  expect(() =>
    hostArtifactUrl(host, "https://evil.invalid/preview/abc", "/preview/"),
  ).toThrow();
  expect(() =>
    hostArtifactUrl(host, "/artifacts/abc/v1.zip", "/preview/"),
  ).toThrow();
  expect(() =>
    hostArtifactUrl({ address: () => null }, "/preview/abc", "/preview/"),
  ).toThrow();
});

test("public artifact links exclude local and private hosts, including ports and IPv6", () => {
  for (const name of [
    "localhost",
    "app.localhost.",
    "app.localhost..",
    "home.arpa",
    "eta.home.arpa",
    "eta.local",
    "host.lan",
    "127.0.0.1",
    "127.1",
    "0.0.0.0",
    "10.0.0.1",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.2",
    "169.254.1.1",
    "100.64.0.1",
    "[::1]",
    "[::]",
    "[fc00::1]",
    "[fe80::1]",
    "[::ffff:192.168.1.1]",
  ]) {
    const origin = `http://${name}:8787`;
    expect(canShareArtifact(origin)).toBe(false);
    expect(() => validateArtifactShareUrl("/share/tok/", origin)).toThrow();
  }
  for (const name of [
    "eta.example.com",
    "localhost.example.com",
    "172.15.0.1",
    "172.32.0.1",
    "8.8.8.8",
    "[2606:4700:4700::1111]",
  ])
    expect(canShareArtifact(`https://${name}:443`)).toBe(true);
  expect(canShareArtifact(undefined)).toBe(false);
  expect(canShareArtifact("invalid")).toBe(false);
  expect(
    canShareArtifact("https://eta.example.com", "http://localhost/share/tok/"),
  ).toBe(false);
  expect(
    validateArtifactShareUrl("/share/tok123/", "https://eta.example.com").href,
  ).toBe("https://eta.example.com/share/tok123/");
  expect(() =>
    validateArtifactShareUrl("javascript:alert(1)", "http://127.0.0.1:8787"),
  ).toThrow();
  expect(() =>
    validateArtifactShareUrl(
      "https://user:pass@example.com/share/x",
      "http://127.0.0.1:8787",
    ),
  ).toThrow();
});

test("previewDocument generates sandboxed CSP iframe document with escaped URL and eta:print relay", () => {
  const html = previewDocument(
    new URL('http://127.0.0.1:8787/preview/cap-1/index.html?a=1&b="x"'),
  );
  expect(html).toContain("frame-src http://127.0.0.1:8787");
  expect(html).toContain(
    'sandbox="allow-scripts allow-forms allow-modals allow-downloads"',
  );
  expect(html).toContain("background:#fff");
  expect(html).toContain("&amp;b=%22x%22");
  expect(html).toContain('e.data==="eta:print"');
  expect(artifactPreviewBackdrop).toBe(light.canvas);
});

test("artifactFilename sanitizes unsafe characters and applies extension", () => {
  expect(artifactFilename("..My/Report: Q4?", 3, "pdf")).toBe(
    "My-Report- Q4--v3.pdf",
  );
  expect(artifactFilename("///", 1, "zip")).toBe("----v1.zip");
  expect(artifactFilename("   ", 2, "zip")).toBe("Artifact-v2.zip");
});

test("savedNotice and artifactVersionLabel format expected localized labels", () => {
  expect(
    savedNotice({
      path: "/tmp/Downloads/a.pdf",
      name: "a.pdf",
      downloads: true,
    }),
  ).toEqual({
    title: "Saved to your Downloads folder · a.pdf",
    detail: undefined,
    path: "/tmp/Downloads/a.pdf",
    showWhenQuick: true,
  });
  expect(savedNotice(undefined)).toBeUndefined();
  expect(artifactVersionLabel(3, 3)).toBe("Version 3 (latest)");
  expect(artifactVersionLabel(2, 3)).toBe("Version 2");
});

test("resolveArtifactState merges live host.artifacts() updates and detects viewer/noVersion", () => {
  const liveArtifact: ArtifactView = {
    id: "art-1",
    title: "Live Report",
    conversationId: "conv-1",
    taskId: null,
    publisherAgentId: "neon",
    createdAt: 1,
    updatedAt: 2,
    versions: [
      {
        number: 2,
        kind: "html",
        viewer: "iframe",
        files: 1,
        bytes: 100,
        size: 100,
        createdAt: 2,
        archiveUrl: "/artifacts/art-1/2/archive.zip",
        shareUrl: "/share/tok/",
        sharedAt: 2,
      },
      {
        number: 1,
        kind: "zip",
        viewer: "download",
        files: 1,
        bytes: 80,
        size: 80,
        createdAt: 1,
        archiveUrl: "/artifacts/art-1/1/archive.zip",
        shareUrl: null,
        sharedAt: null,
      },
    ],
  };

  const latest = resolveArtifactState({ id: "art-1", title: "Old Title" }, [
    liveArtifact,
  ]);
  expect(latest.title).toBe("Live Report");
  expect(latest.version).toBe(2);
  expect(latest.hasViewer).toBe(true);
  expect(latest.isDownloadOnly).toBe(false);
  expect(latest.entry?.shareUrl).toBe("/share/tok/");

  const v1 = resolveArtifactState(
    { id: "art-1", title: "Old Title" },
    [liveArtifact],
    1,
  );
  expect(v1.version).toBe(1);
  expect(v1.hasViewer).toBe(false);
  expect(v1.isDownloadOnly).toBe(true);

  const empty = resolveArtifactState(
    { id: "art-empty", title: "Empty", versions: [] },
    [],
  );
  expect(empty.hasNoVersion).toBe(true);
});

test("readResponseBytes reads chunked stream and reports fractional progress", async () => {
  const chunks = [new Uint8Array([1, 2]), new Uint8Array([3, 4, 5])];
  let idx = 0;
  const response = {
    headers: new Headers({ "content-length": "5" }),
    body: {
      getReader: () => ({
        read: async () =>
          idx < chunks.length
            ? { done: false, value: chunks[idx++] }
            : { done: true, value: undefined },
      }),
    },
  } as unknown as Response;

  const progress: number[] = [];
  const bytes = await readResponseBytes(response, (fraction) =>
    progress.push(fraction),
  );
  expect([...bytes]).toEqual([1, 2, 3, 4, 5]);
  expect(progress).toEqual([0, 0.4, 1]);
});
