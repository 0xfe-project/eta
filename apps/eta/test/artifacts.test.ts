/**
 * Artifacts: publishing from a session through its execution environment, versions and the
 * publisher rule, the wire actions, and the pages served over HTTP with their capabilities.
 */
import type {
  ArtifactRef,
  ArtifactView,
  BoardTaskDetail,
  TaskCardData,
} from "@eta/client-contracts";
import type { World } from "./support/world";
import { Buffer } from "node:buffer";
import { createHmac } from "node:crypto";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { publishedRefs, savedSteps } from "@eta/client-contracts";
import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { PRINT_LISTENER } from "../src/artifacts/print";
import { ReceivedDirectories } from "../src/machines/uploads";
import { until } from "./support/client";
import { call, gate, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

type Call = ReturnType<typeof call>;

/**
 * Ada and Bob in one conversation, each making the tool calls `plans` gives them (one call per
 * model request) and then saying they are done. `play` sends a message and returns what each
 * call of the agent that answered came back with.
 */
async function room(options: Parameters<typeof world>[0] = {}) {
  const plans: Record<string, Call[]> = {};
  const seen: Record<string, string[]> = {};
  const { models } = scriptedModels((request) => {
    const who = request.agent ?? "";
    const results = (seen[who] ??= []);
    if (request.lastRole === "toolResult") results.push(request.last);
    return plans[who]?.[results.length] ?? say("done");
  });
  const w = await world({ models, tasks: { runs: false }, ...options });
  const ada = await w.agent("Ada");
  const bob = await w.agent("Bob");
  const project = await w.project();
  const group = await w.group(project.id, [ada.id, bob.id]);
  await w.watch(group.id);
  w.client.subscribe("artifacts");
  w.client.subscribe("tasks");
  const play = async (who: "Ada" | "Bob", plan: Call[]): Promise<string[]> => {
    plans[who] = plan;
    seen[who] = [];
    const agent = who === "Ada" ? ada : bob;
    const sent = await w.send(group.id, `go ${who}`, { mentions: [agent.id] });
    await Promise.all(sent.replies.map((r) => w.settled(group.id, r.id)));
    return seen[who]!;
  };
  const write = async (files: Record<string, string>) => {
    for (const [name, body] of Object.entries(files)) {
      const path = join(project.path, name);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, body);
    }
  };
  return { w, ada, bob, project, group, play, write };
}

const list = (w: World) =>
  w.client.section<ArtifactView[]>("artifacts", "list") ?? [];

const publish = (args: Record<string, unknown>) =>
  call("publish_artifact", args);

describe("publish_artifact", () => {
  it("publishes a directory through the session's environment, as versions", async () => {
    const r = await room();
    await r.write({
      "dist/index.html": "<h1>hi</h1>",
      "dist/css/site.css": "h1{color:red}",
      "dist/node_modules/x/index.js": "no",
      "dist/.git/config": "no",
    });
    const [first] = await r.play("Ada", [
      publish({ path: "dist", title: "Report" }),
    ]);
    expect(first).toMatch(
      /^Published "Report" as artifact \S+, version 1 \(2 files\)/,
    );
    await until(() => list(r.w).length === 1);
    const artifact = list(r.w)[0]!;
    expect(artifact).toMatchObject({
      title: "Report",
      publisherAgentId: r.ada.id,
      taskId: null,
      conversationId: r.group.id,
    });
    expect(artifact.versions[0]).toMatchObject({
      number: 1,
      files: 2,
      shareUrl: null,
      archiveUrl: `/artifacts/${artifact.id}/1/archive.zip`,
    });

    // The bytes: the ZIP, and the site extracted, without what is skipped.
    const base = join(r.w.host.dataDir, "artifacts", artifact.id, "1");
    expect(await readFile(join(base, "files", "css", "site.css"), "utf8")).toBe(
      "h1{color:red}",
    );
    const zip = unzipSync(
      new Uint8Array(await readFile(join(base, "archive.zip"))),
    );
    expect(Object.keys(zip).sort()).toEqual(["css/site.css", "index.html"]);

    // Again with the artifact's id: version 2, the same artifact.
    const [second] = await r.play("Ada", [
      publish({ path: "dist", title: "Report", artifactId: artifact.id }),
    ]);
    expect(second).toContain("version 2");
    await until(() => list(r.w)[0]?.versions.length === 2);
    expect(list(r.w)).toHaveLength(1);
    expect(list(r.w)[0]!.versions.map((v) => v.number)).toEqual([2, 1]);
  });

  it("says the artifact's id, and publishing with that id is version 2 of the same artifact", async () => {
    const r = await room();
    await r.write({ "site/index.html": "v1" });
    const [first] = await r.play("Ada", [
      publish({ path: "site", title: "Design" }),
    ]);
    await until(() => list(r.w).length === 1);
    const { id } = list(r.w)[0]!;
    expect(first).toBe(
      `Published "Design" as artifact ${id}, version 1 (1 files). The user can preview, share ` +
        `and download it. To revise it, publish again with artifactId "${id}".`,
    );
    // What the model read is all it has: the id is taken from the text, not from the list.
    const said = /as artifact (\S+),/.exec(first!)![1]!;
    await r.write({ "site/index.html": "v2" });
    const [second] = await r.play("Ada", [
      publish({ path: "site", title: "Design", artifactId: said }),
    ]);
    expect(second).toContain(`as artifact ${id}, version 2`);
    await until(() => list(r.w)[0]?.versions.length === 2);
    expect(list(r.w)).toHaveLength(1);
  });

  it("takes the title of an artifact the agent published here in place of a lost id", async () => {
    const r = await room();
    await r.write({ "site/index.html": "x" });
    await r.play("Ada", [
      publish({ path: "site", title: "Plan" }),
      publish({ path: "site", title: "Twin" }),
      publish({ path: "site", title: "Twin" }),
    ]);
    await until(() => list(r.w).length === 2);
    const plan = list(r.w).find((a) => a.title === "Plan")!;
    const results = await r.play("Ada", [
      publish({ path: "site", title: "Plan", artifactId: "Plan" }),
      publish({ path: "site", title: "Twin", artifactId: "Twin" }),
      publish({ path: "site", title: "x", artifactId: "Nothing" }),
    ]);
    expect(results[0]).toContain(`as artifact ${plan.id}, version 2`);
    expect(results[1]).toMatch(/as artifact \S+, version 3/);
    expect(results[2]).toBe("no such artifact: Nothing");
    // Another agent's title is not its own.
    const [bobs] = await r.play("Bob", [
      publish({ path: "site", title: "Plan", artifactId: "Plan" }),
    ]);
    expect(bobs).toBe("no such artifact: Plan");
    expect(list(r.w)).toHaveLength(2);
    expect(list(r.w).find((a) => a.id === plan.id)!.versions).toHaveLength(2);
  });

  it("delivers one selected document to the group without a task and preserves its revisions, not its siblings", async () => {
    const r = await room();
    const file = "draft/review #1.md";
    await r.write({
      [file]: "# First",
      "draft/unrelated.txt": "private",
      "draft/.env": "private",
    });
    await r.play("Ada", [publish({ file: `./${file}`, title: "Comparison" })]);
    await until(() => list(r.w).length === 1);
    const artifact = list(r.w)[0]!;
    expect(artifact).toMatchObject({
      conversationId: r.group.id,
      taskId: null,
      publisherAgentId: r.ada.id,
      versions: [{ number: 1, kind: "document", shareUrl: null }],
    });
    expect(
      r.w
        .rows(r.group.id)
        .flatMap((message) => publishedRefs(savedSteps(message))),
    ).toMatchObject([{ artifactId: artifact.id, version: 1 }]);
    await r.write({ [file]: "# Second" });
    await r.play("Ada", [
      publish({ file: join(r.project.path, file), title: "Comparison" }),
    ]);
    await until(() => list(r.w)[0]?.versions.length === 2);
    expect(list(r.w)).toHaveLength(1);
    for (const [version, expected] of [
      [1, "# First"],
      [2, "# Second"],
    ] as const) {
      const archive = unzipSync(
        await readFile(
          join(
            r.w.host.dataDir,
            "artifacts",
            artifact.id,
            `${version}`,
            "archive.zip",
          ),
        ),
      );
      expect(Object.keys(archive)).toEqual(["review #1.md"]);
      const { url } = (await r.w.client.call("artifacts", "preview", {
        artifactId: artifact.id,
        version,
      })) as { url: string };
      const page = await fetch(`http://127.0.0.1:${r.w.host.port}${url}`);
      expect(page.headers.get("content-type")).toMatch(/text\/plain/);
      expect(await page.text()).toBe(expected);
    }
  });

  it("requires a staged bundle, with an explicit opening document, and refuses private or linked selections", async () => {
    const r = await room();
    await r.write({
      "bundle/pages/mockup.html": "<img src='../assets/shot.png'>",
      "bundle/assets/shot.png": "pixels",
      "bundle/tokens.css": "--surface: blue",
      "unsafe/.env.local": "private",
      "unsafe/server.key": "private",
    });
    await symlink(
      join(r.project.path, "bundle"),
      join(r.project.path, "link"),
      "junction",
    );
    const results = await r.play("Ada", [
      publish({ path: ".", title: "Workspace" }),
      publish({ file: "link/pages/mockup.html", title: "Link" }),
      publish({ file: "unsafe/server.key", title: "Key" }),
      publish({ path: "unsafe", title: "Unsafe" }),
      publish({ path: "bundle", entry: "missing.md", title: "Broken" }),
      publish({
        path: "bundle",
        entry: "pages\\mockup.html",
        title: "Prototype",
      }),
    ]);
    expect(results.slice(0, 5)).toEqual([
      expect.stringContaining("select a deliverable"),
      expect.stringContaining("symbolic links"),
      expect.stringContaining("private path"),
      expect.stringContaining(
        "remove private file from the delivery bundle: .env.local",
      ),
      expect.stringContaining("missing"),
    ]);
    await until(() => list(r.w).length === 1);
    const artifact = list(r.w)[0]!;
    const archive = unzipSync(
      await readFile(
        join(r.w.host.dataDir, "artifacts", artifact.id, "1/archive.zip"),
      ),
    );
    expect(Object.keys(archive).sort()).toEqual([
      "assets/shot.png",
      "pages/mockup.html",
      "tokens.css",
    ]);
    const { url } = (await r.w.client.call("artifacts", "preview", {
      artifactId: artifact.id,
      version: 1,
    })) as { url: string };
    expect(url).toMatch(/\/pages\/mockup\.html$/);
    expect(
      await (
        await fetch(
          new URL(
            "../assets/shot.png",
            `http://127.0.0.1:${r.w.host.port}${url}`,
          ),
        )
      ).text(),
    ).toBe("pixels");
  });

  it("does not let a group publish to an unrelated task by number", async () => {
    const r = await room();
    await r.write({ "report.md": "private" });
    const elsewhere = await r.w.group(r.project.id, [r.ada.id], "elsewhere");
    const task = r.w.host.product.board.create(
      {
        title: "Other",
        workspace: "local",
        status: "backlog",
        conversationId: elsewhere.id,
      },
      { kind: "agent", agentId: r.ada.id },
    );
    const [result] = await r.play("Ada", [
      publish({
        file: "report.md",
        title: "Report",
        taskId: `#${task.number}`,
      }),
    ]);
    expect(result).toBe(`no such task: #${task.number}`);
    expect(r.w.host.product.board.detail(task.id)!.artifacts).toEqual([]);
  });

  it("keeps the review requirement when a conversation creates a task directly", async () => {
    const r = await room();
    await r.play("Ada", [
      call("create_task", {
        title: "Acceptance",
        status: "backlog",
        requiredArtifactTitle: "Comparison",
      }),
    ]);
    expect(r.w.host.product.board.find("#1")).toMatchObject({
      title: "Acceptance",
      requiredArtifactTitle: "Comparison",
    });
  });

  it("asks for an ID for ambiguous explicit group titles without merging independent task deliveries", async () => {
    const r = await room();
    await r.write({ "report.md": "# Review" });
    const tasks = ["One", "Two"].map((title) =>
      r.w.host.product.board.create(
        {
          title,
          status: "backlog",
          workspace: "local",
          conversationId: r.group.id,
        },
        { kind: "agent", agentId: r.ada.id },
      ),
    );
    const input = { title: "Review", file: "report.md" };
    const results = await r.play("Ada", [
      ...tasks.map((t) => publish({ ...input, taskId: t.id })),
      publish({ ...input, artifactId: "Review" }),
      publish(input),
    ]);
    expect(results[2]).toContain(
      "several artifacts here have that title; use an artifactId",
    );
    expect(list(r.w).map((a) => a.taskId)).toEqual(
      expect.arrayContaining([null, tasks[0]!.id, tasks[1]!.id]),
    );
    expect(list(r.w).map((a) => a.versions.length)).toEqual([1, 1, 1]);
  });

  it("keeps the original group card when linking it to a task, and only its current group can revise by ID", async () => {
    const r = await room();
    await r.write({ "report.md": "# Report" });
    await r.play("Ada", [publish({ file: "report.md", title: "Report" })]);
    await until(() => list(r.w).length === 1);
    const artifactId = list(r.w)[0]!.id;
    const actor = { kind: "agent", agentId: r.ada.id } as const;
    const { board } = r.w.host.product;
    const task = board.create(
      {
        title: "Review",
        conversationId: r.group.id,
        status: "backlog",
        workspace: "local",
      },
      actor,
    );
    const revision = { artifactId, title: "Report", file: "report.md" };
    const results = await r.play("Ada", [
      publish({ ...revision, taskId: task.id }),
      publish(revision),
      publish({ ...revision, artifactId: "Report" }),
    ]);
    expect(results).toEqual([
      expect.stringContaining("version 2"),
      expect.stringContaining("version 3"),
      expect.stringContaining("version 4"),
    ]);
    expect(board.detail(task.id)!.artifacts).toEqual([
      { artifactId, title: "Report", version: 4 },
    ]);
    const next = await r.w.group(r.project.id, [r.bob.id], "another group");
    board.link(task.id, next.id, actor);
    await until(() => list(r.w)[0]?.conversationId === next.id);
    expect(
      await r.play("Ada", [publish({ ...revision, artifactId: "Report" })]),
    ).toEqual(["no such artifact: Report"]);
    board.link(task.id, null, actor);
    await until(() => list(r.w)[0]?.conversationId === null);
    expect(await r.play("Ada", [publish(revision)])).toEqual([
      `no such artifact: ${artifactId}`,
    ]);
    board.link(task.id, next.id, actor);
    board.remove(task.id);
    await until(() => list(r.w)[0]?.taskId === null);
    expect(list(r.w)[0]?.conversationId).toBe(next.id);
    expect(list(r.w)).toHaveLength(1);
  });

  it("allows a routine run to revise only its own stored ID", async () => {
    const r = await room();
    const publishFrom = (key: string, ref?: string) => {
      const tools = r.w.host.product.sessionHooks.sessionTools({
        meta: {
          id: key,
          createdAt: 0,
          agentId: r.ada.id,
          conversationId: key,
          cwd: r.project.path,
        },
        session: undefined as never,
      });
      return tools
        .find((tool) => tool.name === "publish_artifact")!
        .execute(
          { title: "Routine report", file: "report.md", artifactId: ref },
          {
            turn: 0,
            toolCallId: "publish",
            toolContext: new ReceivedDirectories(
              new Map([
                [
                  "file",
                  {
                    files: [
                      { name: "report.md", bytes: Buffer.from("# Ready") },
                    ],
                    conversationId: key === r.group.id ? key : null,
                  },
                ],
              ]),
            ),
          },
        );
    };
    await publishFrom("routine:first");
    await until(() => list(r.w).length === 1);
    const { id } = list(r.w)[0]!;
    await publishFrom("routine:first", id);
    await until(() => list(r.w)[0]?.versions.length === 2);
    expect(await publishFrom("routine:other", id)).toMatchObject({
      isError: true,
    });
    expect(await publishFrom(r.group.id, id)).toMatchObject({ isError: true });
    expect(list(r.w)).toHaveLength(1);
  });

  it("lets only the agent that published an artifact add a version", async () => {
    const r = await room();
    await r.write({ "s/index.html": "x" });
    await r.play("Ada", [publish({ path: "s", title: "Mine" })]);
    await until(() => list(r.w).length === 1);
    const id = list(r.w)[0]!.id;
    const [refused] = await r.play("Bob", [
      publish({ path: "s", title: "Hers", artifactId: id }),
    ]);
    expect(refused).toMatch(/only the agent that published/);
    const [unknown] = await r.play("Bob", [
      publish({ path: "s", title: "x", artifactId: "nope" }),
    ]);
    expect(unknown).toBe("no such artifact: nope");
    expect(list(r.w)[0]).toMatchObject({ title: "Mine" });
    expect(list(r.w)[0]!.versions).toHaveLength(1);
  });

  it("refuses symlinks, a missing index.html, an oversize site, a bad path and an unknown task", async () => {
    const r = await room({ artifactLimits: { bytes: 100, files: 3 } });
    await r.write({
      "linked/index.html": "x",
      "empty/readme.txt": "x",
      "big/index.html": "x".repeat(101),
      "many/index.html": "x",
      "many/a": "1",
      "many/b": "2",
      "many/c": "3",
      "outer/inner/index.html": "x",
      "ok/index.html": "x",
      "file.txt": "x",
    });
    await symlink(
      join(r.project.path, "ok"),
      join(r.project.path, "linked", "link"),
      "junction",
    );
    const results = await r.play("Ada", [
      publish({ path: "linked", title: "a" }),
      publish({ path: "empty", title: "b" }),
      publish({ path: "big", title: "c" }),
      publish({ path: "many", title: "d" }),
      publish({ path: "nowhere", title: "e" }),
      publish({ path: "outer", title: "f" }),
      publish({ path: "file.txt", title: "g" }),
      publish({ path: "ok", title: "h", taskId: "99" }),
      publish({ path: "ok", title: "  " }),
    ]);
    expect(results[0]).toBe("symbolic links cannot be published: link");
    expect(results[1]).toBe("the root of the site has no index.html");
    expect(results[2]).toMatch(/at most 0\.0 MiB|at most .* MiB in all/);
    expect(results[3]).toBe("a site may have at most 3 files");
    expect(results[4]).toMatch(/cannot read nowhere/);
    expect(results[5]).toMatch(/index\.html must be at the root.*inner\//);
    expect(results[6]).toMatch(/is not a directory/);
    expect(results[7]).toBe("no such task: 99");
    expect(results[8]).toBe("an artifact needs a title");
    expect(
      r.w.host.db.query("SELECT COUNT(*) AS n FROM artifact").get(),
    ).toEqual({ n: 0 });
  });

  it("links an artifact to a task: an entry on its timeline and a line on its card", async () => {
    const r = await room();
    await r.write({ "site/index.html": "x" });
    const made = r.w.host.product.board.create(
      {
        title: "Docs",
        conversationId: r.group.id,
        workspace: "local",
        status: "backlog",
      },
      { kind: "agent", agentId: r.ada.id },
    );
    // A card needs a confirmed draft.
    const [drafted] = await r.play("Ada", [
      call("draft_task", {
        title: "Docs 2",
        goal: "g",
        acceptance: "a",
        requiredArtifactTitle: "Docs site",
      }),
    ]);
    expect(drafted).toContain("Drafted");
    const draft = r.w.rows(r.group.id).find((m) => m.kind === "task_draft")!;
    const confirmed = (await r.w.client.call("tasks", "confirmDraft", {
      conversationId: r.group.id,
      messageId: draft.id,
    })) as { task: BoardTaskDetail };
    expect(confirmed.task.requiredArtifactTitle).toBe("Docs site");
    const number = confirmed.task.number;

    await r.play("Ada", [
      publish({ path: "site", title: "Docs site", taskId: `#${number}` }),
    ]);
    await until(
      () =>
        (r.w.row(r.group.id, draft.id)?.data as unknown as TaskCardData)
          .artifacts.length === 1,
    );
    const card = r.w.row(r.group.id, draft.id)!.data as unknown as TaskCardData;
    expect(card.artifacts[0]).toMatchObject({ title: "Docs site", version: 1 });
    expect(list(r.w)[0]).toMatchObject({ taskId: confirmed.task.id });

    const rows = r.w.host.db
      .query<{ kind: string; data: string }, [string]>(
        "SELECT kind, data FROM task_activity WHERE task_id = ? ORDER BY rowid",
      )
      .all(confirmed.task.id);
    expect(rows.map((x) => x.kind)).toEqual(["created", "artifact"]);
    expect(JSON.parse(rows[1]!.data)).toMatchObject({
      title: "Docs site",
      version: 1,
    });
    const other = await r.w.group(r.project.id, [r.bob.id], "new room");
    const actor = { kind: "agent", agentId: r.ada.id } as const;
    r.w.host.product.board.link(confirmed.task.id, other.id, actor);
    await until(
      () =>
        (r.w.row(r.group.id, draft.id)?.data as unknown as TaskCardData)
          .artifacts.length === 0,
    );
    expect(
      r.w.host.product.board.detail(confirmed.task.id)!.artifacts[0]?.title,
    ).toBe("Docs site");
    r.w.host.product.board.link(confirmed.task.id, r.group.id, actor);
    await until(
      () =>
        (r.w.row(r.group.id, draft.id)?.data as unknown as TaskCardData)
          .artifacts.length === 1,
    );
    // Deleting the artifact takes it off the card again.
    await r.w.client.call("artifacts", "delete", {
      artifactId: list(r.w)[0]!.id,
    });
    await until(
      () =>
        (r.w.row(r.group.id, draft.id)?.data as unknown as TaskCardData)
          .artifacts.length === 0,
    );
    void made;
  });
});

describe("publish_artifact from a task's session", () => {
  /**
   * Ada and Bea in a group, a site in the project, and tasks that run for real. `run` makes a task
   * (`prepare` gets it first, while it waits in the backlog), has Ada make the calls `plan` gives
   * for it in its session and report, and returns what each call came back with.
   */
  async function tasks(groupDelivery?: Call | (() => Call)) {
    const plans: Record<string, Call[]> = {};
    const seen: Record<string, string[]> = {};
    const { models } = scriptedModels((request) => {
      if (!request.system.includes("In this task you are"))
        return request.lastRole === "toolResult"
          ? say(request.last)
          : typeof groupDelivery === "function"
            ? groupDelivery()
            : (groupDelivery ?? say("ok"));
      const who = request.agent ?? "";
      const results = (seen[who] ??= []);
      if (request.lastRole === "toolResult") results.push(request.last);
      const plan = plans[who] ?? [];
      if (results.length < plan.length) return plan[results.length]!;
      return who === "Ada" && results.length === plan.length
        ? call("finish_task", { summary: "Done." })
        : say("finished");
    });
    const w = await world({ models });
    const ada = await w.agent("Ada");
    const bea = await w.agent("Bea");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id, bea.id], "ui");
    await w.watch(group.id);
    w.client.subscribe("artifacts");
    await mkdir(join(project.path, "site"));
    await writeFile(join(project.path, "site", "index.html"), "<h1>hi</h1>");

    const { board } = w.host.product;
    const by = { kind: "agent", agentId: ada.id } as const;
    const backlog = (title: string, requiredArtifactTitle?: string) =>
      board.create(
        {
          title,
          description: `Do ${title}`,
          requiredArtifactTitle,
          status: "backlog",
          conversationId: group.id,
          workspace: "local",
        },
        by,
      );
    const idle = (taskId: string): boolean =>
      board.detail(taskId)!.runs.length > 0 &&
      board
        .detail(taskId)!
        .runs.every(
          (run) => !["queued", "starting", "running"].includes(run.status),
        );
    const run = async (
      plan: Call[] | ((task: BoardTaskDetail) => Call[]),
      prepare?: (task: BoardTaskDetail) => void,
      options: {
        requiredArtifactTitle?: string;
        status?: "in_review" | "blocked";
      } = {},
    ) => {
      const task = backlog("Report", options.requiredArtifactTitle);
      prepare?.(task);
      plans.Ada = typeof plan === "function" ? plan(task) : plan;
      seen.Ada = [];
      board.update(task.id, { status: "todo" }, by);
      await until(
        () =>
          idle(task.id) &&
          board.detail(task.id)!.status === (options.status ?? "in_review"),
      );
      return { task, results: seen.Ada };
    };
    const rerun = async (
      task: BoardTaskDetail,
      plan: Call[] | ((task: BoardTaskDetail) => Call[]),
    ) => {
      const before = board.detail(task.id)!.runs.length;
      plans.Ada = typeof plan === "function" ? plan(task) : plan;
      seen.Ada = [];
      await w.client.call("tasks", "rerun", { taskId: task.id });
      await until(
        () =>
          board.detail(task.id)!.runs.length > before &&
          idle(task.id) &&
          board.detail(task.id)!.status === "in_review",
      );
      return { results: seen.Ada };
    };
    const wake = async (
      task: BoardTaskDetail,
      body: string,
      plan: Call[] | ((task: BoardTaskDetail) => Call[]),
    ) => {
      const before = board.detail(task.id)!.runs.length;
      plans.Ada = typeof plan === "function" ? plan(task) : plan;
      seen.Ada = [];
      await w.client.call("tasks", "comment", { taskId: task.id, body });
      await until(
        () =>
          board.detail(task.id)!.runs.length > before &&
          idle(task.id) &&
          board.detail(task.id)!.status === "in_review",
      );
      return { results: seen.Ada };
    };
    /** Bea called into a task: a session held in `task:<id>:<agent>`. */
    const mention = async (taskId: string, plan: Call[]) => {
      plans.Bea = plan;
      seen.Bea = [];
      await w.client.call("tasks", "comment", {
        taskId,
        body: "@Bea publish it",
        mentions: [bea.id],
      });
      await until(
        () => board.detail(taskId)!.runs.length === 2 && idle(taskId),
      );
      return seen.Bea;
    };
    const timeline = (taskId: string) =>
      board
        .activity(taskId)
        .filter((entry) => entry.kind === "artifact")
        .map((entry) => ({ agent: entry.actor.agentId, data: entry.data }));
    return {
      w,
      ada,
      bea,
      project,
      group,
      board,
      by,
      backlog,
      run,
      rerun,
      wake,
      mention,
      timeline,
    };
  }

  const site = publish({ path: "site", title: "Report" });

  it("does not deliver a private task's file to a group attached during local file collection", async () => {
    const r = await tasks();
    const task = r.backlog("Private design");
    r.board.link(task.id, null, r.by);
    const tools = r.w.host.product.sessionHooks.sessionTools({
      meta: {
        id: "local",
        createdAt: 0,
        cwd: r.project.path,
        agentId: r.ada.id,
        conversationId: `task:${task.id}`,
      },
      session: undefined as never,
    });
    const publish = tools.find((tool) => tool.name === "publish_artifact")!;
    const pending = publish.execute(
      { file: "site/index.html", title: "Design" },
      { turn: 0, toolCallId: "local-delivery" },
    );
    r.board.link(task.id, r.group.id, r.by);
    expect(await pending).toMatchObject({
      isError: true,
      content: [{ text: expect.stringContaining("task's group changed") }],
    });
    expect(r.board.artifactsOf(task.id)).toEqual([]);
  });

  it("pins an existing group report on the review comment without adopting it or reading the workspace again", async () => {
    let delivery = site;
    const r = await tasks(() => delivery);
    const deliver = async () => {
      const sent = await r.w.send(r.group.id, "Deliver", {
        mentions: [r.bea.id],
      });
      await r.w.settled(r.group.id, sent.replies[0]!.id);
    };
    await deliver();
    await until(() => list(r.w).length === 1);
    const id = list(r.w)[0]!.id;
    const { task, results } = await r.run(
      [
        call("finish_task", {
          summary: "Use Bea's observations.",
          evidenceArtifactId: id,
        }),
      ],
      undefined,
      { requiredArtifactTitle: "Report" },
    );
    expect(results[0]).toContain("in_review");
    const pin = { artifactId: id, title: "Report", version: 1 };
    expect(r.board.detail(task.id)!.artifacts).toEqual([pin]);
    await deliver();
    expect(r.board.detail(task.id)!.artifacts).toEqual([pin]);
    expect(list(r.w)[0]).toMatchObject({
      id,
      taskId: null,
      versions: [{ number: 2 }, { number: 1 }],
    });
    const { task: child } = await r.run([]);
    const completedRuns = r.board.detail(child.id)!.runs;
    r.board.setParent(child.id, task.id, r.by);
    const adopter = r.backlog("Other task adopting the report");
    delivery = publish({
      title: "Report",
      path: "site",
      taskId: adopter.id,
      artifactId: id,
    });
    await deliver();
    expect(r.board.detail(task.id)).toMatchObject({
      status: "blocked",
      artifacts: [],
    });
    r.board.remove(adopter.id);
    expect(r.board.detail(task.id)).toMatchObject({
      status: "in_review",
      artifacts: [pin],
    });
    expect(r.board.detail(child.id)!.runs).toEqual(completedRuns);
    const next = await r.w.group(r.project.id, [r.ada.id], "different group");
    r.board.link(task.id, next.id, r.by);
    expect(r.board.detail(task.id)!.artifacts).toEqual([]);
    const comment = r.board
      .activity(task.id)
      .find((e) => e.body === "Use Bea's observations.");
    expect(comment?.data.artifacts).toMatchObject([pin]);
  });

  it("retains the review version on a task that has no group to post to", async () => {
    const r = await tasks();
    const { task } = await r.run([site], (task) =>
      r.board.link(task.id, null, r.by),
    );
    const pin = r.board.detail(task.id)!.artifacts[0]!;
    expect(
      r.board.activity(task.id).find((e) => e.body === "Done.")?.data.artifacts,
    ).toMatchObject([pin]);
    expect(
      r.w.rows(r.group.id).find((m) => m.data.event === "task_result")?.data
        .artifacts,
    ).toBeUndefined();
  });

  it("keeps a missing or failed evidence submission open and accepts the existing report in the same run", async () => {
    const r = await tasks();
    await writeFile(
      join(r.project.path, "comparison.md"),
      "# Observed differences",
    );
    const { task, results } = await r.run(
      [
        call("finish_task", { summary: "Missing." }),
        publish({ file: "missing.md", title: "Comparison" }),
        call("finish_task", { summary: "Still missing." }),
        publish({ file: "comparison.md", title: "Comparison" }),
      ],
      undefined,
      { requiredArtifactTitle: "Comparison" },
    );
    expect(results.slice(0, 4)).toEqual([
      expect.stringMatching(/Missing review evidence.*Comparison/),
      expect.stringContaining("cannot read missing.md"),
      expect.stringContaining("retry finish_task"),
      expect.stringMatching(/version 1/),
    ]);
    expect(
      r.board
        .activity(task.id)
        .filter((a) => a.kind === "comment")
        .map((a) => a.body),
    ).toEqual(["Done."]);
    const detail = r.board.detail(task.id)!;
    expect(detail.runs).toHaveLength(1);
    expect(detail.status).toBe("in_review");
    const evidence = detail.artifacts[0]!;
    expect(list(r.w)[0]).toMatchObject({
      id: evidence.artifactId,
      taskId: task.id,
      conversationId: r.group.id,
    });
    const summaries = () =>
      r.w
        .rows(r.group.id)
        .filter(
          (row) =>
            row.data.event === "task_result" && row.data.taskId === task.id,
        );
    expect(summaries()[0]!.data.artifacts).toMatchObject([evidence]);
    // A later review explicitly attaches the same committed version. No file or tests are needed.
    const attached = await r.wake(task, "Attach the earlier comparison", [
      call("finish_task", {
        summary: "Same observations.",
        evidenceArtifactId: evidence.artifactId,
      }),
    ]);
    expect(attached.results[0]).toContain("[in_review]");
    expect(summaries()[1]!.data.artifacts).toMatchObject([evidence]);
    expect(list(r.w)[0]!.versions).toHaveLength(1);
  });

  it("rejects another task's evidence and allows a blocker without manufacturing a card", async () => {
    const r = await tasks();
    const other = await r.run([site]);
    const otherId = r.board.detail(other.task.id)!.artifacts[0]!.artifactId;
    const blocked = await r.run(
      [
        call("finish_task", {
          summary: "Wrong evidence.",
          evidenceArtifactId: otherId,
        }),
        call("finish_task", { summary: "Need input.", status: "blocked" }),
      ],
      undefined,
      { requiredArtifactTitle: "Report", status: "blocked" },
    );
    expect(blocked.results[0]).toContain("Missing review evidence");
    expect(blocked.results[1]).toContain("[blocked]");
    expect(r.board.detail(blocked.task.id)!.artifacts).toEqual([]);
    expect(
      r.board
        .activity(blocked.task.id)
        .filter((a) => a.kind === "comment")
        .map((a) => a.body),
    ).toEqual(["Need input."]);
  });

  it("does not let a task's publisher file a deliverable on another group's task", async () => {
    const r = await tasks();
    const other = r.backlog("Other group's task");
    const elsewhere = await r.w.group(r.project.id, [r.bea.id], "elsewhere");
    r.board.link(other.id, elsewhere.id, r.by);
    const { task, results } = await r.run([
      publish({ taskId: other.id, path: "site", title: "Private report" }),
    ]);
    expect(results[0]).toBe(`no such task: ${other.id}`);
    expect(r.timeline(task.id)).toEqual([]);
    expect(r.board.detail(other.id)!.artifacts).toEqual([]);
  });

  it("goes on its own task's timeline without being told, from the conversation the task is in", async () => {
    const r = await tasks();
    const { task, results } = await r.run([site]);
    expect(results[0]).toMatch(/Published "Report" as artifact \S+, version 1/);
    await until(() => list(r.w).length === 1);
    const artifact = list(r.w)[0]!;
    expect(artifact).toMatchObject({
      taskId: task.id,
      conversationId: r.group.id,
      publisherAgentId: r.ada.id,
    });
    expect(r.timeline(task.id)).toEqual([
      {
        agent: r.ada.id,
        data: {
          artifactId: artifact.id,
          title: "Report",
          version: 1,
          runId: r.board.detail(task.id)!.runs[0]!.id,
        },
      },
    ]);
    expect(r.board.detail(task.id)!.artifacts).toMatchObject([
      { artifactId: artifact.id, title: "Report", version: 1 },
    ]);
  });

  it("is the same when it names its own task", async () => {
    const r = await tasks();
    const { task, results } = await r.run((made) => [
      publish({ path: "site", title: "Report", taskId: `#${made.number}` }),
    ]);
    expect(results[0]).toMatch(/Published "Report" as artifact \S+, version 1/);
    await until(() => list(r.w).length === 1);
    expect(list(r.w)[0]).toMatchObject({
      taskId: task.id,
      conversationId: r.group.id,
    });
    expect(r.timeline(task.id)).toHaveLength(1);
  });

  it("goes to another task when told to, still from its own task's conversation", async () => {
    const r = await tasks();
    const other = r.backlog("Other");
    const { task, results } = await r.run([
      publish({ path: "site", title: "Theirs", taskId: other.id }),
    ]);
    expect(results[0]).toMatch(/Published "Theirs" as artifact \S+, version 1/);
    await until(() => list(r.w).length === 1);
    expect(list(r.w)[0]).toMatchObject({
      taskId: other.id,
      conversationId: r.group.id,
    });
    expect(r.timeline(other.id)).toHaveLength(1);
    expect(r.timeline(task.id)).toEqual([]);
  });

  it("comes from where the task is now, and from no conversation once the task is unlinked", async () => {
    const r = await tasks();
    const elsewhere = await r.w.group(r.project.id, [r.ada.id], "elsewhere");
    const moved = await r.run(
      [publish({ path: "site", title: "Moved" })],
      (t) => r.board.link(t.id, elsewhere.id, r.by),
    );
    const unlinked = await r.run(
      [publish({ path: "site", title: "Unlinked" })],
      (t) => r.board.link(t.id, null, r.by),
    );
    await until(() => list(r.w).length === 2);
    const named = (title: string) => list(r.w).find((a) => a.title === title);
    expect(named("Moved")).toMatchObject({
      taskId: moved.task.id,
      conversationId: elsewhere.id,
    });
    // Unlinked, the task is in no conversation, whatever it was proposed in.
    expect(named("Unlinked")).toMatchObject({
      taskId: unlinked.task.id,
      conversationId: null,
    });
  });

  it("comes from no conversation when the task has none left, and still opens", async () => {
    const r = await tasks();
    const { task, results } = await r.run([site], () => {
      r.w.host.db.run("DELETE FROM conversation WHERE id = ?", [r.group.id]);
    });
    expect(results[0]).toMatch(/Published "Report" as artifact \S+, version 1/);
    await until(() => list(r.w).length === 1);
    const artifact = list(r.w)[0]!;
    expect(artifact).toMatchObject({ taskId: task.id, conversationId: null });
    expect(r.timeline(task.id)).toHaveLength(1);
    expect(r.board.detail(task.id)!.artifacts).toHaveLength(1);
    const { url } = (await r.w.client.call("artifacts", "preview", {
      artifactId: artifact.id,
      version: 1,
    })) as { url: string };
    const page = await fetch(`http://127.0.0.1:${r.w.host.port}${url}`);
    expect(await page.text()).toContain("hi");
  });

  it("is the task's from a mentioned agent's session too, in that agent's name", async () => {
    const r = await tasks();
    const { task } = await r.run([]);
    const results = await r.mention(task.id, [
      publish({ path: "site", title: "From Bea" }),
    ]);
    expect(results[0]).toMatch(
      /Published "From Bea" as artifact \S+, version 1/,
    );
    await until(() => list(r.w).length === 1);
    expect(list(r.w)[0]).toMatchObject({
      taskId: task.id,
      conversationId: r.group.id,
      publisherAgentId: r.bea.id,
    });
    expect(r.timeline(task.id).map((entry) => entry.agent)).toEqual([r.bea.id]);
  });

  it("finds its task through the run in a session from before the key named the task", async () => {
    const r = await tasks();
    const { task } = await r.run([]);
    const tools = r.w.host.product.sessionHooks.sessionTools({
      meta: {
        id: "old-session",
        createdAt: 0,
        cwd: r.project.path,
        agentId: r.ada.id,
        conversationId: `task-run:${r.board.detail(task.id)!.runs[0]!.id}`,
      },
      session: undefined as never,
    });
    const tool = tools.find((t) => t.name === "publish_artifact")!;
    await tool.execute(
      { path: "site", title: "Old" },
      {
        turn: 0,
        toolCallId: "call",
        signal: new AbortController().signal,
        toolContext: {},
      },
    );
    await until(() => list(r.w).length === 1);
    expect(list(r.w)[0]).toMatchObject({
      taskId: task.id,
      conversationId: r.group.id,
    });
  });

  it("cannot revise another task's artifact by guessing its id", async () => {
    const r = await tasks();
    const first = await r.run([site]);
    await until(() => list(r.w).length === 1);
    const artifactId = list(r.w)[0]!.id;
    const second = await r.run([
      publish({ path: "site", title: "Report", artifactId }),
    ]);
    expect(second.results[0]).toBe(`no such artifact: ${artifactId}`);
    expect(list(r.w)[0]!.versions).toHaveLength(1);
    expect(list(r.w)[0]).toMatchObject({ taskId: first.task.id });
    expect(r.timeline(first.task.id)).toHaveLength(1);
    expect(r.timeline(second.task.id)).toEqual([]);
  });

  it("attaches per-run published artifacts (latest version per artifact) onto task_result and omits them on runs with no publish", async () => {
    const r = await tasks();
    const { task } = await r.run([
      publish({ path: "site", title: "Alpha" }),
      publish({ path: "site", title: "Beta" }),
      publish({ path: "site", title: "Alpha", artifactId: "Alpha" }),
    ]);
    await until(() => list(r.w).length === 2);
    const alpha = list(r.w).find((item) => item.title === "Alpha")!;
    const beta = list(r.w).find((item) => item.title === "Beta")!;
    const taskResults = () =>
      r.w
        .rows(r.group.id)
        .filter(
          (row) =>
            row.data.event === "task_result" && row.data.taskId === task.id,
        );
    await until(() => taskResults().length === 1);
    const entries = r.board
      .activity(task.id)
      .filter((entry) => entry.kind === "artifact");
    expect(entries).toHaveLength(3);
    expect(taskResults()[0]!.data.artifacts).toEqual([
      {
        id: entries[2]!.id,
        artifactId: alpha.id,
        title: "Alpha",
        version: 2,
      },
      {
        id: entries[1]!.id,
        artifactId: beta.id,
        title: "Beta",
        version: 1,
      },
    ] satisfies ArtifactRef[]);

    // A later continuation run that publishes nothing must not re-attach the earlier run's artifacts.
    await r.wake(task, "re-verify without publishing", []);
    await until(() => taskResults().length === 2);
    expect(taskResults()[1]!.data.artifacts).toBeUndefined();

    // A rerun that revises Alpha to v3 attaches only [Alpha v3].
    await r.rerun(task, [
      publish({ path: "site", title: "Alpha", artifactId: alpha.id }),
    ]);
    await until(() => taskResults().length === 3);
    const allEntries = r.board
      .activity(task.id)
      .filter((entry) => entry.kind === "artifact");
    expect(allEntries).toHaveLength(4);
    expect(taskResults()[2]!.data.artifacts).toEqual([
      {
        id: allEntries[3]!.id,
        artifactId: alpha.id,
        title: "Alpha",
        version: 3,
      },
    ] satisfies ArtifactRef[]);
  });

  it("does not attach artifacts published for another task or by a mentioned agent onto the executor's task_result", async () => {
    const r = await tasks();
    const other = r.backlog("Other");
    const { task } = await r.run([
      publish({ path: "site", title: "Theirs", taskId: other.id }),
    ]);
    const taskResults = () =>
      r.w
        .rows(r.group.id)
        .filter(
          (row) =>
            row.data.event === "task_result" && row.data.taskId === task.id,
        );
    await until(() => taskResults().length === 1);
    expect(taskResults()[0]!.data.artifacts).toBeUndefined();

    await r.mention(task.id, [publish({ path: "site", title: "From Bea" })]);
    await r.wake(task, "finish up", []);
    await until(() => taskResults().length === 2);
    expect(taskResults()[1]!.data.artifacts).toBeUndefined();
  });

  it("falls back to timestamp and executor matching when an artifact entry has no runId", async () => {
    const paused = gate();
    let step = 0;
    const { models } = scriptedModels(async (request) => {
      if (!request.system.includes("In this task you are")) return say("ok");
      if (request.lastRole === "toolResult") return say("finished");
      if (step === 0) {
        step += 1;
        await paused.opened;
      }
      return call("finish_task", { summary: "Legacy tracked." });
    });
    const w = await world({ models });
    const ada = await w.agent("Ada");
    const bea = await w.agent("Bea");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id, bea.id], "legacy");
    await w.watch(group.id);

    const { board } = w.host.product;
    const adaActor = { kind: "agent", agentId: ada.id } as const;
    const beaActor = { kind: "agent", agentId: bea.id } as const;
    const task = board.create(
      {
        title: "Fallback",
        description: "Test fallback without runId",
        status: "backlog",
        conversationId: group.id,
        workspace: "local",
      },
      adaActor,
    );
    // Recorded before the run starts (strictly earlier than startedAt): must be ignored.
    board.artifactPublished(
      task.id,
      { artifactId: "pre-run", title: "Before", version: 1 },
      adaActor,
    );
    await new Promise((resolve) => setTimeout(resolve, 15));

    board.update(task.id, { status: "todo" }, adaActor);
    await until(() => board.detail(task.id)?.runs[0]?.status === "running");
    // Recorded during the run without runId: Ada's attaches, Bea's does not.
    board.artifactPublished(
      task.id,
      { artifactId: "in-run-bea", title: "Bea's", version: 1 },
      beaActor,
    );
    board.artifactPublished(
      task.id,
      { artifactId: "in-run-ada", title: "Ada's", version: 1 },
      adaActor,
    );
    paused.open();

    await until(() => board.detail(task.id)?.status === "in_review");
    const result = w
      .rows(group.id)
      .find(
        (row) =>
          row.data.event === "task_result" && row.data.taskId === task.id,
      )!;
    const adaEntry = board
      .activity(task.id)
      .find(
        (entry) =>
          entry.kind === "artifact" && entry.data.artifactId === "in-run-ada",
      )!;
    expect(result.data.artifacts).toEqual([
      {
        id: adaEntry.id,
        artifactId: "in-run-ada",
        title: "Ada's",
        version: 1,
      },
    ] satisfies ArtifactRef[]);
  });
});

describe("the artifacts target and its pages", () => {
  async function published() {
    const r = await room();
    await r.write({
      "site/index.html": '<link rel="stylesheet" href="css/site.css">hi',
      "site/css/site.css": "h1{}",
      "site/data/a b.json": "{}",
    });
    await r.play("Ada", [publish({ path: "site", title: "Demo" })]);
    await until(() => list(r.w).length === 1);
    const artifact = list(r.w)[0]!;
    const base = `http://127.0.0.1:${r.w.host.port}`;
    const preview = async (version = 1) =>
      (await r.w.client.call("artifacts", "preview", {
        artifactId: artifact.id,
        version,
      })) as { url: string; expiresAt: number };
    return { ...r, artifact, base, preview };
  }

  it("previews a version under a capability, in a sandbox", async () => {
    const p = await published();
    const { url, expiresAt } = await p.preview();
    expect(expiresAt).toBeGreaterThan(Date.now() + 59 * 60_000);
    expect(url).toMatch(/^\/preview\/[^/]+\/files\/index\.html$/);

    const page = await fetch(p.base + url);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("hi");
    expect(page.headers.get("content-type")).toContain("text/html");
    expect(page.headers.get("content-security-policy")).toMatch(
      /^sandbox allow-scripts .*(?<!allow-same-origin)$/,
    );
    expect(page.headers.get("content-security-policy")).not.toContain(
      "allow-same-origin",
    );
    expect(page.headers.get("referrer-policy")).toBe("no-referrer");
    expect(page.headers.get("access-control-allow-origin")).toBe("*");
    expect(page.headers.get("x-content-type-options")).toBe("nosniff");

    // A relative address of the page resolves under the same capability.
    const css = await fetch(new URL("css/site.css", p.base + url));
    expect(css.status).toBe(200);
    expect(css.headers.get("content-type")).toContain("text/css");
    expect((await fetch(new URL("data/a%20b.json", p.base + url))).status).toBe(
      200,
    );
    // A directory is its index; a missing file is missing; the way out is closed.
    expect((await fetch(p.base + url.replace("index.html", ""))).status).toBe(
      200,
    );
    expect((await fetch(new URL("nope.js", p.base + url))).status).toBe(404);
    const out = await fetch(
      p.base + url.replace("index.html", "%2e%2e/archive.zip"),
    );
    expect(out.status).toBe(404);
  });

  it("ends each previewed page with the print listener, and touches nothing else", async () => {
    const p = await published();
    const { url } = await p.preview();
    const page = await fetch(p.base + url);
    const published_ = await readFile(join(p.project.path, "site/index.html"));
    // The published bytes, then the listener: no decoding, so any page encoding survives.
    expect(Buffer.from(await page.arrayBuffer())).toEqual(
      Buffer.concat([published_, Buffer.from(PRINT_LISTENER)]),
    );
    expect(page.headers.get("content-length")).toBe(
      String(published_.length + PRINT_LISTENER.length),
    );
    expect(page.headers.get("content-security-policy")).toMatch(/^sandbox /);
    // Not a page: as published.
    const css = await fetch(new URL("css/site.css", p.base + url));
    expect(await css.text()).toBe("h1{}");
    // A share stays the published bytes.
    const { url: shared } = (await p.w.client.call("artifacts", "share", {
      artifactId: p.artifact.id,
      version: 1,
    })) as { url: string };
    const public_ = await fetch(`${p.base}${shared}files/index.html`);
    expect(Buffer.from(await public_.arrayBuffer())).toEqual(published_);
  });

  it("opens nothing for a capability that is altered, expired, forged or for another version", async () => {
    const p = await published();
    const good = (await p.preview()).url;
    const [id, expires, signature] = good.split("/")[2]!.split(".");
    const at = (capability: string) =>
      fetch(`${p.base}/preview/${capability}/files/index.html`);
    expect((await at(`${id}.${expires}.${signature}`)).status).toBe(200);
    // Tampered: the signature, the expiry, the version.
    expect((await at(`${id}.${expires}.${signature!.slice(1)}x`)).status).toBe(
      404,
    );
    expect((await at(`${id}.${Number(expires) + 1}.${signature}`)).status).toBe(
      404,
    );
    expect(
      (await at(`${crypto.randomUUID()}.${expires}.${signature}`)).status,
    ).toBe(404);
    expect((await at("garbage")).status).toBe(404);
    expect((await at("")).status).toBe(404);

    // Signed with the real key but already expired, and signed by a different key.
    const key = await readFile(
      join(p.w.host.dataDir, "artifacts", ".preview-key"),
    );
    const sign = (k: Buffer, expiresAt: number) =>
      `${id}.${expiresAt}.${createHmac("sha256", k).update(`${id}.${expiresAt}`).digest("base64url")}`;
    expect((await at(sign(key, Date.now() + 60_000))).status).toBe(200);
    expect((await at(sign(key, Date.now() - 1))).status).toBe(404);
    expect(
      (await at(sign(Buffer.from("other"), Date.now() + 60_000))).status,
    ).toBe(404);
    // A share token is not a capability, nor an artifact id.
    expect((await at(p.artifact.id)).status).toBe(404);
  });

  it("shares a version publicly, serves it without a capability, and takes the share back for good", async () => {
    const p = await published();
    const shared = (await p.w.client.call("artifacts", "share", {
      artifactId: p.artifact.id,
      version: 1,
    })) as { artifact: ArtifactView; url: string };
    expect(shared.url).toMatch(/^\/share\/[\w-]{43}\/$/);
    expect(shared.artifact.versions[0]!.shareUrl).toBe(shared.url);
    // Sharing again is the same page.
    const again = (await p.w.client.call("artifacts", "share", {
      artifactId: p.artifact.id,
      version: 1,
    })) as { url: string };
    expect(again.url).toBe(shared.url);
    await until(() => list(p.w)[0]?.versions[0]?.shareUrl === shared.url);

    const shell = await fetch(p.base + shared.url);
    expect(shell.status).toBe(200);
    expect(await shell.text()).toContain("Demo");
    expect(shell.headers.get("cache-control")).toBe("no-store");
    const file = await fetch(`${p.base}${shared.url}files/index.html`);
    expect(await file.text()).toContain("hi");
    expect(file.headers.get("content-security-policy")).toContain("sandbox");
    expect(file.headers.get("cache-control")).toBe("no-store");
    const archive = await fetch(`${p.base}${shared.url}archive.zip`);
    expect(archive.headers.get("content-type")).toBe("application/zip");
    expect(
      Object.keys(
        unzipSync(new Uint8Array(await archive.arrayBuffer())),
      ).sort(),
    ).toEqual(["css/site.css", "data/a b.json", "index.html"]);

    await p.w.client.call("artifacts", "unshare", {
      artifactId: p.artifact.id,
      version: 1,
    });
    for (const path of ["", "files/index.html", "archive.zip"])
      expect((await fetch(p.base + shared.url + path)).status).toBe(404);
    // Sharing again is a new address; the old one stays dead.
    const renewed = (await p.w.client.call("artifacts", "share", {
      artifactId: p.artifact.id,
      version: 1,
    })) as { url: string };
    expect(renewed.url).not.toBe(shared.url);
    expect(
      (await fetch(`${p.base}${renewed.url}files/index.html`)).status,
    ).toBe(200);
    expect((await fetch(`${p.base}${shared.url}files/index.html`)).status).toBe(
      404,
    );
    // A page under /share/ never falls through to the web, and only reads are answered.
    expect((await fetch(`${p.base}/share/nope/files/x`)).status).toBe(404);
    expect((await fetch(p.base + renewed.url, { method: "POST" })).status).toBe(
      405,
    );
  });

  describe("a single-page app", () => {
    const INDEX =
      '<!doctype html><html><head><title>App</title><script type="module" src="./assets/app.js"></script></head><body></body></html>';

    async function app(spa: boolean, index = INDEX) {
      const r = await room();
      await r.write({
        "dist/index.html": index,
        "dist/assets/app.js": "1",
        "dist/about/index.html": "the about page",
      });
      const [result] = await r.play("Ada", [
        publish({ path: "dist", title: "App", spa }),
      ]);
      expect(result).toContain("Published");
      await until(() => list(r.w).length === 1);
      const artifact = list(r.w)[0]!;
      const base = `http://127.0.0.1:${r.w.host.port}`;
      const { url } = (await r.w.client.call("artifacts", "preview", {
        artifactId: artifact.id,
        version: 1,
      })) as { url: string };
      const html = { accept: "text/html,application/xhtml+xml,*/*;q=0.8" };
      return { ...r, artifact, base, url, html };
    }

    it("opens at the root of the site, where a router finds its first route", async () => {
      const a = await app(true);
      expect(a.url).toMatch(/^\/preview\/[^/]+\/files\/$/);
      expect(await (await fetch(a.base + a.url)).text()).toBe(
        INDEX + PRINT_LISTENER,
      );
    });

    it("answers a navigation with index.html, pointed back at the root of the site", async () => {
      const a = await app(true);
      const deep = await fetch(`${a.base}${a.url}users/42`, {
        headers: a.html,
      });
      expect(deep.status).toBe(200);
      expect(deep.headers.get("content-type")).toContain("text/html");
      expect(deep.headers.get("content-security-policy")).toContain("sandbox");
      const page = await deep.text();
      expect(page).toContain('<head><base href="../"><title>App</title>');
      // A relative address of the page lands on the real file from there.
      expect(
        (await fetch(new URL("assets/app.js", `${a.base}${a.url}`))).status,
      ).toBe(200);
      expect(
        await (
          await fetch(`${a.base}${a.url}a/b/c/`, { headers: a.html })
        ).text(),
      ).toContain('<base href="../../../">');
      // One level down there is nothing to correct.
      expect(await (await fetch(`${a.base}${a.url}users`)).text()).toBe(
        INDEX + PRINT_LISTENER,
      );
      // Without an extension it counts as a navigation, whatever it accepts.
      expect(
        (
          await fetch(`${a.base}${a.url}users/42`, {
            headers: { accept: "*/*" },
          })
        ).status,
      ).toBe(200);
      // A dotted route is still a route when the browser navigates to it.
      expect(
        (await fetch(`${a.base}${a.url}users/j.doe`, { headers: a.html }))
          .status,
      ).toBe(200);
    });

    it("keeps real files real, and a missing asset a 404", async () => {
      const a = await app(true);
      expect(await (await fetch(`${a.base}${a.url}assets/app.js`)).text()).toBe(
        "1",
      );
      expect(await (await fetch(`${a.base}${a.url}about/`)).text()).toBe(
        `the about page${PRINT_LISTENER}`,
      );
      for (const name of ["assets/gone.js", "site.css", "logo.png"]) {
        const missing = await fetch(`${a.base}${a.url}${name}`, {
          headers: { accept: "*/*" },
        });
        expect(missing.status, name).toBe(404);
      }
      // The way out stays closed.
      expect(
        (
          await fetch(`${a.base}${a.url}%2e%2e/archive.zip`, {
            headers: a.html,
          })
        ).status,
      ).toBe(404);
    });

    it("works through a share too", async () => {
      const a = await app(true);
      const { url } = (await a.w.client.call("artifacts", "share", {
        artifactId: a.artifact.id,
        version: 1,
      })) as { url: string };
      const shell = await (await fetch(a.base + url)).text();
      expect(shell).toContain(`<iframe src="${url}files/"`);
      const deep = await fetch(`${a.base}${url}files/users/42`, {
        headers: a.html,
      });
      expect(deep.status).toBe(200);
      expect(deep.headers.get("cache-control")).toBe("no-store");
      const shared = await deep.text();
      expect(shared).toContain('<base href="../">');
      // A share is the bytes that were published: its shell has no print button to answer.
      expect(shared).not.toContain(PRINT_LISTENER);
    });

    it("changes nothing without `spa`", async () => {
      const a = await app(false);
      expect(a.url).toMatch(/\/files\/index\.html$/);
      expect(
        (await fetch(new URL("users/42", a.base + a.url), { headers: a.html }))
          .status,
      ).toBe(404);
      expect(
        new TextDecoder().decode(
          await (await fetch(a.base + a.url)).arrayBuffer(),
        ),
      ).toBe(INDEX + PRINT_LISTENER);
    });

    it("refuses root paths in index.html, and says how to fix them", async () => {
      const r = await room();
      await r.write({
        "root/index.html":
          '<script type="module" src="/assets/app.js"></script>',
        "link/index.html": "<link rel=stylesheet href=/site.css>",
        "cdn/index.html":
          '<script src="//cdn.example/x.js"></script><img data-src="/lazy.png"><!-- <img src="/old.png"> -->',
      });
      const [script, link, cdn, plain] = await r.play("Ada", [
        publish({ path: "root", title: "a", spa: true }),
        publish({ path: "link", title: "b", spa: true }),
        publish({ path: "cdn", title: "c", spa: true }),
        // The check is for a site that promised to be an app; a plain site stays as it was.
        publish({ path: "root", title: "d" }),
      ]);
      expect(script).toMatch(/\/assets\/app\.js.*base: '\.\/'/);
      expect(link).toMatch(/\/site\.css.*base: '\.\/'/);
      expect(cdn).toContain("Published");
      expect(plain).toContain("Published");
    });
  });

  it("gives the app the ZIP of a version, and keeps a new version from touching an old share", async () => {
    const p = await published();
    const shared = (await p.w.client.call("artifacts", "share", {
      artifactId: p.artifact.id,
      version: 1,
    })) as { url: string };
    await p.write({ "site/index.html": "version two" });
    await p.play("Ada", [
      publish({ path: "site", title: "Demo", artifactId: p.artifact.id }),
    ]);
    await until(() => list(p.w)[0]?.versions.length === 2);

    expect(
      await (await fetch(`${p.base}${shared.url}files/index.html`)).text(),
    ).toContain("hi");
    const v2 = await fetch(
      `${p.base}/artifacts/${p.artifact.id}/2/archive.zip`,
    );
    expect(v2.status).toBe(200);
    expect(
      new TextDecoder().decode(
        unzipSync(new Uint8Array(await v2.arrayBuffer()))["index.html"],
      ),
    ).toBe("version two");
    expect(
      (await fetch(`${p.base}/artifacts/${p.artifact.id}/3/archive.zip`))
        .status,
    ).toBe(404);
    expect((await fetch(`${p.base}/artifacts/nope/1/archive.zip`)).status).toBe(
      404,
    );
  });

  it("deletes an artifact with its files and its shares", async () => {
    const p = await published();
    const shared = (await p.w.client.call("artifacts", "share", {
      artifactId: p.artifact.id,
      version: 1,
    })) as { url: string };
    await p.w.client.call("artifacts", "delete", { artifactId: p.artifact.id });
    await until(() => list(p.w).length === 0);
    expect((await fetch(`${p.base}${shared.url}files/index.html`)).status).toBe(
      404,
    );
    await expect(
      readFile(
        join(p.w.host.dataDir, "artifacts", p.artifact.id, "1", "archive.zip"),
      ),
    ).rejects.toThrow();
    await expect(
      p.w.client.call("artifacts", "preview", {
        artifactId: p.artifact.id,
        version: 1,
      }),
    ).rejects.toThrow(/no such version/);
    await expect(
      p.w.client.call("artifacts", "delete", { artifactId: p.artifact.id }),
    ).rejects.toThrow(/no such artifact/);
  });
});
