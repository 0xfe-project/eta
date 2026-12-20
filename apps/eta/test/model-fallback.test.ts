import { fakeAgent } from "@eta/runtime-acp/testing";
import { afterEach, expect, it, vi } from "vitest";
import { until } from "./support/client";
import { call, say, scriptedModels } from "./support/models";
import { remoteWorld } from "./support/remote";
import { world } from "./support/world";

const quota =
  "Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 1h59m41s.";

afterEach(() => {
  vi.unstubAllEnvs();
});

it.each([
  { prompt: "[agy-quota]", remote: false },
  { prompt: "[agy-quota-all]", remote: false },
  { prompt: "[agy-quota]", remote: true },
])(
  "uses only explicit choices in the same ACP session: $prompt, remote: $remote",
  async ({ prompt, remote }) => {
    const { models } = scriptedModels(() => say("unexpected native call"));
    const daemon = remote ? await remoteWorld({ models }) : undefined;
    const w = daemon ?? (await world({ models }));
    const pin = daemon ? { machineId: daemon.daemon.machineId } : {};
    const fake = fakeAgent("agy");
    await w.client.call("acp", "save", { agent: fake.config, ...pin });
    const agent = await w.agent("Ace", {
      runtime: "acp.agy",
      model: "acp.agy:model-a",
      ...pin,
    });
    vi.stubEnv(
      "ETA_AGENT_BACKUP_MODELS",
      JSON.stringify({
        [agent.id]: [
          "acp.other:model-b",
          "acp.agy:unknown",
          "acp.agy:model-a",
          "acp.agy:model-b",
          "acp.agy:model-b",
        ],
      }),
    );
    const chat = await w.group(
      daemon?.remoteProject.id ?? agent.homeProjectId,
      [agent.id],
    );
    await w.watch(chat.id);
    const sent = await w.send(chat.id, prompt);
    const done = await w.settled(chat.id, sent.replies[0]!.id);
    const log = fake.log();
    const prompts = log.filter((entry) => entry.method === "session/prompt");
    expect(prompts).toHaveLength(2);
    expect(prompts[1]!.sessionId).toBe(prompts[0]!.sessionId);
    expect(
      log
        .filter((entry) => entry.method === "session/set_config_option")
        .map((entry) => entry.value),
    ).toEqual(["model-b"]);
    if (prompt === "[agy-quota-all]") {
      expect(done.status).toBe("failed");
      expect(done.text).toContain(quota);
    } else {
      expect(done.status).toBe("done");
      expect(done.text).not.toContain(quota);
      const next = await w.send(chat.id, "[agy-quota-all]");
      const failed = await w.settled(chat.id, next.replies[0]!.id);
      expect(failed.status).toBe("failed");
      expect(failed.text).toContain(quota);
      expect(
        fake
          .log()
          .filter((entry) => entry.method === "session/set_config_option")
          .map((entry) => entry.value),
      ).toEqual(["model-b", "model-a"]);
    }
  },
);

it.each(["partial", "tool"])(
  "does not replay a native turn after %s output",
  async (output) => {
    const { models, requests } = scriptedModels(({ index }) => {
      if (output === "tool" && index === 0)
        return call("read", { path: "notes.md" });
      return {
        ...say(output === "partial" ? "Already answered" : ""),
        stopReason: "error",
        errorMessage: quota,
      };
    });
    const w = await world({ models });
    const agent = await w.agent("Ada");
    vi.stubEnv(
      "ETA_AGENT_BACKUP_MODELS",
      JSON.stringify({ [agent.id]: ["fake:backup"] }),
    );
    const chat = await w.group(agent.homeProjectId, [agent.id]);
    await w.watch(chat.id);
    const sent = await w.send(chat.id, "Read notes");
    const done = await w.settled(chat.id, sent.replies[0]!.id);
    expect(done.status).toBe("failed");
    expect(done.text).toContain(quota);
    expect(requests).toHaveLength(output === "tool" ? 2 : 1);
  },
);

it.each([false, true])(
  "finishes the native task on its configured backup without replacing its executor (remote: %s)",
  async (remote) => {
    const attempts: string[] = [];
    const { models } = scriptedModels((request) => {
      if (!request.system.includes("In this task you are")) return say("ok");
      if (request.lastRole === "toolResult") return say("finished");
      attempts.push(request.agent!);
      return attempts.length === 1
        ? { ...say(""), stopReason: "error", errorMessage: quota }
        : call("finish_task", { summary: "Recovered" });
    });
    const get = models.getModel;
    models.getModel = (provider, id) =>
      ({ ...get(provider, id)!, id }) as never;
    const stream = vi.spyOn(models, "streamSimple");
    const daemon = remote ? await remoteWorld({ models }) : undefined;
    const w = daemon ?? (await world({ models }));
    const agent = await w.agent("Ada");
    vi.stubEnv(
      "ETA_AGENT_BACKUP_MODELS",
      JSON.stringify({ [agent.id]: ["fake:backup"] }),
    );
    const project = daemon?.remoteProject ?? (await w.project({}));
    const chat = await w.group(project.id, [agent.id]);
    const task = w.host.product.board.create(
      {
        title: "Recover",
        description: "Do it",
        status: "todo",
        conversationId: chat.id,
        workspace: "local",
      },
      { kind: "agent", agentId: agent.id },
    );
    await until(
      () => w.host.product.board.detail(task.id)?.status === "in_review",
    );
    expect(attempts).toEqual(["Ada", "Ada"]);
    expect(stream.mock.calls.map(([model]) => model.id)).toContain("backup");
  },
);
