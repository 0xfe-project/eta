import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-editor-perf.tsx";

interface PerfSnapshot {
  messageStringify: number;
  textViewParse: number;
  outboxEffects: number;
  paletteReads: number;
  storageSetCalls: number;
  composerStorageWrites: number;
  lastComposerStorageValue: string;
  docDraftStorageWrites: number;
  editorGetJson: number;
  targetRuns: number;
  chipActiveRuns: number;
  placeholderRuns: number;
  commentMentionsRuns: number;
  lastCommentMentions: string[];
  foldIdentityPreserved: boolean;
  docDraftCoalescedWrites: number;
  docDraftFinalText: string;
  storageSetSpyActive: boolean;
  perfDocText: string;
  chatSelectedIds: string[];
}

async function readSnapshot(app: App): Promise<PerfSnapshot> {
  await app.press("id:perf-snapshot");
  const raw = app.texts().find((t) => t.startsWith("SNAP:"));
  expect(raw).toBeTruthy();
  return JSON.parse(raw!.slice("SNAP:".length)) as PerfSnapshot;
}

test("typing 20 characters in NextComposer triggers 0 NextChatPage/keptMessages/NextMessageStream/NextMarkdown recomputations", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 1280,
    height: 800,
    locale: "en-US",
    clock: { time: 1000 },
  });

  await app.waitFor("id:next-composer-input");
  await app.waitFor("text:User prompt #1");

  await app.press("id:perf-reset");
  // First char transitions Send disabled -> enabled; verify transcript counters stay 0 from char 1.
  await app.type("id:next-composer-input", "a");
  await app.press("id:perf-reset-palette");

  // Type remaining 19 characters (20 total) and let the 300ms debounced draft save execute.
  await app.type("id:next-composer-input", "bcdefghijklmnopqrst");
  await app.wait(400);

  const snap = await readSnapshot(app);
  expect(snap.messageStringify).toBe(0);
  expect(snap.textViewParse).toBe(0);
  expect(snap.outboxEffects).toBe(0);
  expect(snap.paletteReads).toBe(0);

  // Confirm draft actually saved to Storage after debounce.
  const conv1Key = Object.keys(app.storage()).find(
    (k) => k.startsWith("eta.composer.v2.") && k.includes("conv-1"),
  );
  expect(conv1Key).toBeTruthy();
  expect(app.storage()[conv1Key!]).toContain("abcdefghijklmnopqrst");
});

test("typing 1 character crosses session.getJSON() at most once across all editor plugins", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 1280,
    height: 800,
    locale: "en-US",
    clock: { time: 1000 },
  });

  await app.press("id:perf-mode-editor");
  await app.waitFor("id:perf-full-editor");

  await app.press("id:perf-reset");
  await app.type("id:perf-full-editor", "x");
  // Wait past the 300ms draft debounce so draft plugin also reads editor.doc().
  await app.wait(400);

  const afterOne = await readSnapshot(app);
  expect(afterOne.editorGetJson).toBe(1);
  expect(afterOne.perfDocText).toBe("x");

  await app.press("id:perf-reset");
  await app.type("id:perf-full-editor", "yz123");
  await app.wait(400);

  const afterFive = await readSnapshot(app);
  expect(afterFive.editorGetJson).toBeGreaterThanOrEqual(1);
  expect(afterFive.editorGetJson).toBeLessThanOrEqual(5);
  expect(afterFive.perfDocText).toBe("xyz123");
});

test("rapid typing within 300ms coalesces Storage.setItem into a single write and flushes cleanly before unmount and send", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 1280,
    height: 800,
    locale: "en-US",
    clock: { time: 1000 },
  });

  await app.waitFor("id:next-composer-input");
  await app.press("id:perf-reset");

  // 1. Rapid burst within 300ms performs 0 immediate writes, then 1 coalesced write after 300ms.
  await app.type("id:next-composer-input", "rapid-typing-20chars");
  const beforeDebounce = await readSnapshot(app);
  const conv1Key = () =>
    Object.keys(app.storage()).find(
      (k) => k.startsWith("eta.composer.v2.") && k.includes("conv-1"),
    );
  expect(app.storage()[conv1Key() ?? ""] ?? "").not.toContain(
    "rapid-typing-20chars",
  );
  if (beforeDebounce.storageSetSpyActive) {
    expect(beforeDebounce.composerStorageWrites).toBe(0);
  }

  await app.wait(400);
  const afterDebounce = await readSnapshot(app);
  if (afterDebounce.storageSetSpyActive) {
    expect(afterDebounce.composerStorageWrites).toBe(1);
  }
  expect(app.storage()[conv1Key()!]).toContain("rapid-typing-20chars");

  // 2. Unmount/switch before 300ms flushes typed draft immediately without loss.
  await app.press("id:perf-reset");
  await app.type("id:next-composer-input", " +flushed");
  await app.press("id:perf-switch-conv-2");
  await app.waitFor("text:No messages yet");
  expect(app.storage()[conv1Key()!]).toContain("rapid-typing-20chars +flushed");

  await app.press("id:perf-switch-conv-1");
  await app.waitFor("text:User prompt #1");

  // 3. Send before 300ms flushes clear cleanly and never resurrects stale text.
  await app.press("id:perf-reset");
  await app.type("id:next-composer-input", "!");
  await app.press("id:next-composer-send-btn");
  await app.waitFor("text:!rapid-typing-20chars +flushed");
  await app.wait(400);
  const savedAfterSend = app.storage()[conv1Key() ?? ""];
  expect(savedAfterSend ?? "").not.toContain("rapid-typing-20chars");

  // 4. openDocDraft coalesces rapid burst writes into a single Storage.setItem.
  await app.press("id:perf-doc-draft-burst");
  const burstSnap = await readSnapshot(app);
  expect(burstSnap.docDraftFinalText).toBe("v10");
  if (burstSnap.storageSetSpyActive) {
    expect(burstSnap.docDraftCoalescedWrites).toBe(1);
  }
  const docDraftKey = Object.keys(app.storage()).find((k) =>
    k.startsWith("eta.perf-doc-draft."),
  );
  expect(docDraftKey).toBeTruthy();
  expect(app.storage()[docDraftKey!]).toContain("v10");
});

test("plain typing without @mentions does not re-emit recipient chip styles or task-comment mentions", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 1280,
    height: 800,
    locale: "en-US",
    clock: { time: 1000 },
  });

  // Check NextComposer recipient chip accessibility & zero palette re-emission on plain typing.
  await app.waitFor("id:next-recipient-neon");
  expect(app.accessibility("id:next-recipient-neon")?.selected).toBe(true);
  expect(app.accessibility("id:next-recipient-fable")?.selected).toBe(false);

  // Switch to editor harness with reactive counters on target, chip active, placeholder, and task-comment mentions.
  await app.press("id:perf-mode-editor");
  await app.waitFor("id:perf-chat-controller-input");
  await app.press("id:perf-reset");

  await app.type("id:perf-chat-controller-input", "plain typing message");
  await app.type("id:perf-comment-controller-input", "plain task comment");

  const plainSnap = await readSnapshot(app);
  expect(plainSnap.targetRuns).toBe(0);
  expect(plainSnap.chipActiveRuns).toBe(0);
  expect(plainSnap.placeholderRuns).toBe(0);
  expect(plainSnap.commentMentionsRuns).toBe(0);
  expect(plainSnap.chatSelectedIds).toEqual(["neon"]);

  // Typing @Fable updates target & chip active state cleanly; inserting @Bo updates task comment mentions.
  await app.type("id:perf-chat-controller-input", " @Fable");
  await app.press("id:perf-comment-insert-mention");

  const mentionSnap = await readSnapshot(app);
  expect(mentionSnap.targetRuns).toBeGreaterThanOrEqual(1);
  expect(mentionSnap.chipActiveRuns).toBeGreaterThanOrEqual(1);
  expect(mentionSnap.placeholderRuns).toBeGreaterThanOrEqual(1);
  expect(mentionSnap.chatSelectedIds).toEqual(["fable"]);
  expect(mentionSnap.commentMentionsRuns).toBeGreaterThanOrEqual(1);
  expect(mentionSnap.lastCommentMentions).toEqual(["bo"]);
});

test("NextMarkdown equality guard skips re-parsing unchanged source and FoldedTimelineMessage preserves wrapper identity", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 1280,
    height: 800,
    locale: "en-US",
    clock: { time: 1000 },
  });

  await app.press("id:perf-fold-identity");
  const foldSnap = await readSnapshot(app);
  expect(foldSnap.foldIdentityPreserved).toBe(true);

  await app.press("id:perf-reset");
  await app.press("id:perf-mode-markdown");
  await app.waitFor("id:next-markdown");
  const afterMount = await readSnapshot(app);
  expect(afterMount.textViewParse).toBeGreaterThanOrEqual(1);

  await app.press("id:perf-reset");
  await app.press("id:perf-md-rerender");
  await app.wait(50);

  const mdSnap = await readSnapshot(app);
  expect(mdSnap.textViewParse).toBe(0);
});
