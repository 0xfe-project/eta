import type { ArtifactView } from "@eta/client-contracts";
import type { ContextMenuEvent } from "nsh";
import type { useHost } from "../src/services/host";
import { expect, open, test } from "nsh/test";
import { handleArtifactContextMenu } from "../src/pages/chat/artifacts/row";

const fixture = "./fixtures/artifact-open-browser.tsx";

const now = Date.now();

function makeArtifact(
  id: string,
  version: number,
  viewer: "iframe" | "download" = "iframe",
): ArtifactView {
  return {
    id,
    title: `Artifact ${id}`,
    publisherAgentId: "ada",
    taskId: null,
    conversationId: "group",
    versions: [
      {
        number: version,
        kind: viewer === "iframe" ? "site" : "archive",
        viewer,
        files: 1,
        bytes: 100,
        size: 100,
        createdAt: now,
        archiveUrl: `/artifacts/${id}/${version}/archive.zip`,
        shareUrl: null,
        sharedAt: null,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };
}

function contextMenuEvent(
  modifiers: Partial<ContextMenuEvent["modifiers"]> = {},
): ContextMenuEvent {
  return {
    position: { x: 10, y: 10 },
    pagePosition: { x: 10, y: 10 },
    pointerType: "mouse",
    modifiers: {
      control: false,
      alt: false,
      shift: false,
      platform: false,
      altGraph: false,
      ...modifiers,
    },
  };
}

function mockHost(previewUrl = "/preview/cap-1/index.html") {
  const calls: { target: string; action: string; args: unknown }[] = [];
  const actions: Promise<unknown>[] = [];
  const host = {
    address: () => ({ origin: "https://eta.example" }),
    call: async (target: string, action: string, args: unknown) => {
      calls.push({ target, action, args });
      return { url: previewUrl, expiresAt: now + 60_000 };
    },
    action: <T,>(work: () => Promise<T>) => {
      const run = work().catch(() => undefined);
      actions.push(run);
      return run;
    },
  } as unknown as ReturnType<typeof useHost>;
  return {
    host,
    calls,
    flush: () => Promise.all(actions),
  };
}

test("Ctrl+right-click and Cmd+right-click resolve preview URL and call openUrl", async () => {
  const { host, calls, flush } = mockHost("/preview/art-1/v2/index.html");
  const opened: string[] = [];
  const openStub = async (url: string) => {
    opened.push(url);
    return { opened: true };
  };

  // Ctrl + right-click
  handleArtifactContextMenu(
    contextMenuEvent({ control: true }),
    host,
    makeArtifact("art-1", 2),
    2,
    openStub,
  );
  await flush();
  expect(calls).toEqual([
    {
      target: "artifacts",
      action: "preview",
      args: { artifactId: "art-1", version: 2 },
    },
  ]);
  expect(opened).toEqual(["https://eta.example/preview/art-1/v2/index.html"]);

  // Cmd (platform) + right-click
  handleArtifactContextMenu(
    contextMenuEvent({ platform: true }),
    host,
    makeArtifact("art-2", 3),
    undefined,
    openStub,
  );
  await flush();
  expect(calls).toHaveLength(2);
  expect(calls[1]).toEqual({
    target: "artifacts",
    action: "preview",
    args: { artifactId: "art-2", version: 3 },
  });
  expect(opened).toEqual([
    "https://eta.example/preview/art-1/v2/index.html",
    "https://eta.example/preview/art-1/v2/index.html",
  ]);
});

test("plain right-click, download-only artifacts, and invalid preview URLs do not call openUrl", async () => {
  const opened: string[] = [];
  const openStub = async (url: string) => {
    opened.push(url);
    return { opened: true };
  };

  // Plain right-click (no modifier)
  const plain = mockHost();
  handleArtifactContextMenu(
    contextMenuEvent(),
    plain.host,
    makeArtifact("art-1", 1),
    1,
    openStub,
  );
  await plain.flush();
  expect(plain.calls).toEqual([]);
  expect(opened).toEqual([]);

  // Download-only artifact
  const dl = mockHost();
  handleArtifactContextMenu(
    contextMenuEvent({ control: true }),
    dl.host,
    makeArtifact("art-dl", 1, "download"),
    1,
    openStub,
  );
  await dl.flush();
  expect(dl.calls).toEqual([]);
  expect(opened).toEqual([]);

  // Invalid origin / prefix
  const invalid = mockHost("https://evil.example/preview/cap-1/index.html");
  handleArtifactContextMenu(
    contextMenuEvent({ control: true }),
    invalid.host,
    makeArtifact("art-bad", 1),
    1,
    openStub,
  );
  await invalid.flush();
  expect(invalid.calls).toHaveLength(1);
  expect(opened).toEqual([]);
});

test("rendered inline and list artifact rows ignore plain right-click and open in-app preview on press", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 900,
    height: 600,
    locale: "en-US",
  });

  // Plain right-click does nothing
  await app.rightClick("label:Inline Report · Version 2");
  await app.rightClick("label:List Spec · Version 1");
  expect(app.openedUrls()).toEqual([]);
  expect(app.texts()).toContain("Preview: closed");

  // Plain press opens the in-app preview without calling openUrl
  await app.press("label:Inline Report · Version 2");
  expect(app.texts()).toContain("Preview: Inline Report");
  expect(app.openedUrls()).toEqual([]);

  await app.press("label:List Spec · Version 1");
  expect(app.texts()).toContain("Preview: List Spec");
  expect(app.openedUrls()).toEqual([]);
});
