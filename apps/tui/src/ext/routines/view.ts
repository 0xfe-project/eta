import type {
  CaptainResults,
  RoutinesPausedReason,
  RoutinesStatus,
  RoutineSummary,
  RunView,
} from "@eta/client-contracts";
import type { LayerHandle, ShellContext } from "../../extensions/types";
import type { ListItem } from "../../ui/components/list";
import { matchesKey } from "@earendil-works/pi-tui";
import { LayerView } from "../../ui/components/layer-view";
import { Lines } from "../../ui/components/lines";
import { List } from "../../ui/components/list";
import { Spinner } from "../../ui/components/spinner";
import { decisionGuard } from "../../ui/decision-guard";
import { oneLine } from "../../ui/text-width";
import { CONVERSATION_VIEW } from "../conversation/kind";
import { createHostCall } from "../kit/host-call";
import { reading } from "../kit/reading";
import { targetSource } from "../kit/wire-sources";
import {
  failuresFirst,
  hasFailed,
  lastFinished,
  resultText,
  scheduleText,
  timeText,
} from "./format";
import { routinesMessages } from "./messages";

const PAUSED = {
  no_model: "noModel",
  supervisor_off: "supervisorOff",
  no_captain: "noCaptain",
} as const satisfies Record<RoutinesPausedReason, string>;

export function routinesView(
  ctx: ShellContext,
  handle: LayerHandle,
): LayerView {
  const t = ctx.messages(routinesMessages);
  const { wire } = ctx;
  const listSource = targetSource(wire, "routines");

  const routines = () =>
    failuresFirst(
      (listSource.get()?.sections.list as RoutineSummary[] | undefined) ?? [],
    );
  const runsOf = (id: string) =>
    wire.store.getState().targets[`routines.${id}`]?.sections.runs as
      | RunView[]
      | undefined;

  let redraw = () => {};
  let acting = "";
  const call = createHostCall(
    () => ctx.locale,
    () => redraw(),
    (error) => ctx.notify(t("lateFailure", { name: acting, error }), "error"),
  );

  const list = new List(ctx, {
    items: () =>
      routines().map((routine): ListItem => {
        const last = routine.runs[0];
        return {
          key: routine.id,
          label: routine.name,
          hint: scheduleText(routine, t),
          tag: hasFailed(routine)
            ? t("failed")
            : !routine.enabled
              ? t("off")
              : last === undefined
                ? undefined
                : resultText(last.status, t),
        };
      }),
    empty: () => t("empty"),
    onPick: () => {},
  });

  const chosen = () => {
    const key = list.selectedKey;
    return routines().find((routine) => routine.id === key);
  };

  const reasonOf = (routine: RoutineSummary): string | undefined => {
    const last = lastFinished(routine);
    const run =
      last === undefined
        ? undefined
        : runsOf(routine.id)?.find((entry) => entry.id === last.id);
    return run?.error ?? routine.trigger?.lastError ?? undefined;
  };

  const marked = new Map<string, string>();
  const markSeen = () => {
    const routine = chosen();
    if (routine === undefined) return;
    const failure = `${lastFinished(routine)?.id}:${routine.unseenFailures}`;
    if (
      routine.unseenFailures === 0 ||
      marked.get(routine.id) === failure ||
      reasonOf(routine) === undefined ||
      !wire.store.getState().ops.includes("routines.seen")
    )
      return;
    marked.set(routine.id, failure);
    ctx.reportFailure(
      wire
        .call("routines", "seen", { routineId: routine.id })
        .catch((error: unknown) => {
          marked.delete(routine.id);
          throw error;
        }),
    );
  };

  let detail: { id: string; release: () => void } | undefined;
  const followChosen = () => {
    const id = chosen()?.id;
    if (id !== detail?.id) {
      detail?.release();
      detail =
        id === undefined
          ? undefined
          : {
              id,
              release: targetSource(wire, `routines.${id}`).subscribe(() => {
                markSeen();
                redraw();
              }),
            };
    }
    markSeen();
  };

  const about = new Lines(() => {
    const routine = chosen();
    if (routine === undefined) return [];
    const last = routine.runs[0];
    const reason = reasonOf(routine);
    const next =
      routine.nextRunAt === null
        ? t(routine.enabled ? "noNext" : "paused")
        : t("nextLine", { time: timeText(routine.nextRunAt) });
    return [
      " ",
      ...(hasFailed(routine) && reason !== undefined
        ? [ctx.styles.error(t("reasonLine", { reason: oneLine(reason) }))]
        : []),
      t("scheduleLine", {
        schedule: oneLine(scheduleText(routine, t)),
        zone: oneLine(routine.timezone),
      }),
      next,
      last === undefined
        ? t("never")
        : t("lastLine", {
            result: resultText(last.status, t),
            time: timeText(last.startedAt),
          }),
      ...(last?.title ? [t("reportLine", { title: oneLine(last.title) })] : []),
    ].join("\n");
  });

  const status = () =>
    listSource.get()?.sections.status as RoutinesStatus | undefined;
  const pausedNote = new Lines(() => {
    const reason = status()?.reason;
    if (!reason) return [];
    return ctx.styles.muted(
      Object.hasOwn(PAUSED, reason) ? t(PAUSED[reason]) : reason,
    );
  });
  const webNote = new Lines(() => ctx.styles.muted(t("web")));
  const waiting = reading(ctx, ["routines"], () =>
    listSource.get() === undefined ? t("loading") : undefined,
  );
  const spinner = new Spinner(
    ctx,
    () => waiting() ?? (call.busy ? t("working") : undefined),
  );
  const failure = new Lines(() =>
    call.error === undefined ? [] : ctx.styles.error(call.error),
  );

  const act = <T>(
    name: string,
    task: () => Promise<T>,
    done: (value: T) => void,
  ) => {
    if (call.run(task, done)) acting = oneLine(name);
  };

  const runNow = () => {
    const routine = chosen();
    if (routine === undefined) return;
    act(
      routine.name,
      () => wire.call("routines", "run", { routineId: routine.id }),
      () => ctx.notify(t("started", { name: oneLine(routine.name) })),
    );
  };

  const toggle = () => {
    const routine = chosen();
    if (routine === undefined) return;
    const enabled = !routine.enabled;
    act(
      routine.name,
      () => wire.call("routines", "update", { routineId: routine.id, enabled }),
      () =>
        ctx.notify(
          t(enabled ? "switchedOn" : "switchedOff", {
            name: oneLine(routine.name),
          }),
        ),
    );
  };

  const show = (conversationId: string) => {
    handle.close();
    ctx.openTab({ kind: CONVERSATION_VIEW, id: conversationId });
  };

  const open = () => {
    const routine = chosen();
    if (routine === undefined) return;
    if (routine.conversationId) {
      show(routine.conversationId);
      return;
    }
    if (!wire.store.getState().ops.includes("captain.direct")) {
      call.setError(t("tooOld"));
      return;
    }
    act(
      routine.name,
      () => wire.call<CaptainResults["direct"]>("captain", "direct", {}),
      ({ conversationId }) => {
        if (!call.left) show(conversationId);
      },
    );
  };

  const onKey = (data: string) => {
    if (matchesKey(data, "escape")) {
      handle.close();
      return;
    }
    const guard = decisionGuard(ctx.tui);
    if (matchesKey(data, "r")) {
      if (call.busy) guard.decline();
      else if (guard.takes()) runNow();
    } else if (matchesKey(data, "e")) {
      guard.claim();
      toggle();
    } else if (matchesKey(data, "o") || matchesKey(data, "enter")) {
      guard.claim();
      open();
    } else list.handleInput(data);
    followChosen();
    redraw();
  };

  const view: LayerView = new LayerView(ctx, {
    title: () => t("title"),
    footer: () => t("footer"),
    body: () => [pausedNote, list, about, webNote, spinner, failure],
    onKey,
  });
  redraw = () => view.redraw();
  view.own(() => {
    call.leave();
    detail?.release();
    spinner.dispose();
  });
  view.watch(listSource, followChosen);
  followChosen();
  return view;
}
