/**
 * A finished task comes back to its group (#1079). The result the executor posts in the linked
 * group @-mentions the agent that made the task (with "react to results" on) and whoever
 * `finish_task`'s `notify` names; each wakes in the group's conversation, with the group's history,
 * and not in a session of its own on the task. A task wakes its group at most three times until the
 * user writes again, in the group or on the task; past that the result is posted, wakes nobody,
 * and a notice says so.
 *
 * Every test is a real host with scripted models: Bea executes and finishes, Ada made the task,
 * Cy is another member, Dee is an agent outside the group.
 */
import type {
  BoardTaskDetail,
  MessageView,
  TaskBoardSettings,
} from "@eta/client-contracts";
import type { Request } from "./support/models";
import { describe, expect, it } from "vitest";
import { until } from "./support/client";
import { tempDir } from "./support/host";
import { call, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const onTask = (request: Request): boolean =>
  request.system.includes("In this task you are");

const quiet = () => new Promise((resolve) => setTimeout(resolve, 400));

async function room(
  options: {
    dataDir?: string;
    react?: boolean;
    by?: "maker" | "self" | "user";
    status?: "in_review" | "blocked";
    notify?: string[];
    /** Done in the group before the task is made. */
    before?: (
      w: Awaited<ReturnType<typeof world>>,
      ids: { cy: string },
      groupId: string,
    ) => Promise<void>;
  } = {},
) {
  const finish: { notify?: string[] } = { notify: options.notify };
  const { models, requests } = scriptedModels((request) => {
    if (!onTask(request)) return say(`${request.agent ?? "someone"}: noted`);
    if (request.agent !== "Bea") return say("looks fine");
    if (request.lastRole === "toolResult") {
      // A refused notify is tried again without it, as an agent would.
      if (/not a member/.test(request.last))
        return call("finish_task", { summary: "Painted it teal." });
      return say("ok");
    }
    return call("finish_task", {
      summary: "Painted it teal.",
      status: options.status ?? "in_review",
      ...(finish.notify === undefined ? {} : { notify: finish.notify }),
    });
  });
  const w = await world({
    models,
    captain: false,
    ...(options.dataDir === undefined ? {} : { dataDir: options.dataDir }),
  });
  const ada = await w.agent("Ada");
  const bea = await w.agent("Bea");
  const cy = await w.agent("Cy");
  const dee = await w.agent("Dee");
  const project = await w.project();
  const group = await w.group(project.id, [ada.id, bea.id, cy.id], "ui");
  await w.watch(group.id);
  if (options.react !== undefined)
    await w.client.call("tasks", "setSettings", {
      reactToResults: options.react,
    });
  await options.before?.(w, { cy: cy.id }, group.id);
  const add = (by: "maker" | "self" | "user"): BoardTaskDetail => {
    const base = {
      title: "Paint it",
      description: "Paint it teal.",
      status: "todo",
      conversationId: group.id,
      workspace: "local" as const,
    };
    // The user's task is made the user's way, and names its executor; an agent's names its maker.
    return by === "user"
      ? w.host.product.board.make(
          {
            tasks: [
              {
                title: base.title,
                description: base.description,
                assignee: "Bea",
              },
            ],
            conversationId: group.id,
            workspace: "local",
          },
          { kind: "user", agentId: null },
        )[0]!
      : w.host.product.board.create(
          { ...base, ...(by === "self" ? {} : { assignee: "Bea" }) },
          { kind: "agent", agentId: by === "self" ? bea.id : ada.id },
        );
  };
  return {
    w,
    ids: { ada: ada.id, bea: bea.id, cy: cy.id, dee: dee.id },
    group,
    finish,
    task: add(options.by ?? "maker"),
    requests,
    add,
  };
}

type Room = Awaited<ReturnType<typeof room>>;

/** Every run of the task has ended, and so has every reply in the group. */
const settled = async (r: Room, task: BoardTaskDetail = r.task) => {
  await until(() => {
    const detail = r.w.host.product.board.detail(task.id);
    return (
      detail !== undefined &&
      detail.status !== "todo" &&
      detail.status !== "in_progress" &&
      detail.runs.every(
        (run) => run.status !== "queued" && run.status !== "running",
      )
    );
  });
  await quiet();
  await until(() =>
    r.w
      .rows(r.group.id)
      .every((row) => !["queued", "working"].includes(row.status)),
  );
};

/** The requests an agent made in the group's conversation, and on the task. */
const inGroup = (r: Room, agent: string) =>
  r.requests.filter((request) => request.agent === agent && !onTask(request));
const onTheTask = (r: Room, agent: string) =>
  r.requests.filter((request) => request.agent === agent && onTask(request));

const results = (r: Room): MessageView[] =>
  r.w.rows(r.group.id).filter((row) => row.data.event === "task_result");

const repliesTo = (r: Room, row: MessageView): MessageView[] =>
  r.w.rows(r.group.id).filter((reply) => reply.replyToId === row.id);

const notices = (r: Room): MessageView[] =>
  r.w.rows(r.group.id).filter((row) => row.data.event === "task_wake_budget");

describe("a finished task and the agent that made it", () => {
  it("wakes the maker in the group, with the group's history, and not on the task", async () => {
    const r = await room({
      // Said in the group to Cy before the task was made: Ada has not been told it yet.
      before: async (w, ids, groupId) => {
        const sent = await w.send(groupId, "We agreed on teal, not blue.", {
          mentions: [ids.cy],
        });
        await w.settled(groupId, sent.replies[0]!.id);
      },
    });
    await until(() => inGroup(r, "Ada").length > 0);
    await settled(r);

    const [result] = results(r);
    expect(results(r)).toHaveLength(1);
    expect(result).toMatchObject({
      author: "agent",
      agentId: r.ids.bea,
      mentions: [r.ids.ada],
      data: { taskId: r.task.id, woke: [r.ids.ada], taskWake: r.task.id },
    });
    expect(result!.text).toContain("Painted it teal.");
    expect(result!.text).toMatch(/@Ada$/);

    // Ada answered the result in the group, in her group session, told what she had missed there.
    expect(inGroup(r, "Ada")).toHaveLength(1);
    const told = inGroup(r, "Ada")[0]!.last;
    expect(told).toContain("[conversation: ui]");
    expect(told).toContain("We agreed on teal, not blue.");
    expect(told).toContain("Painted it teal.");
    expect(told).toContain("get_task");
    expect(told).toContain("Do not rubber-stamp");
    expect(told).toContain("gh pr diff");
    expect(told).toContain("read_artifact");
    expect(told).toContain("acceptance criteria");
    expect(told).toContain("comment_task");
    expect(repliesTo(r, result!).map((reply) => reply.agentId)).toEqual([
      r.ids.ada,
    ]);
    // No session of her own on the task, and no system comment there.
    expect(onTheTask(r, "Ada")).toHaveLength(0);
    expect(
      r.w.host.product.board
        .activity(r.task.id)
        .filter(
          (entry) => entry.kind === "comment" && entry.actor.kind === "system",
        ),
    ).toEqual([]);
    expect(r.w.host.product.board.detail(r.task.id)?.status).toBe("in_review");
    // Ada's reply wakes nobody: not Bea, not Cy, not Ada again.
    expect(
      onTheTask(r, "Bea").filter((q) => q.lastRole !== "toolResult"),
    ).toHaveLength(1);
    expect(inGroup(r, "Cy")).toHaveLength(1);
  });

  it("wakes the maker for a blocked result too", async () => {
    const r = await room({ react: true, status: "blocked" });
    await settled(r);
    expect(inGroup(r, "Ada")).toHaveLength(1);
    expect(r.w.host.product.board.detail(r.task.id)?.status).toBe("blocked");
  });

  it("posts the result mentioning nobody when the setting is turned off, and persists across restart", async () => {
    const dataDir = await tempDir();
    const r = await room({ dataDir, react: false });
    await settled(r);
    expect(results(r)).toHaveLength(1);
    expect(results(r)[0]).toMatchObject({ mentions: [], data: { woke: [] } });
    expect(results(r)[0]!.data.taskWake).toBeUndefined();
    expect(inGroup(r, "Ada")).toHaveLength(0);
    await r.w.host.close();
    const restarted = await world({ dataDir });
    expect(
      await restarted.client.call("tasks", "setSettings", {}),
    ).toMatchObject({
      settings: { reactToResults: false, captainAcceptance: false },
    });
  });

  it("wakes the maker's group session on a self-made task and leaves the user's task alone", async () => {
    const self = await room({ react: true, by: "self" });
    await settled(self);
    expect(results(self)[0]).toMatchObject({
      author: "agent",
      agentId: self.ids.bea,
      mentions: [self.ids.bea],
      data: {
        taskId: self.task.id,
        woke: [self.ids.bea],
        taskWake: self.task.id,
      },
    });
    expect(inGroup(self, "Bea")).toHaveLength(1);
    expect(inGroup(self, "Bea")[0]!.last).toContain(
      "Bea (from task session) says:",
    );
    expect(inGroup(self, "Bea")[0]!.last).toContain("isolated task session");
    expect(
      onTheTask(self, "Bea").filter((q) => q.lastRole !== "toolResult"),
    ).toHaveLength(1);
    expect(inGroup(self, "Ada")).toHaveLength(0);

    const user = await room({ react: true, by: "user" });
    await settled(user);
    expect(results(user)[0]?.mentions).toEqual([]);
    expect(inGroup(user, "Ada")).toHaveLength(0);
    expect(inGroup(user, "Bea")).toHaveLength(0);
    expect(onTheTask(user, "Ada")).toHaveLength(0);
  });

  it("takes the setting at the next finish_task, without a restart", async () => {
    const live = await room();
    await settled(live);
    expect(inGroup(live, "Ada")).toHaveLength(1);
    const turnedOff = (await live.w.client.call("tasks", "setSettings", {
      reactToResults: false,
    })) as { settings: TaskBoardSettings };
    expect(turnedOff.settings.reactToResults).toBe(false);
    // The next task to finish does not wake its maker; nothing was restarted.
    const quietTask = live.add("maker");
    await settled(live, quietTask);
    expect(inGroup(live, "Ada")).toHaveLength(1);
    const turnedOn = (await live.w.client.call("tasks", "setSettings", {
      reactToResults: true,
    })) as { settings: TaskBoardSettings };
    expect(turnedOn.settings.reactToResults).toBe(true);
    const again = live.add("maker");
    await settled(live, again);
    expect(inGroup(live, "Ada")).toHaveLength(2);
    await expect(
      live.w.client.call("tasks", "setSettings", { reactToResults: "yes" }),
    ).rejects.toThrow(/reactToResults/);
  });
});

describe("finish_task's notify", () => {
  it("@-mentions and wakes the members it names, in the one result message", async () => {
    const r = await room({ react: true, notify: ["Cy", "@ada"] });
    await settled(r);
    expect(results(r)).toHaveLength(1);
    const [result] = results(r);
    expect(result!.mentions).toEqual([r.ids.ada, r.ids.cy]);
    expect(result!.data.woke).toEqual([r.ids.ada, r.ids.cy]);
    expect(result!.text).toMatch(/@Ada @Cy$/);
    expect(inGroup(r, "Ada")).toHaveLength(1);
    expect(inGroup(r, "Cy")).toHaveLength(1);
    expect(inGroup(r, "Cy")[0]!.last).toContain("Painted it teal.");
    // The executor hears whom it woke.
    const answer = onTheTask(r, "Bea").find((q) => q.lastRole === "toolResult");
    expect(answer?.last).toContain("It woke Ada, Cy in the group");
  });

  it("works with the maker's wake off", async () => {
    const r = await room({ react: false, notify: ["Cy"] });
    await settled(r);
    expect(results(r)[0]!.mentions).toEqual([r.ids.cy]);
    expect(inGroup(r, "Cy")).toHaveLength(1);
    expect(inGroup(r, "Ada")).toHaveLength(0);
  });

  it("refuses an agent that is not a member of the group, before anything is posted", async () => {
    const r = await room({ notify: ["Dee"] });
    await settled(r);
    const refusal = onTheTask(r, "Bea").find((q) =>
      /not a member/.test(q.last),
    );
    expect(refusal?.last).toContain(
      'Dee is not a member of the group "ui"; you can notify: Ada, Bea, Cy',
    );
    // The retry without notify is the one result; Dee is not woken anywhere.
    expect(results(r)).toHaveLength(1);
    expect(results(r)[0]!.mentions).toEqual([r.ids.ada]);
    expect(r.requests.filter((q) => q.agent === "Dee")).toHaveLength(0);
    // Only the second call's summary is on the task.
    expect(
      r.w.host.product.board
        .activity(r.task.id)
        .filter((entry) => entry.body === "Painted it teal."),
    ).toHaveLength(1);
  });
});

describe("the task's wake budget in its group", () => {
  const finishAgain = async (r: Room) => {
    const before = results(r).length;
    await r.w.client.call("tasks", "rerun", { taskId: r.task.id });
    await until(() => results(r).length === before + 1);
    await settled(r);
    return results(r).at(-1)!;
  };

  it("wakes three times, then posts with a notice and wakes nobody; a user message starts it again", async () => {
    const r = await room({ react: true });
    await settled(r);
    await finishAgain(r);
    await finishAgain(r);
    expect(inGroup(r, "Ada")).toHaveLength(3);
    expect(notices(r)).toHaveLength(0);

    const fourth = await finishAgain(r);
    expect(fourth.mentions).toEqual([r.ids.ada]);
    expect(fourth.data.woke).toEqual([]);
    expect(fourth.data.taskWake).toBeUndefined();
    expect(repliesTo(r, fourth)).toEqual([]);
    expect(inGroup(r, "Ada")).toHaveLength(3);
    expect(notices(r)).toHaveLength(1);
    expect(notices(r)[0]).toMatchObject({
      kind: "system",
      data: { taskId: r.task.id, budget: 3 },
    });
    expect(notices(r)[0]!.text).toContain("woke nobody (Ada)");
    const told = onTheTask(r, "Bea")
      .filter((q) => q.lastRole === "toolResult")
      .at(-1)!.last;
    expect(told).toContain("woke nobody");

    // The user writes in the group (to Cy): the budget starts again.
    await r.w.send(r.group.id, "Carry on.", { mentions: [r.ids.cy] });
    await until(() => inGroup(r, "Cy").length > 0);
    await settled(r);
    const fifth = await finishAgain(r);
    expect(fifth.data.woke).toEqual([r.ids.ada]);
    expect(inGroup(r, "Ada")).toHaveLength(4);
    expect(notices(r)).toHaveLength(1);
  });

  it("starts again when the user comments on the task", async () => {
    const r = await room({ react: true, notify: ["Cy"] });
    await settled(r);
    await finishAgain(r);
    await finishAgain(r);
    expect((await finishAgain(r)).data.woke).toEqual([]);
    expect(inGroup(r, "Cy")).toHaveLength(3);
    expect(notices(r)).toHaveLength(1);

    r.w.host.product.board.comment(
      r.task.id,
      "One more pass, please.",
      { kind: "user", agentId: null },
      { wake: false },
    );
    const after = await finishAgain(r);
    expect(after.data.woke).toEqual([r.ids.ada, r.ids.cy]);
    expect(inGroup(r, "Cy")).toHaveLength(4);
  });

  it("counts per task: another task of the group has its own", async () => {
    const r = await room({ react: true });
    await settled(r);
    await finishAgain(r);
    await finishAgain(r);
    expect((await finishAgain(r)).data.woke).toEqual([]);
    const other = r.add("maker");
    await settled(r, other);
    const last = results(r).at(-1)!;
    expect(last.data.taskId).toBe(other.id);
    expect(last.data.woke).toEqual([r.ids.ada]);
  });
});
