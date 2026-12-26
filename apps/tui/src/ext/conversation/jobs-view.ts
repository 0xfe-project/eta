import type {
  ConversationWatchView,
  SessionTaskStopResult,
} from "@eta/client-contracts";
import type { LayerHandle, ShellContext } from "../../extensions/types";
import type { LayerView, Part } from "../../ui/components/layer-view";
import type { ListItem } from "../../ui/components/list";
import type { Screen } from "../kit/screens";
import type { Feed } from "./feed/store";
import type { BackgroundWork, RunningReply, Waiting } from "./model/activity";
import { matchesKey } from "@earendil-works/pi-tui";
import { Lines } from "../../ui/components/lines";
import { List } from "../../ui/components/list";
import { quietAtFirst } from "../../ui/components/loading";
import { decisionGuard } from "../../ui/decision-guard";
import { createHostCall } from "../kit/host-call";
import { screenLayer } from "../kit/screens";
import { controlMessages } from "./control-messages";
import { elapsed } from "./elapsed";
import { conversationList, conversationTitle } from "./facts";
import { feedFor } from "./feed/store";
import { activityOf } from "./model/activity";
import { Ticker } from "./ticker";

type Job = { key: string; conversationId: string } & (
  | { kind: "reply"; reply: RunningReply }
  | { kind: "wait"; wait: Waiting; watch: ConversationWatchView }
  | { kind: "task"; work: BackgroundWork }
);

const SEPARATOR = " · ";

function jobsOf(ctx: ShellContext, feed: Feed): Job[] {
  const state = feed.store.getState();
  const conversationId = feed.conversationId;
  const { running, waits, background } = activityOf(state, ctx.locale);
  return [
    ...running.map(
      (reply): Job => ({
        key: `${conversationId}:reply:${reply.rowId}`,
        conversationId,
        kind: "reply",
        reply,
      }),
    ),
    ...waits.map(
      (wait): Job => ({
        key: `${conversationId}:wait:${wait.id}`,
        conversationId,
        kind: "wait",
        wait,
        watch: state.watches.find((watch) => watch.id === wait.id)!,
      }),
    ),
    ...background.map(
      (work): Job => ({
        key: `${conversationId}:task:${work.agentId}:${work.task.id}`,
        conversationId,
        kind: "task",
        work,
      }),
    ),
  ];
}

export function jobsView(
  ctx: ShellContext,
  handle: LayerHandle,
  front: string | undefined,
): LayerView {
  const t = ctx.messages(controlMessages);
  const screens = screenLayer(ctx);
  const followed = new Map<string, { feed: Feed; release: () => void }>();
  let detailKey: string | undefined;

  const jobs = () =>
    [...followed.values()].flatMap(({ feed }) => jobsOf(ctx, feed));
  const lasting = (ms: number) => elapsed(ms, ctx.locale, "seconds");

  const nameOf = (job: Job) =>
    job.kind === "reply"
      ? job.reply.name
      : job.kind === "wait"
        ? job.wait.name
        : job.work.name;

  const summaryOf = (job: Job): string[] => {
    const now = Date.now();
    if (job.kind === "wait")
      return [
        t("jobWaits", { summary: job.wait.summary }),
        elapsed(now - job.wait.since, ctx.locale, "minutes"),
      ];
    if (job.kind === "task")
      return [
        job.work.task.name,
        lasting(now - job.work.task.startedAt),
        ...(job.work.task.detail === undefined ? [] : [job.work.task.detail]),
      ];
    const { state, since, doing } = job.reply;
    return [
      t(
        state === "waiting"
          ? "jobWaitingUser"
          : state === "stopping"
            ? "jobStopping"
            : "jobReplying",
      ),
      lasting(now - since),
      ...(doing === undefined ? [] : [doing]),
    ];
  };

  const items = (): ListItem[] =>
    [...followed.values()].flatMap(({ feed }) => {
      const own = jobsOf(ctx, feed).map((job) => ({
        key: job.key,
        label: nameOf(job),
        hint: summaryOf(job).join(SEPARATOR),
      }));
      if (front !== undefined || own.length === 0) return own;
      const heading = conversationTitle(
        ctx.wire.store.getState(),
        feed.conversationId,
      );
      return [{ heading }, ...own];
    });

  const loading = () =>
    [...followed.values()].some(({ feed }) => !feed.store.getState().loaded);

  function actionOf(job: Job) {
    if (job.kind === "reply")
      return {
        op: "conversations.stop",
        footer: t("stopReply"),
        run: async () => {
          await ctx.wire.call("conversations", "stop", {
            conversationId: job.conversationId,
            messageId: job.reply.rowId,
          });
          return undefined;
        },
      };
    if (job.kind === "wait")
      return {
        op: "conversations.cancelWatch",
        footer: t("cancelWait"),
        run: async () => {
          const { cancelled } = await ctx.wire.call<{ cancelled: boolean }>(
            "conversations",
            "cancelWatch",
            { conversationId: job.conversationId, watchId: job.wait.id },
          );
          return cancelled ? undefined : t("waitOver");
        },
      };
    const { sessionId, task } = job.work;
    if (sessionId === null) return undefined;
    return {
      op: "sessions.stopTask",
      footer: t("stopTask"),
      run: async () => {
        const result = await ctx.wire.call<SessionTaskStopResult>(
          "sessions",
          "stopTask",
          { session: sessionId, taskId: task.id },
        );
        return result.stopped
          ? undefined
          : t("notStopped", { reason: result.reason });
      },
    };
  }

  const linesOf = (job: Job): string[] => {
    const now = Date.now();
    const name = nameOf(job);
    if (job.kind === "reply")
      return [
        t("detailReply", { name }),
        t("detailFor", { time: lasting(now - job.reply.since) }),
        ...(job.reply.doing === undefined
          ? []
          : [t("detailDoing", { doing: job.reply.doing })]),
      ];
    if (job.kind === "wait")
      return [
        t("detailWait", { name, summary: job.wait.summary }),
        ...(job.watch.phaseLabel === null
          ? []
          : [t("detailPhase", { phase: job.watch.phaseLabel })]),
        t("detailFor", { time: lasting(now - job.wait.since) }),
        t("detailDeadline", { time: lasting(job.watch.deadlineAt - now) }),
      ];
    const { task } = job.work;
    return [
      t("detailTask", { name, task: task.name }),
      t("detailFor", { time: lasting(now - task.startedAt) }),
      ...(task.detail === undefined
        ? []
        : [t("detailProgress", { detail: task.detail })]),
    ];
  };

  const shown = () => {
    const open = jobs().find((job) => job.key === detailKey);
    if (open !== undefined) return linesOf(open).join("\n");
    return items()
      .map((item) => ("hint" in item ? item.hint : ""))
      .join("\n");
  };
  const ticker = new Ticker(shown, () => screens.view.redraw());
  const clock: Part = {
    takes: "nothing",
    render: () => {
      ticker.drew(shown(), jobs().length > 0);
      return [];
    },
    invalidate: () => {},
  };

  const waiting = quietAtFirst(ctx);
  const list = new List(ctx, {
    items,
    empty: () =>
      waiting(loading() ? t("jobsLoading") : undefined) ?? t("jobsEmpty"),
    onPick: (key) => screens.show(detailScreen(key)),
  });

  const listScreen: Screen = {
    title: () => t("jobsTitle"),
    footer: () => t("jobsFooter"),
    body: () => [list, clock],
    key: (data) => {
      if (matchesKey(data, "escape")) handle.close();
      else list.handleInput(data);
    },
  };

  const showList = () => {
    detailKey = undefined;
    screens.show(listScreen);
  };

  function detailScreen(key: string): Screen {
    detailKey = key;
    const call = createHostCall(
      () => ctx.locale,
      () => screens.view.redraw(),
      (error) => ctx.notify(t("notStopped", { reason: error }), "error"),
    );
    const found = () => jobs().find((job) => job.key === key);
    const action = () => {
      const job = found();
      return job === undefined ? undefined : actionOf(job);
    };
    const text = new Lines(() => {
      const job = found();
      if (job === undefined) return "";
      const offered = action();
      const refused =
        offered !== undefined && !ctx.wire.can(offered.op)
          ? [ctx.styles.warning(t("upgradeToStop"))]
          : [];
      return [...linesOf(job), ...refused].join("\n");
    });
    return {
      title: () => t("jobsTitle"),
      footer: () => {
        const offered = action();
        return offered !== undefined && ctx.wire.can(offered.op)
          ? offered.footer
          : t("detailBack");
      },
      body: () => [text, clock],
      failure: () => call.error,
      key: (data) => {
        if (matchesKey(data, "escape")) {
          call.leave();
          return showList();
        }
        const offered = action();
        if (
          matchesKey(data, "x") &&
          offered !== undefined &&
          ctx.wire.can(offered.op) &&
          decisionGuard(ctx.tui).takes()
        )
          call.run(offered.run, (refusal) => {
            if (refusal === undefined) return;
            if (call.left) ctx.notify(refusal, "warning");
            else call.setError(refusal);
          });
      },
    };
  }

  const changed = () => {
    if (detailKey !== undefined && !jobs().some((job) => job.key === detailKey))
      showList();
    else screens.view.redraw();
  };

  const follow = () => {
    const wanted =
      front === undefined
        ? conversationList(ctx.wire.store.getState())
            .filter((conversation) => !conversation.archived)
            .map((conversation) => conversation.id)
        : [front];
    for (const [id, held] of followed) {
      if (wanted.includes(id)) continue;
      followed.delete(id);
      held.release();
    }
    for (const id of wanted) {
      if (followed.has(id)) continue;
      const feed = feedFor(ctx.wire, id);
      const detach = feed.attach();
      const stop = feed.store.subscribe(changed);
      followed.set(id, {
        feed,
        release: () => {
          stop();
          detach();
        },
      });
    }
  };

  follow();
  screens.show(listScreen);
  screens.view.own(
    ctx.wire.store.subscribe(() => {
      follow();
      changed();
    }),
  );
  screens.view.own(() => {
    ticker.stop();
    for (const held of followed.values()) held.release();
    followed.clear();
  });
  return screens.view;
}
