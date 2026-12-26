/** What runs, waits and works in the background, read off a conversation's state. */
import type {
  AgentMessage,
  AgentView,
  MemberView,
} from "@eta/client-contracts";
import type { SessionLive } from "../../src/ext/conversation/model/items";
import { describe, expect, it } from "vitest";
import { emptyLive } from "../../src/ext/conversation/feed/live";
import { activityOf } from "../../src/ext/conversation/model/activity";
import { reply, row } from "./pane";

const agents = [
  { id: "a1", name: "Ada" },
  { id: "a2", name: "Ben" },
] as AgentView[];

const member = (
  agentId: string,
  patch: Partial<MemberView> = {},
): MemberView => ({
  agentId,
  sessionId: `s-${agentId}`,
  lastSeq: 0,
  status: "idle",
  ...patch,
});

const live = (content: unknown[]): SessionLive => ({
  ...emptyLive(),
  rows: [],
  streamed: {
    role: "assistant",
    content,
    timestamp: 5,
  } as unknown as AgentMessage,
});

const read = (
  patch: Partial<Parameters<typeof activityOf>[0]> = {},
): ReturnType<typeof activityOf> =>
  activityOf(
    {
      rows: [],
      members: [],
      agents,
      sessions: new Map(),
      watches: [],
      ...patch,
    },
    "en",
  );

const working = reply(2, "a1", { status: "working", createdAt: 500 });

describe("activityOf", () => {
  it("is empty for a conversation at rest, queued replies included", () => {
    expect(
      read({
        rows: [row(1), reply(2, "a1"), reply(3, "a2", { status: "queued" })],
        members: [member("a1"), member("a2", { status: "queued" })],
      }),
    ).toEqual({ running: [], waits: [], background: [] });
  });

  it("names the tool a running reply is in", () => {
    const found = read({
      rows: [working],
      members: [member("a1", { status: "working" })],
      sessions: new Map([
        [
          "s-a1",
          live([
            {
              type: "toolCall",
              id: "c1",
              name: "bash",
              arguments: { command: "bun test" },
            },
          ]),
        ],
      ]),
    });
    expect(found.running).toEqual([
      {
        rowId: "m2",
        agentId: "a1",
        name: "Ada",
        since: 500,
        state: "replying",
        doing: "$ bun test",
      },
    ]);
  });

  it("says thinking or writing from the stream, and nothing without a session", () => {
    const doing = (content: unknown[]) =>
      read({
        rows: [working],
        members: [member("a1", { status: "working" })],
        sessions: new Map([["s-a1", live(content)]]),
      }).running[0]!.doing;
    expect(doing([{ type: "thinking", thinking: "hm" }])).toBe("thinking");
    expect(doing([{ type: "text", text: "so" }])).toBe("writing");
    expect(read({ rows: [working] }).running[0]!.doing).toBeUndefined();
  });

  it("takes waiting and stopping from the row", () => {
    const state = (status: "waiting_for_input" | "stopping") =>
      read({ rows: [reply(2, "a1", { status })] }).running[0]!.state;
    expect(state("waiting_for_input")).toBe("waiting");
    expect(state("stopping")).toBe("stopping");
  });

  it("lists watches by their age and every member's background tasks", () => {
    const task = { id: "t1", name: "build", startedAt: 7, status: "running" };
    const found = read({
      watches: [
        {
          id: "w1",
          agentId: "a2",
          mode: "timer",
          summary: "deploy",
          phaseLabel: null,
          createdAt: 9,
          deadlineAt: 99,
          lastCheckedAt: null,
          nextCheckAt: 10,
          turnMessageId: null,
        },
      ],
      members: [
        member("a1", {
          pending: { background: 1, tasks: [task as never] },
        }),
      ],
    });
    expect(found.waits).toEqual([
      { id: "w1", agentId: "a2", name: "Ben", summary: "deploy", since: 9 },
    ]);
    expect(found.background).toEqual([
      { agentId: "a1", name: "Ada", sessionId: "s-a1", task },
    ]);
  });
});
