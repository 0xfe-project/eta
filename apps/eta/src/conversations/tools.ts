/**
 * The tools an agent has because it is in a conversation: reaching the other members,
 * looking at the room it is in, looking at the images the user attached, handing the user a
 * file, and managing non-blocking background waits (`wait_for`). They are registered on each
 * (agent x conversation) session when it opens (`sessionTools`), so they know which
 * conversation and which agent they speak for without being told.
 */
import type { KernelTool } from "@eta/core";
import type { ToolResult } from "@eta/harness";
import type { RoutineCards } from "../routines/cards";
import type {
  ConversationWatchOutcome,
  ConversationWatchService,
} from "../watches/conversation";
import type { WatchRecord } from "../watches/store";
import type { Engine } from "./engine";
import { defineTool, text, toKernelTool, toolError } from "@eta/harness";
import { Type } from "typebox";
import {
  routineExecutionSchema,
  routineScheduleSchema,
  routineTriggerSchema,
} from "../routines/cards";
import {
  conversationWatchSchema,
  watchToolParameters,
} from "../watches/schema";

export function conversationTools(
  engine: Engine,
  conversationId: string,
  agentId: string,
): KernelTool[] {
  const mention = defineTool({
    name: "mention",
    description:
      "Say something to other members of this conversation and wake them. Name them as they are " +
      "named in the conversation. They see your message and answer in the conversation; you do not " +
      "wait for them. A thread has a limited number of wake-ups, so mention only when someone else " +
      "has to act or know.",
    parameters: Type.Object({
      agents: Type.Array(Type.String(), {
        minItems: 1,
        description: "The names of the members to wake",
      }),
      message: Type.String({
        description: "What you want them to do or to know",
      }),
    }),
    execute(args) {
      const result = engine.mention({
        conversationId,
        agentId,
        names: args.agents,
        text: args.message,
      });
      return result.ok ? text(result.text) : toolError(result.text);
    },
  });

  const info = defineTool({
    name: "conversation_info",
    description:
      "Who is in this conversation and the project directory it works in. For settled project decisions, use memory_read or memory_search.",
    parameters: Type.Object({}),
    execute() {
      return text(engine.describe(conversationId, agentId));
    },
  });

  const history = defineTool({
    name: "history",
    description:
      "Read full messages from this conversation, newest page first. Use beforeSeq to read older messages.",
    parameters: Type.Object({
      beforeSeq: Type.Optional(Type.Integer({ minimum: 1 })),
      limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200 })),
    }),
    execute(args) {
      try {
        return text(
          engine.history(conversationId, agentId, args.beforeSeq, args.limit),
        );
      } catch (error) {
        return toolError(
          error instanceof Error ? error.message : String(error),
        );
      }
    },
  });

  const readImage = defineTool({
    name: "read_image",
    description:
      "Look at an image the user attached in this conversation. Name it by the attachment id or by " +
      "the path you were told for it. Only this conversation's attachments can be read; the answer " +
      "is the image itself, or an error when your model does not support images.",
    parameters: Type.Object({
      file: Type.String({ description: "The attachment id or its path" }),
    }),
    async execute(args) {
      try {
        const image = await engine.image(conversationId, agentId, args.file);
        return {
          content: [
            {
              type: "image" as const,
              data: image.dataBase64,
              mimeType: image.mime,
            },
          ],
          details: undefined,
        };
      } catch (error) {
        return toolError(
          error instanceof Error ? error.message : String(error),
        );
      }
    },
  });

  const sendFile = defineTool({
    name: "send_file",
    description:
      "Hand a file to the user. It appears in this conversation as a message from you: an image is " +
      "shown as a picture, a supported video can be played, and any other file can be saved. When this turn was started by a message from a " +
      "chat app, the file is also sent back to where that message came from (the server channel when it " +
      "was written in one, else the sender's direct chat), and nowhere else; " +
      "for any other turn it stays in the conversation, and the result says so. The path is " +
      "absolute, or relative to the project directory. Any file on the machine eta runs on that " +
      "eta can read can be sent; directories and empty files are refused. At most 20 MB. How the chat app " +
      "shows the file, as a picture or as a file, depends on the platform, the type and the size. " +
      "It reads files on the machine eta " +
      "runs on, so a session on another machine cannot use it. The caption is a short text shown " +
      "with the file.",
    parameters: Type.Object({
      path: Type.String({ description: "The file to send" }),
      caption: Type.Optional(
        Type.String({ description: "A short text to show with the file" }),
      ),
    }),
    async execute(args) {
      try {
        return text(
          await engine.sendFile({
            conversationId,
            agentId,
            path: args.path,
            caption: args.caption ?? "",
          }),
        );
      } catch (error) {
        return toolError(
          error instanceof Error ? error.message : String(error),
        );
      }
    },
  });

  const watches = engine.watches();
  const routineCards = engine.routineCards();
  const base: KernelTool[] = [
    toKernelTool(mention, () => undefined),
    toKernelTool(info, () => undefined),
    toKernelTool(history, () => undefined),
    toKernelTool(readImage, () => undefined),
    toKernelTool(sendFile, () => undefined),
  ];
  if (engine.canCoordinateGroup(conversationId, agentId)) {
    const coordinateGroup = defineTool({
      name: "coordinate_group",
      description:
        "Coordinate asynchronously with another group, or reply to an open inbound cross-group request in this group. " +
        "To start a request: pass `request` (and `group`, plus optional `agent` and `context`). Depending on host settings, " +
        "the host routes it either directly to the target group's steward (or named member) or through global Captain. " +
        "To answer or decline an open inbound steward-mode request targeting this group: pass `replyTo` (the ticket id) " +
        'and `message` (plus optional `status`: "resolved" | "declined" and `wakeRequester`). ' +
        "Call `conversation_info` to see other groups and open tickets. Never use this for teammates already in this group (use `mention`).",
      parameters: Type.Object({
        group: Type.Optional(
          Type.String({
            description:
              "Target group id, name, or unique project name when initiating an outbound request.",
          }),
        ),
        agent: Type.Optional(
          Type.String({
            description:
              "Optional member id or name in the target group (defaults to its steward or sole member).",
          }),
        ),
        request: Type.Optional(
          Type.String({
            minLength: 1,
            description:
              "What you need the other group (or Captain) to answer, investigate, or coordinate.",
          }),
        ),
        context: Type.Optional(
          Type.String({
            description:
              "Optional concise background context, constraints, or relevant paths/links.",
          }),
        ),
        replyTo: Type.Optional(
          Type.String({
            description:
              "Open inbound steward-mode coordination request id to resolve or decline.",
          }),
        ),
        message: Type.Optional(
          Type.String({
            minLength: 1,
            description:
              "Your answer or reason when settling an inbound request with `replyTo`.",
          }),
        ),
        status: Type.Optional(
          Type.Union([Type.Literal("resolved"), Type.Literal("declined")], {
            description:
              "When replying with `replyTo`: resolved (default) or declined.",
          }),
        ),
        wakeRequester: Type.Optional(
          Type.Boolean({
            description:
              "When replying with `replyTo`: wake the requester in its group (default true).",
          }),
        ),
      }),
      async execute(args) {
        const result = await engine.coordinateGroup({
          conversationId,
          agentId,
          group: args.group,
          agent: args.agent,
          request: args.request,
          context: args.context,
          replyTo: args.replyTo,
          message: args.message,
          status: args.status,
          wakeRequester: args.wakeRequester,
        });
        return result.ok ? text(result.text) : toolError(result.text);
      },
    });
    base.push(toKernelTool(coordinateGroup, () => undefined));
  }
  return [
    ...base,
    ...(watches === undefined
      ? []
      : conversationWatchTools(watches, conversationId, agentId)),
    ...(routineCards === undefined
      ? []
      : conversationRoutineDraftTools(routineCards, conversationId, agentId)),
  ];
}

function conversationRoutineDraftTools(
  cards: RoutineCards,
  conversationId: string,
  agentId: string,
): KernelTool[] {
  const draft = defineTool({
    name: "draft_routine",
    label: "draft_routine",
    description:
      "Propose a recurring or event-triggered Automation (routine) in this conversation. " +
      "Nothing is created yet: Gate 1-3 validation and dry-run run immediately (returning any script " +
      "or trigger errors so you can repair them and call again), then a confirmation card appears " +
      "in the timeline with a Dry-Run preview and Confirm / Edit / Discard controls. " +
      "In a group chat, `conversationId` defaults to this group so finished reports deliver here; " +
      "pass `conversationId: null` for a global Automation that reports to Captain's chat. " +
      "Do not wait for confirmation: end your turn after drafting.",
    parameters: Type.Object({
      name: Type.String({ description: "A short name for the automation" }),
      brief: Type.String({
        description: "What each run is asked to do and report",
      }),
      conversationId: Type.Optional(
        Type.Union([
          Type.String({
            description:
              "Group conversation id for scoped report delivery (defaults to this group; pass null for global / Captain DM).",
          }),
          Type.Null(),
        ]),
      ),
      schedule: Type.Optional(
        Type.Union([routineScheduleSchema, Type.Null()], {
          description:
            "Cron/clock schedule in timezone's wall clock, or null/omitted for trigger-only automations.",
        }),
      ),
      trigger: Type.Optional(Type.Union([routineTriggerSchema, Type.Null()])),
      execution: Type.Optional(
        Type.Union([routineExecutionSchema, Type.Null()]),
      ),
      timezone: Type.String({
        description: "An IANA timezone such as Asia/Shanghai or UTC",
      }),
    }),
    async execute(args) {
      try {
        const row = await cards.draft({
          conversationId,
          agentId,
          draft: {
            name: args.name,
            brief: args.brief,
            ...(args.conversationId === undefined
              ? {}
              : { conversationId: args.conversationId }),
            schedule: args.schedule ?? null,
            ...(args.trigger === undefined ? {} : { trigger: args.trigger }),
            ...(args.execution === undefined
              ? {}
              : { execution: args.execution }),
            timezone: args.timezone,
          },
        });
        return text(
          `Drafted routine "${String(row.data.name ?? args.name)}" (draftId: ${row.id}). It is waiting for the user to confirm, edit, or discard on its card.`,
          { messageId: row.id, draftId: row.id },
        );
      } catch (error) {
        return toolError(
          error instanceof Error ? error.message : String(error),
        );
      }
    },
  });

  const editDraft = defineTool({
    name: "edit_draft_routine",
    label: "edit_draft_routine",
    description:
      "Update an existing pending routine draft in this conversation in-place before the user confirms it. " +
      "Only the fields you pass change, and Gate 1-3 validation re-runs before updating the card. " +
      "Omit `draftId` when there is only one pending routine draft in this conversation.",
    parameters: Type.Object({
      draftId: Type.Optional(
        Type.String({
          description:
            "Message ID of the pending routine draft to edit. Omit when only one is pending here.",
        }),
      ),
      name: Type.Optional(Type.String()),
      brief: Type.Optional(Type.String()),
      conversationId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
      schedule: Type.Optional(Type.Union([routineScheduleSchema, Type.Null()])),
      trigger: Type.Optional(Type.Union([routineTriggerSchema, Type.Null()])),
      execution: Type.Optional(
        Type.Union([routineExecutionSchema, Type.Null()]),
      ),
      timezone: Type.Optional(Type.String()),
    }),
    async execute(args) {
      try {
        let messageId = args.draftId?.trim();
        if (!messageId) {
          const pending = cards
            .pending()
            .filter((d) => d.conversationId === conversationId);
          if (pending.length === 0) {
            return toolError("no pending routine draft in this conversation");
          }
          if (pending.length > 1) {
            const choices = pending
              .map(
                (d) =>
                  `- ${d.id}: "${String((d.data as { name?: unknown }).name ?? "")}"`,
              )
              .join("\n");
            return toolError(
              `Multiple pending routine drafts exist in this conversation; specify \`draftId\` to choose one:\n${choices}`,
            );
          }
          messageId = pending[0]!.id;
        }
        const { draftId: _draftId, ...edits } = args;
        const row = await cards.editDraft({
          conversationId,
          messageId,
          edits,
        });
        return text(
          `Updated routine draft "${String(row.data.name ?? "")}" (draftId: ${row.id}).`,
          { messageId: row.id, draftId: row.id },
        );
      } catch (error) {
        return toolError(
          error instanceof Error ? error.message : String(error),
        );
      }
    },
  });

  const none = (): undefined => undefined;
  return [
    toKernelTool(draft, none),
    toKernelTool(editDraft, none),
  ] as KernelTool[];
}

function conversationWatchTools(
  watches: ConversationWatchService,
  conversationId: string,
  agentId: string,
): KernelTool[] {
  const wait = defineTool({
    name: "wait_for",
    label: "wait_for",
    description: conversationWaitForDescription(),
    parameters: watchToolParameters(
      {
        summary: Type.String({
          description:
            'In a line, what you wait for ("in 20 minutes, check staging", "CI of PR #1536", "task #42 done")',
        }),
        url: Type.Optional(
          Type.String({
            description:
              "Optional http(s) URL to link from the wait card (auto-derived for GitHub PR CI watches)",
          }),
        ),
        dedupeKey: Type.Optional(
          Type.String({
            description:
              'Optional key (e.g. "pr:1536"). Creating a watch with the same key atomically replaces your previous active watch with that key in this conversation.',
          }),
        ),
        notifyOnTimeout: Type.Optional(
          Type.Boolean({
            description:
              "Whether to wake you if the watch times out. Defaults to false (silent timeout).",
          }),
        ),
      },
      conversationWatchSchema,
    ),
    prepareArguments: (args) => normalizeConversationWaitArgs(args),
    async execute(args, { call }) {
      try {
        const outcome = await watches.create(
          {
            conversationId,
            agentId,
            summary: args.summary,
            watch: args.watch,
            url: args.url,
            dedupeKey: args.dedupeKey,
            notifyOnTimeout: args.notifyOnTimeout,
          },
          call.signal,
        );
        return conversationWaitResult(outcome);
      } catch (error) {
        return toolError(
          error instanceof Error ? error.message : String(error),
        );
      }
    },
  });

  const list = defineTool({
    name: "list_watches",
    label: "list_watches",
    description:
      "List your external watches in this conversation (active watches by default, or pass includeEnded: true to include recent ended watches).",
    parameters: Type.Object({
      includeEnded: Type.Optional(
        Type.Boolean({
          description:
            "Include recently woken, timed-out, failed, or cancelled watches",
        }),
      ),
    }),
    execute(args) {
      try {
        const items = watches.list(
          conversationId,
          agentId,
          args.includeEnded === true,
        );
        if (items.length === 0) {
          return text(
            args.includeEnded === true
              ? "You have no watches in this conversation."
              : "You have no active watches in this conversation.",
            { watches: [] },
          );
        }
        return text(items.map(formatWatchLine).join("\n"), {
          watches: items.map((watch) => ({
            id: watch.id,
            status: watch.status,
            mode: watch.mode,
            summary: watch.summary,
            dedupeKey: watch.dedupeKey,
            currentState: watch.currentState,
            phaseLabel: watch.phaseLabel,
            notifyOnTimeout: watch.notifyOnTimeout,
            nextCheckAt: watch.nextCheckAt,
            expiresAt: watch.expiresAt,
            finishedAt: watch.finishedAt,
          })),
        });
      } catch (error) {
        return toolError(
          error instanceof Error ? error.message : String(error),
        );
      }
    },
  });

  const cancel = defineTool({
    name: "cancel_watch",
    label: "cancel_watch",
    description:
      "Cancel one of your active external watches in this conversation (by watchId or dedupeKey), or all of them (all: true). Use when the user asks to stop watching or when a watch is no longer needed.",
    parameters: Type.Object({
      watchId: Type.Optional(
        Type.String({
          description: "The watch id (or unique 8+ character prefix) to cancel",
        }),
      ),
      dedupeKey: Type.Optional(
        Type.String({
          description: "Cancel your active watch matching this dedupeKey",
        }),
      ),
      all: Type.Optional(
        Type.Boolean({
          description: "Cancel all of your active watches in this conversation",
        }),
      ),
      reason: Type.Optional(
        Type.String({
          description: "Optional short reason for cancelling",
        }),
      ),
    }),
    execute(args) {
      try {
        const res = watches.cancel(conversationId, agentId, args);
        if (res.error !== undefined) return toolError(res.error);
        if (res.cancelled.length === 0) {
          return text("No active watches matched to cancel.", {
            cancelledIds: [],
          });
        }
        const names = res.cancelled
          .map((w) => `${w.id} ("${w.summary}")`)
          .join(", ");
        return text(`Cancelled ${res.cancelled.length} watch(es): ${names}.`, {
          cancelledIds: res.cancelled.map((w) => w.id),
        });
      } catch (error) {
        return toolError(
          error instanceof Error ? error.message : String(error),
        );
      }
    },
  });

  const none = (): undefined => undefined;
  return [
    toKernelTool(wait, none),
    toKernelTool(list, none),
    toKernelTool(cancel, none),
  ] as KernelTool[];
}

function normalizeConversationWaitArgs(args: unknown): unknown {
  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    return args;
  }
  const top = { ...(args as Record<string, unknown>) };
  if (typeof top.watch === "string") {
    try {
      top.watch = JSON.parse(top.watch) as unknown;
    } catch {
      return top;
    }
  }
  if (
    typeof top.watch === "object" &&
    top.watch !== null &&
    !Array.isArray(top.watch)
  ) {
    const watch = { ...(top.watch as Record<string, unknown>) };
    let changed = false;
    if (watch.kind === "timer" && watch.mode === undefined) {
      watch.mode = "timer";
      changed = true;
    }
    if (watch.dedupeKey !== undefined) {
      if (top.dedupeKey === undefined) top.dedupeKey = watch.dedupeKey;
      delete watch.dedupeKey;
      changed = true;
    }
    if (watch.notifyOnTimeout !== undefined) {
      if (top.notifyOnTimeout === undefined)
        top.notifyOnTimeout = watch.notifyOnTimeout;
      delete watch.notifyOnTimeout;
      changed = true;
    }
    if (watch.url !== undefined && top.url === undefined) {
      top.url = watch.url;
      delete watch.url;
      changed = true;
    }
    if (changed) top.watch = watch;
  }
  return top;
}

function formatWatchLine(watch: WatchRecord): string {
  const key = watch.dedupeKey === null ? "" : ` [${watch.dedupeKey}]`;
  const phase = watch.phaseLabel === null ? "" : ` (${watch.phaseLabel})`;
  const timing =
    watch.status === "active"
      ? `expires ${new Date(watch.expiresAt).toISOString()}`
      : `ended ${new Date(watch.finishedAt ?? watch.updatedAt).toISOString()}`;
  return `- ${watch.id}${key}: [${watch.status}] "${watch.summary}" · state="${watch.currentState}"${phase} · ${timing}`;
}

function conversationWaitForDescription(): string {
  return (
    "Start a one-shot, non-blocking background wait in this conversation across three general " +
    "wait primitives: elapsed or wall-clock time (`timer` with `delaySeconds` or `wakeAt`), " +
    "external state polling (`declarative` or `esm` over GitHub PRs and HTTP endpoints), or " +
    "internal Eta events (`event` on `task_status` or `reply`). Unlike tasks, calling `wait_for` " +
    "returns immediately so you can finish your reply and the conversation continues normally.\n\n" +
    "`wait_for` vs `draft_routine`: use `wait_for` for a one-shot non-blocking wait that wakes " +
    "you back in this conversation; use `draft_routine` for recurring scheduled or persistent " +
    "trigger-driven Automations.\n\n" +
    "When a condition wakes, ONLY you are woken privately in this conversation with your `handoff` and " +
    "`lastResult`. Timeouts expire silently by default (`notifyOnTimeout: false`; timers always wake when due). " +
    "Consecutive probe failures also trip silently. Group chats cap watches at 5 active (default TTL 2h, max 24h); " +
    "Captain chats cap watches at 10 active (default TTL 6h, max 72h). Pass `dedupeKey` (such as " +
    '`"pr:1536"`) to replace your previous active watch for the same target. Use `list_watches` and ' +
    "`cancel_watch` to inspect or stop active watches (when a user says to stop watching).\n\n" +
    "Three wait primitives (`watch.mode`):\n" +
    '1. Time (`timer`): `{ mode: "timer", kind?: "timer", delaySeconds?, wakeAt?, handoff? }` — one-shot delay or wall-clock wake-up; pass exactly one of positive `delaySeconds` or future `wakeAt` (epoch-ms or ISO-8601).\n' +
    "2. External state polling (`declarative` / `esm`):\n" +
    '   - `declarative`: `{ mode: "declarative", probe: { adapter: "github_pr", repo, number } | { adapter: "http", url }, initial, states, handoff?, timeoutMs?, maxProbeFailures? }` (each state carries its own `intervalMs`, at least 15000; the watch itself has none).\n' +
    '   - `esm`: `{ mode: "esm", script, initial, states, vars?, handoff?, timeoutMs?, maxProbeFailures? }` (`eta:watch` provides `github.pr` and `http.get`).\n' +
    '3. Internal events (`event`): `{ mode: "event", condition: { kind: "task_status", task, status: "done"|"in_review"|"blocked"|"ended" } | { kind: "reply", from? }, handoff?, timeoutMs? }`.\n\n' +
    "In a machine, `initial` must name one of the states and must not be a state with `wake: true`; and a state with " +
    "`wake: true` must be reachable from `initial` through `on` (every `to` must name a state), or the watch could only time out. " +
    "The schema cannot check the sizes either (a script of 65536 bytes of UTF-8, a handoff of 4000 characters, a label of 200, `vars` of 16 KiB), " +
    "that a probe `url` or a script parses, or that an event's `task` and `from` exist: the validator refuses those. " +
    "Send the watch as an object, never as a JSON string."
  );
}

function conversationWaitResult(outcome: ConversationWatchOutcome): ToolResult {
  switch (outcome.kind) {
    case "invalid":
      return toolError(
        [
          "The watch was not kept. Fix it and call wait_for again:",
          ...outcome.dryRun.errors.map(
            (issue) => `- ${issue.path || "(the watch)"}: ${issue.message}`,
          ),
        ].join("\n"),
      );
    case "ready": {
      const { dryRun } = outcome;
      const { decision, warnings } = dryRun;
      const seen =
        "result" in dryRun
          ? dryRun.result.data
          : Object.hasOwn(dryRun, "extract")
            ? dryRun.extract
            : dryRun.vars;
      return text(
        [
          `Nothing to wait for: the first check already reached "${decision.state}"${decision.phaseLabel === null ? "" : ` (${decision.phaseLabel})`}, a state that wakes. Carry on with it.`,
          decision.moves.length === 0
            ? undefined
            : `Moves: ${decision.moves.map((move) => `${move.from} → ${move.to}`).join(", ")}`,
          `What it saw:\n${JSON.stringify(seen, null, 2)}`,
          warnings.length === 0
            ? undefined
            : `Warnings: ${warnings.join("; ")}`,
        ]
          .filter((part) => part !== undefined)
          .join("\n\n"),
        { watching: false, state: decision.state },
      );
    }
    case "timer_invalid":
    case "event_invalid":
      return toolError(
        [
          "The watch was not kept. Fix it and call wait_for again:",
          ...outcome.errors.map(
            (issue) => `- ${issue.path || "(the watch)"}: ${issue.message}`,
          ),
        ].join("\n"),
      );
    case "event_ready":
      return text(
        [
          `Nothing to wait for: it already happened (${outcome.check.label}). Carry on with it.`,
          `What it saw:\n${JSON.stringify(outcome.check.seen, null, 2)}`,
        ].join("\n\n"),
        { watching: false, met: true },
      );
    case "limit_exceeded":
      return toolError(
        `This conversation already has the maximum ${outcome.limit} active watches. Cancel one with cancel_watch or pass a matching dedupeKey to replace an existing watch.`,
      );
    case "watching": {
      const { watch, replaced, warnings } = outcome;
      const where =
        watch.mode === "timer"
          ? `timer due at ${new Date(watch.nextCheckAt).toISOString()}`
          : watch.mode === "event"
            ? `${watch.phaseLabel ?? "waiting"}; wakes you when it happens, expires ${new Date(watch.expiresAt).toISOString()}`
            : `state "${watch.currentState}"${watch.phaseLabel === null ? "" : ` (${watch.phaseLabel})`}; next check ${new Date(watch.nextCheckAt).toISOString()}, expires ${new Date(watch.expiresAt).toISOString()}`;
      return text(
        [
          `Watching "${watch.summary}" in the background (id: ${watch.id}${watch.dedupeKey ? `, dedupeKey: ${watch.dedupeKey}` : ""}): ${where}.`,
          replaced === undefined
            ? undefined
            : `Replaced previous active watch ${replaced.id} ("${replaced.summary}").`,
          "This wait is non-blocking: finish your reply now; the conversation carries on normally and only you will be woken if it triggers.",
          warnings.length === 0
            ? undefined
            : `Warnings: ${warnings.join("; ")}`,
        ]
          .filter((part) => part !== undefined)
          .join("\n\n"),
        {
          watching: true,
          watchId: watch.id,
          state: watch.currentState,
          dedupeKey: watch.dedupeKey,
          replacedWatchId: replaced?.id ?? null,
          expiresAt: watch.expiresAt,
          notifyOnTimeout: watch.notifyOnTimeout,
        },
      );
    }
  }
}
