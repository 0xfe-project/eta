import type { TaskActor } from "@eta/client-contracts";
import type { KernelTool } from "@eta/core";
import type { DirectoryTool } from "../machines/uploads";
/**
 * Artifacts from a session: `publish_artifact`, and the read-only `search_artifacts` and
 * `read_artifact` (`reading.ts` says what each session may see).
 *
 * The directory is read where the session runs, relative to its working directory: from this
 * machine's disk for a session here; for a session on another machine the daemon there reads it
 * and sends the files with the call (`machines/uploads.ts`), and nothing is read here. What
 * is packed is judged by the service (`kinds/site.ts`) and stored as a new version. A version published
 * for a task goes on the task's timeline and into its cards.
 *
 * A task's session is held in a key, not in a conversation (`session-owner.ts`), so what it
 * publishes is for its task, and comes from the conversation the task is in, if it is in one.
 */
import type { SessionHooks } from "../session-hooks";
import type { TaskBoard } from "../tasks/board";
import type { SiteLimits } from "./files";
import type { ArtifactService } from "./service";
import { defineTool, text, toKernelTool, toolError } from "@eta/harness";
import { artifactSelectionProblem } from "@eta/places";
import { Type } from "typebox";
import { ReceivedDirectories } from "../machines/uploads";
import { ownerOf } from "../session-owner";
import { ArtifactError, collectFiles, DOCUMENT_FILE, SITE_TREE } from "./files";
import {
  conversationOfTask,
  readArtifact,
  scopeOf,
  SEARCH_LIMIT,
  SEARCH_LIMIT_MAX,
  searchArtifacts,
  searchLine,
  taskInScope,
} from "./reading";

/**
 * What a call brings besides its arguments: for a session on another machine, the files of the
 * directory it names, read there and sent by the daemon (`machines/uploads.ts`). Without them the
 * directory is read here, from the session's own directory.
 */
interface Context {
  received?: ReceivedDirectories;
}

const contextOf = (toolContext: unknown): Context =>
  toolContext instanceof ReceivedDirectories ? { received: toolContext } : {};

const parameters = () =>
  Type.Object({
    file: Type.Optional(
      Type.String({
        description:
          "One ready-to-view file below your working directory (e.g. report.md, mockup.html, or a screenshot). No siblings are included. Use file OR path.",
      }),
    ),
    path: Type.Optional(
      Type.String({
        description:
          "A dedicated delivery directory below your working directory containing only the chosen bundle and its necessary resources. Defaults to a site with index.html.",
      }),
    ),
    entry: Type.Optional(
      Type.String({
        description:
          "For a document bundle, the document's relative path within path (e.g. report.md). Leave out for a site or a single file.",
      }),
    ),
    title: Type.String({ description: "Stable title of this deliverable" }),
    spa: Type.Optional(
      Type.Boolean({
        description:
          "This is a single-page app with path routes: a navigation to an address with no file gets index.html (a missing .js, .css or image is still a 404). Off by default",
      }),
    ),
    artifactId: Type.Optional(
      Type.String({
        description:
          "The artifact to add a version to: its id, which publishing returns, or the exact " +
          "title of one you published in this conversation or for this task",
      }),
    ),
    taskId: Type.Optional(
      Type.String({
        description:
          "The task this is for, by number (12 or #12) or id: it goes on the task's timeline and into its card. A task's own session need not say: it defaults to that task",
      }),
    ),
  });

const searchParameters = () =>
  Type.Object({
    query: Type.Optional(
      Type.String({
        description:
          "Words to find in titles and in the newest version's text, ignoring case. Leave it out to list the newest artifacts",
      }),
    ),
    task: Type.Optional(
      Type.String({
        description:
          "Only the artifacts of this task: its number (12 or #12) or id",
      }),
    ),
    limit: Type.Optional(
      Type.Integer({
        description: `How many to return: ${SEARCH_LIMIT} by default, at most ${SEARCH_LIMIT_MAX}`,
        minimum: 1,
      }),
    ),
  });

const readParameters = () =>
  Type.Object({
    artifactId: Type.String({
      description: "The artifact: its id, or its exact title",
    }),
    version: Type.Optional(
      Type.Integer({
        description: "Which version; the newest by default",
        minimum: 1,
      }),
    ),
    path: Type.Optional(
      Type.String({
        description:
          "The file in the version, as listed in the result's header; its entry page (usually index.html) by default",
      }),
    ),
    offset: Type.Optional(
      Type.Integer({
        description: "The first line to read, from 1; 1 by default",
        minimum: 1,
      }),
    ),
    limit: Type.Optional(
      Type.Integer({
        description: "How many lines to read; 400 by default",
        minimum: 1,
      }),
    ),
  });

export function artifactSessionTools(deps: {
  artifacts: ArtifactService;
  board: TaskBoard;
  limits: SiteLimits;
  /** The task a run is an attempt at, for a session held in a run's key. */
  taskOfRun: (runId: string) => string | undefined;
  /** The active run of `taskId` that this session (`sessionId`) / agent (`agentId`) is working on. */
  workingRunOf?: (
    taskId: string,
    agentId: string,
    sessionId: string,
  ) => string | undefined;
  /**
   * Where a session runs, when that is not the machine eta runs on: the session's machine and
   * eta's, by name. Absent, or `undefined` for a session, is this machine.
   */
  placeOf?: (
    sessionId: string,
  ) => { machine: string; host: string } | undefined;
  /** Captain sees every artifact. */
  isCaptain: (agentId: string) => boolean;
  /** An agent's name, for who published what. */
  agentName: (agentId: string) => string | undefined;
}): NonNullable<SessionHooks["sessionTools"]> {
  return ({ meta }) => {
    const { agentId, conversationId } = meta;
    if (agentId === undefined || conversationId === undefined) return [];
    const actor: TaskActor = { kind: "agent", agentId };
    const owner = ownerOf(conversationId, deps.taskOfRun)!;
    const ownId = owner.kind === "task" ? owner.taskId : undefined;
    const audience = (): string | null => {
      if (owner.kind === "conversation") return owner.conversationId;
      if (owner.kind === "routine") return null;
      const own = ownId === undefined ? undefined : deps.board.find(ownId);
      if (own === undefined)
        throw new ArtifactError("the task no longer exists");
      return own.conversationId;
    };

    const publish = defineTool<Context, ReturnType<typeof parameters>>({
      name: "publish_artifact",
      label: "publish_artifact",
      description:
        "Hand off a ready-to-view design, prototype or report as a private artifact now, even " +
        "when there is no task. Choose file for one document or path for a staged bundle. " +
        "Do not include credentials, private data, caches, or unrelated files. A stable title " +
        "from the same publisher for the same task (or group without a task) adds a version, " +
        "not another card. To rename it, use its returned artifactId. The preview " +
        "runs in a sandbox: it can use scripts, but it cannot reach the host's API, cookies or " +
        "anything else of the user's. localStorage, cookies, IndexedDB and Service Workers are " +
        "not available, and there is no backend: only GET requests for the published files.\n\n" +
        "Building for it: the site is served under a path of its own, so use relative asset " +
        "paths. For a Vite project set `base: './'`, run `vite build` yourself and publish " +
        "`dist`. Route with the hash, or set `spa: true` for path routes; with `spa` a root path " +
        "such as `/assets/app.js` in index.html is refused, and the router needs " +
        '`basename={new URL(".", document.baseURI).pathname}`.\n\n' +
        "The user sees the artifact as a card beside your reply, so the reply should not repeat " +
        "it. Say what it is in a line, then only what it does not carry: what failed, what to " +
        "watch for, what needs a decision.",
      parameters: parameters(),
      async execute(args, run) {
        try {
          const problem = artifactSelectionProblem(args);
          if (problem !== undefined) return toolError(problem);
          const parameter = args.file === undefined ? "path" : "file";
          const received = run.context.received?.get(parameter);
          // A session on another machine has its directory sent by the daemon there. One that
          // was not sent is not read here instead: a path of another machine's names nothing
          // here, or, worse, a directory of the same name here that is not the session's.
          const away =
            received === undefined ? deps.placeOf?.(meta.id) : undefined;
          if (away !== undefined)
            throw new ArtifactError(
              `You run on ${away.machine}, another machine than the one eta runs on ` +
                `(${away.host}), and eta there did not send the directory: it is older than ` +
                `eta on ${away.host}. Upgrade eta on ${away.machine} to publish from there.`,
            );
          const task =
            args.taskId === undefined
              ? undefined
              : deps.board.find(args.taskId);
          if (args.taskId !== undefined && task === undefined)
            throw new ArtifactError(`no such task: ${args.taskId}`);
          const where =
            received === undefined ? audience() : received.conversationId;
          if (
            task !== undefined &&
            task.id !== ownId &&
            (where === null || conversationOfTask(task) !== where)
          )
            throw new ArtifactError(`no such task: ${args.taskId}`);
          const files =
            received?.files ??
            (await collectFiles(
              meta.cwd,
              args.file ?? args.path!,
              {
                ...deps.limits,
                ...(parameter === "file" ? DOCUMENT_FILE : SITE_TREE),
              },
              run.call.signal,
            ));
          if (
            args.file !== undefined &&
            (files.length !== 1 ||
              files[0]?.name !== args.file.split(/[\\/]/).pop())
          )
            throw new ArtifactError(
              "the selected file did not arrive from your machine",
            );
          // `entry` names an archive member, not a second disk read. Accept Windows separators.
          const entry =
            args.file === undefined
              ? args.entry?.replaceAll("\\", "/")
              : files[0]!.name;
          const { artifact, version } = await deps.artifacts.publish({
            title: args.title,
            files,
            kind: entry === undefined ? "site" : "document",
            options: entry ?? (args.spa ? { fallback: "index.html" } : {}),
            artifactId: args.artifactId,
            taskId: task?.id ?? ownId,
            conversationId: where,
            routineRun: owner.kind === "routine" ? owner.runId : undefined,
            publisherAgentId: agentId,
          });
          if (artifact.taskId !== null) {
            const publishRunId =
              ownId !== undefined && artifact.taskId === ownId
                ? deps.workingRunOf?.(ownId, agentId, meta.id)
                : undefined;
            deps.board.artifactPublished(
              artifact.taskId,
              {
                artifactId: artifact.id,
                title: artifact.title,
                version: version.number,
              },
              actor,
              publishRunId === undefined ? undefined : { runId: publishRunId },
            );
          }
          return text(
            `Published "${artifact.title}" as artifact ${artifact.id}, version ${version.number} ` +
              `(${version.files} files). The user can preview, share and download it. To revise ` +
              `it, publish again with artifactId "${artifact.id}".`,
            {
              artifactId: artifact.id,
              title: artifact.title,
              version: version.number,
              files: version.files,
            },
          );
        } catch (error) {
          if (error instanceof ArtifactError) return toolError(error.message);
          throw error;
        }
      },
    });

    // Who the session is decides what it sees, read at each call: a task can move.
    const scope = () =>
      scopeOf(conversationId, agentId, {
        isCaptain: deps.isCaptain,
        findTask: (id) => deps.board.find(id),
        taskOfRun: deps.taskOfRun,
      });
    const reading = {
      artifacts: deps.artifacts,
      findTask: (id: string) => deps.board.find(id),
      agentName: deps.agentName,
    };

    const search = defineTool<Context, ReturnType<typeof searchParameters>>({
      name: "search_artifacts",
      label: "search_artifacts",
      description:
        "Find published artifacts you can see: those of this conversation and of the tasks in " +
        "it (a task's session sees the conversation its task is in). `query` matches titles and " +
        "the text of the newest version's files (HTML without its tags), ignoring case; without " +
        "it, the newest artifacts are listed. Each line gives the id, title, newest version, " +
        "when it was updated, who published it, its task and the matching text. Read one with " +
        "read_artifact.",
      parameters: searchParameters(),
      async execute(args) {
        try {
          const where = scope();
          let taskId: string | undefined;
          if (args.task !== undefined) {
            const task = deps.board.find(args.task);
            // A task out of scope is not there either: its number says nothing.
            if (task === undefined || !taskInScope(task, where))
              throw new ArtifactError(`no such task: ${args.task}`);
            taskId = task.id;
          }
          const limit = Math.min(
            SEARCH_LIMIT_MAX,
            Math.max(1, Math.floor(args.limit ?? SEARCH_LIMIT)),
          );
          const hits = await searchArtifacts(reading, where, {
            query: args.query,
            taskId,
            limit,
          });
          if (hits.length === 0)
            return text(
              args.query === undefined || args.query.trim() === ""
                ? "No artifacts."
                : `No artifact matches "${args.query}".`,
              { count: 0 },
            );
          return text(hits.map(searchLine).join("\n"), {
            count: hits.length,
          });
        } catch (error) {
          if (error instanceof ArtifactError) return toolError(error.message);
          throw error;
        }
      },
    });

    const read = defineTool<Context, ReturnType<typeof readParameters>>({
      name: "read_artifact",
      label: "read_artifact",
      description:
        "Read a file of a published artifact you can see (search_artifacts finds them). The " +
        "result starts with the artifact's title, version, publisher, task and its files. A " +
        "text file comes as its source with line numbers (HTML as HTML), `limit` lines from " +
        "`offset`; an image comes as an image you can look at; other files only say their size.",
      parameters: readParameters(),
      async execute(args) {
        try {
          return await readArtifact(reading, scope(), args);
        } catch (error) {
          if (error instanceof ArtifactError) return toolError(error.message);
          throw error;
        }
      },
    });

    return [
      {
        ...toKernelTool(publish, contextOf),
        // Read where the session runs: a daemon reads it and sends the files (`uploads.ts`).
        uploadAudience: audience,
        directories: [
          { name: "path", ...deps.limits, ...SITE_TREE },
          { name: "file", ...deps.limits, ...DOCUMENT_FILE, files: 1 },
        ],
      } satisfies DirectoryTool,
      toKernelTool(search, contextOf),
      toKernelTool(read, contextOf),
    ] as KernelTool[];
  };
}
