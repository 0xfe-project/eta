import type { World } from "./world";
import { expect } from "vitest";
import { until } from "./client";
import { call, say, scriptedModels } from "./models";
export function reportModel() {
  return scriptedModels((r) => {
    if (r.lastRole === "toolResult") return say("ok");
    if (r.tools.includes("finish_task"))
      return call("finish_task", { summary: "report-ready" });
    if (!r.index)
      return call("create_task", {
        title: "Async report",
        description: "fixture",
        workspace: "local",
        status: "backlog",
      });
    return say("received");
  });
}
export function decisionModel() {
  return scriptedModels((r) => {
    if (r.index < 2)
      return call(
        "draft_task",
        {
          title: `Report ${r.index}`,
          goal: "fixture",
          acceptance: "ready",
          workspace: "local",
          status: "backlog",
        },
        `draft${r.index}`,
      );
    if (r.index === 2)
      return call(
        "ask_user",
        { question: "Colour?", options: [{ title: "red" }, { title: "blue" }] },
        "colour",
      );
    return say("received");
  });
}
export async function checkTranscripts(
  w: World,
  group: string,
  send: (id: string, text: string) => Promise<unknown> | void,
  sent: { text: string }[],
  requests: ReturnType<typeof decisionModel>["requests"],
) {
  const { board, channels } = w.host.product;
  const tick = async (fn: () => boolean) =>
    until(
      async () => {
        await channels.tick();
        return fn();
      },
      5000,
      () => JSON.stringify([sent, requests.map((r) => r.last.slice(-90))]),
    );
  await send("start", "make drafts");
  const code = (name: string) =>
    sent.flatMap((r) =>
      [...r.text.matchAll(new RegExp(`/${name} ([0-9a-f]{4,16})`, "g"))].map(
        (m) => m[1]!,
      ),
    );
  await tick(() => code("answer").length > 0);
  const drafts = board.pendingDrafts();
  expect(drafts).toHaveLength(2);
  const typed = [
    `/accept ${code("accept")[0]}`,
    `/discard ${code("discard")[1]}`,
    `/answer ${code("answer")[0]} blue`,
  ];
  for (const text of typed) expect(text).not.toContain("undefined");
  const tasks = () => w.host.db.query("SELECT title FROM task").all();
  for (const [i, text] of typed.entries()) await send(`voice${i}`, text);
  await tick(
    () =>
      requests.length > 3 ||
      board.pendingDrafts().length < 2 ||
      w.rows(group).filter((r) => r.data.channel).length +
        w.held(group).length >=
        4,
  );
  expect(board.pendingDrafts()).toEqual(drafts);
  expect(tasks()).toEqual([]);
  expect(requests).toHaveLength(3);
  for (const [i, text] of typed.entries()) await send(`typed${i}`, text);
  await tick(() => requests.length > 3);
  expect(board.pendingDrafts()).toHaveLength(0);
  expect(tasks()).toEqual([{ title: "Report 0" }]);
  expect(requests[3]?.last).toContain("blue");
  expect(
    w.host.db
      .query(
        "SELECT count(*) AS n FROM credential WHERE integration='channel-origin'",
      )
      .get(),
  ).toEqual({ n: 1 });
}
