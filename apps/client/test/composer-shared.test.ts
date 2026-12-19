import type {
  AttachmentView,
  MemberView,
  MessageView,
} from "@eta/client-contracts";
import {
  composerTarget,
  mentionedMembers,
} from "@eta/client-contracts/composer-target";
import { expect, test } from "nsh/test";
import {
  applyCompletionItem,
  detectCompletionTrigger,
  filterCompletionItems,
} from "../src/shared/composer-completion";
import {
  buildOutgoingPayload,
  draftToPlainParts,
  plainPartsToDoc,
  prependPlainMessage,
} from "../src/shared/composer-draft";
import {
  attachmentsOf,
  deliveries,
  formatWaitingNames,
  heldWokeIds,
  outgoingRow,
  shownMessageIds,
  waitsForOf,
} from "../src/shared/outbox";

test("detectCompletionTrigger parses @mention and #file at cursor", () => {
  expect(detectCompletionTrigger("hello @ne")).toEqual({
    kind: "mention",
    query: "ne",
    start: 6,
    end: 9,
  });
  expect(detectCompletionTrigger("hello，@")).toEqual({
    kind: "mention",
    query: "",
    start: 6,
    end: 7,
  });
  expect(detectCompletionTrigger("check #comp")).toEqual({
    kind: "file",
    query: "comp",
    start: 6,
    end: 11,
  });
  expect(detectCompletionTrigger("email@example.com")).toBeNull();
  expect(detectCompletionTrigger("C#")).toBeNull();
  expect(detectCompletionTrigger("hello @ne world", 9)).toEqual({
    kind: "mention",
    query: "ne",
    start: 6,
    end: 9,
  });
});

test("filterCompletionItems disambiguates duplicate member names and includes @everyone", () => {
  const trigger = detectCompletionTrigger("@")!;
  const items = filterCompletionItems(trigger, {
    members: [
      { id: "agent-111111", name: "Neon", busy: false },
      { id: "agent-222222", name: "Neon", busy: true },
      { id: "agent-333333", name: "Fable", busy: false },
    ],
    files: ["src/app.ts"],
    hasProject: true,
    everyoneLabel: "everyone",
  });

  expect(items.map((i) => i.label)).toEqual([
    "Neon·agent-",
    "Neon·agent-",
    "Fable",
    "everyone",
  ]);
  expect(items[0]!.insertText).toBe("@Neon·agent- ");
  expect(items[1]).toMatchObject({ kind: "member", busy: true });

  const applied = applyCompletionItem(
    "hi @",
    detectCompletionTrigger("hi @")!,
    items[2]!,
  );
  expect(applied).toEqual({ text: "hi @Fable ", cursor: 10 });
});

test("filterCompletionItems handles #file only when project exists", () => {
  const trigger = detectCompletionTrigger("see #cmp")!;
  expect(
    filterCompletionItems(trigger, {
      members: [],
      files: ["apps/client/src/next/pages/chat/composer.tsx", "README.md"],
      hasProject: false,
    }),
  ).toEqual([]);

  const items = filterCompletionItems(trigger, {
    members: [],
    files: ["apps/client/src/next/pages/chat/composer.tsx", "README.md"],
    hasProject: true,
  });
  expect(items).toEqual([
    {
      kind: "file",
      id: "apps/client/src/next/pages/chat/composer.tsx",
      label: "apps/client/src/next/pages/chat/composer.tsx",
      insertText: "apps/client/src/next/pages/chat/composer.tsx ",
    },
  ]);

  const applied = applyCompletionItem("see #cmp", trigger, items[0]!);
  expect(applied.text).toBe(
    "see apps/client/src/next/pages/chat/composer.tsx ",
  );
});

test("plainPartsToDoc, draftToPlainParts, buildOutgoingPayload, and prependPlainMessage round-trip", () => {
  const att: AttachmentView = {
    id: "att-1",
    name: "log.txt",
    contentType: "text/plain",
    size: 120,
  };
  const doc = plainPartsToDoc({
    text: "Please check this",
    pasteBlocks: [{ id: "p1", text: "line1\nline2\nline3\nline4" }],
    attachments: [att],
  });
  expect(doc).not.toBeNull();

  const restored = draftToPlainParts(doc);
  expect(restored.text).toBe("Please check this");
  expect(restored.pasteBlocks).toEqual([
    { id: "p1", text: "line1\nline2\nline3\nline4" },
  ]);
  expect(restored.fileIds).toEqual(["att-1"]);

  const payload = buildOutgoingPayload({
    text: "Please check this",
    pasteBlocks: restored.pasteBlocks,
  });
  expect(payload.text).toBe("line1\nline2\nline3\nline4\nPlease check this");
  expect(payload.blocks).toEqual([[0, 23]]);

  const pulled = prependPlainMessage(
    { text: "existing draft", pasteBlocks: [], fileIds: [] },
    { text: payload.text, blocks: payload.blocks, attachments: [att] },
    () => "pulled-1",
  );
  expect(pulled.pasteBlocks).toEqual([
    { id: "pulled-1", text: "line1\nline2\nline3\nline4" },
  ]);
  expect(pulled.text).toBe("Please check this\n\nexisting draft");
  expect(pulled.fileIds).toEqual(["att-1"]);
});

test("shared outbox helpers compute waitsForOf, deliveries, outgoingRow, and held metadata", () => {
  const members: MemberView[] = [
    { agentId: "a1", sessionId: "s1", status: "working", lastSeq: 1 },
    { agentId: "a2", sessionId: "s2", status: "idle", lastSeq: 1 },
  ];
  expect(
    waitsForOf({ kind: "group", members, steward: "a1", mentions: undefined }),
  ).toEqual(["a1"]);
  expect(
    waitsForOf({ kind: "group", members, steward: "a1", mentions: ["a2"] }),
  ).toEqual([]);

  const msg = {
    id: "m-1",
    text: "hello",
    attachments: [],
    at: 100,
    waitsFor: ["a1"],
  };
  const list = deliveries({
    outgoing: [msg],
    landed: {},
    shown: new Set(),
  });
  expect(list).toHaveLength(1);
  expect(list[0]!.waitsFor).toEqual(["a1"]);

  const row = outgoingRow("conv-1", msg);
  expect(row.id).toBe("m-1");
  expect(row.text).toBe("hello");

  const heldMsg = {
    id: "h-1",
    conversationId: "conv-1",
    seq: 1,
    kind: "message",
    author: "user",
    agentId: null,
    text: "queued",
    thinking: "",
    status: "done",
    revision: 0,
    mentions: [],
    rootMessageId: "h-1",
    replyToId: null,
    data: {
      woke: ["a1"],
      attachments: [
        {
          id: "f1",
          name: "a.png",
          contentType: "image/png",
          size: 10,
        },
      ],
    },
    createdAt: 1,
    updatedAt: 1,
  } as MessageView;

  expect(heldWokeIds(heldMsg)).toEqual(["a1"]);
  expect(attachmentsOf(heldMsg)).toHaveLength(1);
  expect(
    formatWaitingNames(["a1", "a2"], (id) => id.toUpperCase(), {
      maxNames: 3,
      themLabel: "them",
      separator: ", ",
    }),
  ).toBe("A1, A2");
});

test("shownMessageIds includes absorbed mergedIds so deliveries settles coalesced landed entries", () => {
  const m1 = {
    id: "m1",
    conversationId: "conv-1",
    seq: 1,
    kind: "message",
    author: "user",
    agentId: null,
    text: "one\n\ntwo",
    thinking: "",
    status: "done",
    revision: 2,
    mentions: [],
    rootMessageId: "m1",
    replyToId: null,
    data: { woke: ["a1"], mergedIds: ["m2", 123, "m3"] },
    createdAt: 1,
    updatedAt: 2,
  } as MessageView;
  const h1 = {
    id: "h1",
    conversationId: "conv-1",
    seq: 2,
    kind: "message",
    author: "user",
    agentId: null,
    text: "held",
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: "h1",
    replyToId: null,
    data: { held: true, mergedIds: ["h2"] },
    createdAt: 3,
    updatedAt: 3,
  } as MessageView;

  const shown = shownMessageIds([m1], [h1]);
  expect([...shown].sort()).toEqual(["h1", "h2", "m1", "m2", "m3"]);

  const pending = deliveries({
    outgoing: [],
    landed: {
      m2: {
        message: { id: "m2", text: "two", attachments: [], at: 200 },
        held: ["a1"],
      },
      m4: {
        message: { id: "m4", text: "four", attachments: [], at: 300 },
        held: ["a1"],
      },
    },
    shown,
  });
  expect(pending.map((entry) => entry.message.id)).toEqual(["m4"]);
});

test("composerTarget and mentionedMembers resolve non-member @Captain without pulling Captain into @everyone or steward routing", () => {
  const members = [
    { id: "neon", name: "Neon" },
    { id: "gold", name: "Gold" },
  ];
  const captain = { id: "captain", name: "Captain" };

  // Explicit @Captain / @captain resolves to Captain even when Captain is not in members.
  expect(
    composerTarget({
      text: "@Captain please review",
      members,
      extra: [captain],
      steward: members[0],
      sticky: undefined,
    }),
  ).toEqual({
    kind: "members",
    ids: ["captain"],
    mentions: ["captain"],
    sticky: ["captain"],
  });
  expect(
    composerTarget({
      text: "check with @captain",
      members,
      extra: [captain],
      steward: members[0],
      sticky: undefined,
    }),
  ).toEqual({
    kind: "members",
    ids: ["captain"],
    mentions: ["captain"],
    sticky: ["captain"],
  });

  // Written order preserved when mixing members and extra Captain.
  expect(mentionedMembers("@Neon and @Captain", members, [captain])).toEqual([
    "neon",
    "captain",
  ]);

  // Plain text without @Captain keeps steward routing.
  expect(
    composerTarget({
      text: "hello team",
      members,
      extra: [captain],
      steward: members[0],
      sticky: undefined,
    }),
  ).toEqual({
    kind: "steward",
    ids: ["neon"],
    mentions: [],
    sticky: undefined,
  });

  // @everyone / @所有人 and sticky "everyone" exclude non-member Captain.
  expect(
    composerTarget({
      text: "@everyone standup",
      members,
      extra: [captain],
      steward: members[0],
      sticky: undefined,
    }),
  ).toEqual({
    kind: "everyone",
    ids: ["neon", "gold"],
    mentions: ["neon", "gold"],
    sticky: "everyone",
  });
  expect(
    composerTarget({
      text: "@所有人 同步进度",
      members,
      extra: [captain],
      steward: members[0],
      sticky: undefined,
    }),
  ).toEqual({
    kind: "everyone",
    ids: ["neon", "gold"],
    mentions: ["neon", "gold"],
    sticky: "everyone",
  });
  expect(
    composerTarget({
      text: "follow up",
      members,
      extra: [captain],
      steward: members[0],
      sticky: "everyone",
    }),
  ).toEqual({
    kind: "everyone",
    ids: ["neon", "gold"],
    mentions: ["neon", "gold"],
    sticky: "everyone",
  });

  // Combining @everyone and explicit @Captain includes both members and Captain.
  expect(
    composerTarget({
      text: "@everyone and @Captain",
      members,
      extra: [captain],
      steward: members[0],
      sticky: undefined,
    }),
  ).toEqual({
    kind: "everyone",
    ids: ["neon", "gold", "captain"],
    mentions: ["neon", "gold", "captain"],
    sticky: "everyone",
  });

  // Deduplicates when Captain is already a member.
  expect(
    mentionedMembers("@Captain check", [...members, captain], [captain]),
  ).toEqual(["captain"]);
  expect(
    composerTarget({
      text: "@everyone check",
      members: [...members, captain],
      extra: [captain],
      steward: members[0],
      sticky: undefined,
    }),
  ).toEqual({
    kind: "everyone",
    ids: ["neon", "gold", "captain"],
    mentions: ["neon", "gold", "captain"],
    sticky: "everyone",
  });

  // waitsForOf does not hold an explicit @Captain message behind a busy steward.
  const busyMembers: MemberView[] = [
    { agentId: "neon", sessionId: "s1", status: "working", lastSeq: 1 },
    { agentId: "gold", sessionId: "s2", status: "idle", lastSeq: 1 },
  ];
  expect(
    waitsForOf({
      kind: "group",
      members: busyMembers,
      steward: "neon",
      mentions: ["captain"],
      captainId: "captain",
    }),
  ).toEqual([]);
  expect(
    waitsForOf({
      kind: "group",
      members: busyMembers,
      steward: "neon",
      mentions: [],
      captainId: "captain",
    }),
  ).toEqual(["neon"]);
});
