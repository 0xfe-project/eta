import type {
  MachineView,
  MessageView,
  ProjectView,
} from "@eta/client-contracts";
import {
  currentPage,
  openFlow,
  queryMode,
  setQuery,
} from "@eta/client-contracts";
import { signal } from "nsh";
import { describe, expect, test } from "nsh/test";
import { createHost } from "../src/services/host";
import { channelMessageParts } from "../src/shared/channel-message";
import {
  failedReplyDetails,
  findRetryPromptSource,
  sameFailureAsNext,
} from "../src/shared/chat-message-helpers";
import {
  hasNewAppendedUserMessage,
  isAwayFromBottom,
  shouldAutoLoadOlder,
} from "../src/shared/chat-scroll";
import {
  keyedContextItems,
  parseContextTools,
  parsePromptBlocks,
  resolveRuntimeLabel,
} from "../src/shared/member-context";
import { placeChoices } from "../src/shared/new-conversation/place-choices";
import { formatBackgroundElapsed } from "../src/shared/process-helpers";

function msg(
  overrides: Partial<MessageView> & { id: string; seq: number },
): MessageView {
  return {
    conversationId: "conv-1",
    kind: "message",
    author: "user",
    agentId: null,
    text: "",
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {},
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

describe("chat-scroll helpers", () => {
  test("hasNewAppendedUserMessage ignores prepended history", () => {
    const u1 = msg({ id: "u-1", seq: 1, author: "user", text: "old user" });
    const a1 = msg({ id: "a-1", seq: 2, author: "agent", text: "old reply" });
    const u2 = msg({ id: "u-2", seq: 3, author: "user", text: "current user" });
    const a2 = msg({
      id: "a-2",
      seq: 4,
      author: "agent",
      text: "current reply",
    });
    const u3 = msg({ id: "u-3", seq: 5, author: "user", text: "newly sent" });

    // Prepending u1/a1 before [u2, a2] keeps tailId === "a-2": must NOT trigger jump to end
    expect(
      hasNewAppendedUserMessage("a-2", 2, [u1, a1, u2, a2]),
    ).toBeUndefined();

    // Appending u3 strictly after tailId "a-2": MUST detect u3
    expect(hasNewAppendedUserMessage("a-2", 4, [u1, a1, u2, a2, u3])?.id).toBe(
      "u-3",
    );
  });

  test("isAwayFromBottom & shouldAutoLoadOlder respect thresholds", () => {
    expect(isAwayFromBottom(500, 400, 1200)).toBe(true);
    expect(isAwayFromBottom(760, 400, 1200)).toBe(false);
    expect(isAwayFromBottom(0, 800, 400)).toBe(false);

    expect(shouldAutoLoadOlder(40, 1200, 400, true, false)).toBe(true);
    expect(shouldAutoLoadOlder(250, 1200, 400, true, false)).toBe(false);
    expect(shouldAutoLoadOlder(40, 1200, 400, true, true)).toBe(false);
    expect(shouldAutoLoadOlder(40, 300, 400, true, false)).toBe(false);
  });
});

describe("chat-message-helpers", () => {
  test("sameFailureAsNext marks repeated environment failures", () => {
    const f1 = msg({
      id: "r1",
      seq: 2,
      author: "agent",
      agentId: "neon",
      status: "failed",
      data: { code: "restart" },
    });
    const f2 = msg({
      id: "r2",
      seq: 4,
      author: "agent",
      agentId: "neon",
      status: "failed",
      data: { code: "restart" },
    });
    expect(sameFailureAsNext([f1, f2]).has("r1")).toBe(true);
    expect(sameFailureAsNext([f1, f2]).has("r2")).toBe(false);
  });

  test("failedReplyDetails separates user-friendly summary and raw diagnostic text", () => {
    const failed = msg({
      id: "r3",
      seq: 3,
      author: "agent",
      agentId: "neon",
      status: "failed",
      text: "HTTP 429 Too Many Requests: rate limit exceeded",
      data: { code: "run_failed" },
    });
    const details = failedReplyDetails(failed, false);
    expect(details.summary).toBe("The run failed.");
    expect(details.rawDetail).toBe(
      "HTTP 429 Too Many Requests: rate limit exceeded",
    );
  });

  test("findRetryPromptSource locates originating user message", () => {
    const u1 = msg({ id: "u1", seq: 1, author: "user", text: "first prompt" });
    const a1 = msg({
      id: "a1",
      seq: 2,
      author: "agent",
      agentId: "neon",
      replyToId: "u1",
      status: "failed",
    });
    expect(findRetryPromptSource([u1, a1], a1)?.text).toBe("first prompt");
  });
});

describe("channel-message & member-context & place-choices & bg helpers", () => {
  test("channelMessageParts parses quoted header and strips trailing senderId", () => {
    const mark = {
      channelId: "ch-wx",
      platform: "weixin" as const,
      senderId: "wx-99",
      senderName: "wx-99",
    };
    const res = channelMessageParts(
      "> WeChat · WorkGroup · from wx-99\n\nPlease review PR #42",
      mark,
    );
    expect(res.source).toBe("WeChat · WorkGroup");
    expect(res.body).toBe("Please review PR #42");
  });

  test("member-context helpers disambiguate duplicate names and parse sections", () => {
    const keyed = keyedContextItems([{ name: "sys" }, { name: "sys" }]);
    expect(keyed.map((k) => k.key)).toEqual(["sys", "sys#2"]);
    expect(resolveRuntimeLabel("claude", {})).toContain("Claude");
    expect(
      parsePromptBlocks([{ name: "identity", stable: true, text: "Hello" }])[0]
        ?.key,
    ).toBe("prompt:identity");
    expect(
      parseContextTools([
        { name: "read_file", description: "Line 1\nLine 2" },
      ])[0]?.brief,
    ).toBe("Line 1");
  });

  test("placeChoices lists Recent and Repositories without an existing Projects section", () => {
    const machine = {
      id: "m1",
      name: "Mac Studio",
      kind: "primary",
      status: "online",
      os: "darwin",
    } as MachineView;
    const projects: ProjectView[] = [
      {
        id: "p-unlisted",
        machineId: "m1",
        path: "/work/unlisted",
        display: "~/work/unlisted",
        name: "unlisted",
        kind: "project",
        ownerAgentId: null,
        archived: false,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "p-recent",
        machineId: "m1",
        path: "/work/recent",
        display: "~/work/recent",
        name: "recent",
        kind: "project",
        ownerAgentId: null,
        archived: false,
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    const host = createHost();
    host.state.update((state) => ({
      ...state,
      targets: {
        ...state.targets,
        projects: {
          sections: { list: projects },
          revisions: {},
          version: 0,
        },
      },
    }));
    const flow = signal(openFlow({ machines: [machine], entry: "search" }));
    const listRows = () =>
      placeChoices({
        page: () => currentPage(flow()),
        mode: () => queryMode(currentPage(flow()).query, "posix"),
        flavor: () => "posix",
        capabilities: () => undefined,
        flow,
        machine: () => machine,
        host,
        matches: () =>
          currentPage(flow()).query
            ? []
            : [
                {
                  path: "/work/repo",
                  display: "~/work/repo",
                  name: "repo",
                  git: true,
                  projectId: null,
                },
              ],
        listing: () => undefined,
        nearest: () => undefined,
        repositories: () => undefined,
        choose: () => {},
        perform: async () => {},
        place: async () => {
          throw new Error("unexpected place call");
        },
        takeLocation: () => {},
        recent: () => [
          {
            machineId: "m1",
            path: "/work/recent",
            display: "~/work/recent",
            projectId: "p-recent",
            parent: { path: "/work", display: "~/work" },
            usedAt: 1,
          },
        ],
        type: () => {},
        naming: () => false,
        browsing: () => false,
        walk: () => {},
        cloneTo: () => {},
        loading: () => false,
      }).filter((entry) => !entry.docked);

    const startRows = listRows();
    expect(startRows.map((entry) => entry.id)).toEqual([
      "/work/recent",
      "/work/repo",
    ]);
    const sections = startRows.map((entry) => entry.section).filter(Boolean);
    expect(sections.some((s) => s === "Recent" || s === "最近使用")).toBe(true);
    expect(sections.some((s) => s === "Repositories" || s === "本机仓库")).toBe(
      true,
    );
    expect(sections.some((s) => s === "Projects" || s === "已有项目")).toBe(
      false,
    );

    flow.update((state) => setQuery(state, "unlisted"));
    expect(listRows()).toEqual([]);
  });

  test("formatBackgroundElapsed formats seconds and minutes", () => {
    expect(formatBackgroundElapsed(12_000)).toBe("12 s");
    expect(formatBackgroundElapsed(5 * 60_000)).toBe("5 min");
  });
});
