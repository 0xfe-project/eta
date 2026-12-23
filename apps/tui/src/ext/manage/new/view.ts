import type {
  ConversationSummary,
  PlaceFailure,
  PlaceResolved,
  ProjectView,
} from "@eta/client-contracts";
import type { WireState } from "../../../connection/types";
import type { LayerHandle, ShellContext } from "../../../extensions/types";
import type { ListItem } from "../../../ui/components/list";
import type { Written } from "../../conversation/composer/undelivered";
import type { MemberPick } from "../member-pick";
import type { FlowRow, FlowView } from "./place-flow";
import {
  getKeybindings,
  matchesKey,
  sliceByColumn,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import {
  agentsOf,
  machinesOf,
  projectsOf,
} from "../../../extensions/eager-lists";
import { hostHas } from "../../../extensions/host-ops";
import { LayerView } from "../../../ui/components/layer-view";
import { Lines } from "../../../ui/components/lines";
import { List } from "../../../ui/components/list";
import { quietAtFirst } from "../../../ui/components/loading";
import { Spinner } from "../../../ui/components/spinner";
import { decisionGuard } from "../../../ui/decision-guard";
import { queueFirstMessage } from "../../conversation/composer/first-message";
import { CONVERSATION_VIEW } from "../../conversation/kind";
import { ordinaryAgents } from "../../kit/captain";
import { callErrorText } from "../../kit/errors";
import { primaryMachine, startableProjects } from "../facts";
import {
  chooseSteward,
  initialPick,
  keepMembers,
  toggleMember,
} from "../member-pick";
import { manageMessages } from "../messages";
import { createPlaceFlow, failureOf, PROBLEM_KEYS } from "./place-flow";
import { QueryBox } from "./query-box";

type Place =
  | { kind: "project"; projectId: string }
  | { kind: "directory"; machineId: string; path: string };

const COMMAND = "new";
const NO_STEWARD_LINE = "\0none";

function startableAt(
  state: WireState,
  machineId: string,
  path: string,
): ProjectView | undefined {
  return startableProjects(state).find(
    (project) => project.path === path && project.machineId === machineId,
  );
}

function workspaceAt(
  state: WireState,
  machineId: string,
  path: string,
): boolean {
  return projectsOf(state).some(
    (project) =>
      project.path === path &&
      project.kind !== "project" &&
      project.machineId === machineId,
  );
}

class NotStartable extends Error {}

function keepEnd(text: string, width: number): string {
  const over = visibleWidth(text) - width;
  return over <= 0 ? text : `…${sliceByColumn(text, over + 1, width - 1)}`;
}

export function newConversationView(
  ctx: ShellContext,
  handle: LayerHandle,
  startPath: string | undefined,
  message?: Written,
): LayerView {
  const t = ctx.messages(manageMessages);
  const { wire } = ctx;
  const problemText = (failure: PlaceFailure) =>
    t(PROBLEM_KEYS[failure.code], { detail: failure.detail ?? "" });
  const agents = () => ordinaryAgents(agentsOf(wire.store.getState()));

  let closed = false;
  let step: "where" | "who" = "where";
  let place: Place | undefined;
  let pick: MemberPick = { checked: [], steward: null };
  let starting = false;
  let checkingPath = false;
  let startError: string | undefined;
  let madeProject: { machineId: string; path: string; id: string } | undefined;
  let redraw = () => {};

  const whoHeading = new Lines(() => ctx.styles.bold(t("whoHeading")));
  const createWhoList = () =>
    new List(ctx, {
      items: () => [
        ...agents().map(
          (agent): ListItem => ({
            key: agent.id,
            label: `${pick.checked.includes(agent.id) ? "[x]" : "[ ]"} ${agent.name}`,
            hint: pick.steward === agent.id ? t("stewardTag") : undefined,
          }),
        ),
        {
          key: NO_STEWARD_LINE,
          label: `${t("noSteward")}${pick.steward === null ? t("current") : ""}`,
        },
      ],
      empty: () => "",
      onPick: () => {},
    });
  let whoList: List = createWhoList();

  const start = (chosen: Place, members: MemberPick) => {
    if (starting) return;
    starting = true;
    startError = undefined;
    redraw();
    const run = async () => {
      let projectId: string;
      const listed =
        chosen.kind === "directory"
          ? startableAt(wire.store.getState(), chosen.machineId, chosen.path)
          : undefined;
      if (chosen.kind === "project") projectId = chosen.projectId;
      else if (listed !== undefined) projectId = listed.id;
      else if (
        madeProject?.path === chosen.path &&
        madeProject.machineId === chosen.machineId
      )
        projectId = madeProject.id;
      else {
        if (workspaceAt(wire.store.getState(), chosen.machineId, chosen.path))
          throw new NotStartable();
        if (!hostHas(ctx, "projects.create", COMMAND)) return;
        const { project } = await wire.call<{ project: ProjectView }>(
          "projects",
          "create",
          { path: chosen.path, machineId: chosen.machineId },
        );
        if (project.kind !== "project") throw new NotStartable();
        madeProject = {
          machineId: chosen.machineId,
          path: chosen.path,
          id: project.id,
        };
        projectId = project.id;
        if (closed) return;
      }
      if (!hostHas(ctx, "conversations.create", COMMAND)) return;
      const { conversation } = await wire.call<{
        conversation: ConversationSummary;
      }>("conversations", "create", {
        projectId,
        agentIds: members.checked,
        stewardId: members.steward,
      });
      if (chosen.kind === "directory" && wire.can("places.remember"))
        void wire
          .call("places", "remember", {
            machineId: chosen.machineId,
            path: chosen.path,
          })
          .catch(() => undefined);
      if (!closed) {
        if (message) queueFirstMessage(wire, conversation.id, message);
        handle.close();
        ctx.openTab({ kind: CONVERSATION_VIEW, id: conversation.id });
      }
      ctx.notify(t("created", { name: conversation.name }), "info");
    };
    const failed = (error: unknown) => {
      const text =
        error instanceof NotStartable
          ? t("agentWorkspace")
          : callErrorText(error, ctx.locale);
      if (closed) ctx.notify(text, "error");
      else startError = text;
    };
    run()
      .catch(failed)
      .finally(() => {
        starting = false;
        redraw();
      });
  };

  const choose = (chosen: Place) => {
    if (
      chosen.kind === "directory" &&
      workspaceAt(wire.store.getState(), chosen.machineId, chosen.path)
    ) {
      startError = t("agentWorkspace");
      redraw();
      return;
    }
    const ids = agents().map((agent) => agent.id);
    const only = ids.length === 1 ? ids[0] : undefined;
    place = chosen;
    if (only !== undefined) {
      start(chosen, { checked: [only], steward: only });
      return;
    }
    pick = initialPick(ids);
    startError = undefined;
    step = "who";
    decisionGuard(ctx.tui).stepped();
    whoList = createWhoList();
    redraw();
  };

  const chooseDirectory = (machineId: string, path: string) => {
    const project = startableAt(wire.store.getState(), machineId, path);
    choose(
      project === undefined
        ? { kind: "directory", machineId, path }
        : { kind: "project", projectId: project.id },
    );
  };

  const onlyProject = (): FlowRow | undefined => {
    if (message === undefined) return undefined;
    const [only, ...others] = startableProjects(wire.store.getState());
    if (only === undefined || others.length > 0) return undefined;
    return {
      key: "only-project",
      label: t("startIn", { name: only.name }),
      note: only.path,
      disabled: false,
      take: () => choose({ kind: "project", projectId: only.id }),
    };
  };

  const carried = new Lines((width) =>
    message === undefined
      ? []
      : ctx.styles.muted(
          truncateToWidth(
            t("willSend", { text: message.text.trim().split("\n", 1)[0]! }),
            width,
            "…",
          ),
        ),
  );

  const flow = createPlaceFlow({
    lead: onlyProject,
    locale: () => ctx.locale,
    wire,
    t,
    onChoose: (choice) => chooseDirectory(choice.machineId, choice.path),
    changed: () => redraw(),
    notify: (text) => ctx.notify(text, "error"),
  });

  const searching = quietAtFirst(ctx);
  const emptyText = (now: FlowView) => {
    const loading = searching(now.loading ? t("loading") : undefined);
    if (loading !== undefined) return loading;
    const { page } = now;
    if (page.kind === "github") return t("emptyGithub");
    if (page.kind === "new-name") return t("emptyNewName");
    if (page.kind === "browse") return t("emptyBrowse");
    return t(page.query.trim() !== "" ? "emptyNoMatch" : "emptySearch");
  };

  const trail = (now: FlowView): string => {
    const { page, machine } = now;
    const prompt = (() => {
      switch (page.kind) {
        case "machine":
          return t("promptMachine");
        case "method":
          return t("promptMethod");
        case "search":
          return t("promptSearch");
        case "browse":
          return t("promptBrowse");
        case "github":
          return t("promptGithub");
        case "clone-location":
          return t("promptCloneLocation", { repo: page.repo.nameWithOwner });
        case "new-parent":
          return t("promptNewParent");
        case "new-name":
          return t("promptNewName", { path: page.parent.display });
      }
    })();
    return page.kind === "machine" || machine === undefined
      ? prompt
      : `${machine.name} › ${prompt}`;
  };

  const rowList = new List(ctx, {
    items: () =>
      flow.read().rows.map(
        (row): ListItem => ({
          key: row.key,
          label: row.label,
          ...(row.disabled
            ? { disabled: true, reason: row.note }
            : { hint: row.note }),
        }),
      ),
    empty: () => emptyText(flow.read()),
    onPick: () => {},
    cursor: {
      key: () => flow.read().cursor,
      moved: (key) => flow.point(key),
    },
  });

  const box = new QueryBox(ctx.styles, {
    query: () => flow.read().page.query,
    typed: (value) => flow.type(value),
    idle: () => !starting && !flow.read().page.busy,
  });

  const header = new Lines((width) => {
    const now = flow.read();
    const lines = [ctx.styles.bold(keepEnd(trail(now), width))];
    if (now.listing !== undefined) {
      const crumbs = now.listing.crumbs
        .map((crumb) => crumb.name)
        .join(now.flavor === "win32" ? "\\" : "/")
        .replace(/^\/\//, "/");
      const hidden =
        now.page.kind === "browse" && now.page.showHidden
          ? `  (${t("hiddenShown")})`
          : "";
      lines.push(ctx.styles.muted(keepEnd(`${crumbs}${hidden}`, width)));
    }
    return lines;
  });

  const clone = new Lines(() => {
    const now = flow.read().clone;
    if (now === undefined) return [];
    const progress =
      now.progress === null
        ? ""
        : `${now.progress.phase} ${now.progress.percent ?? ""}%`;
    return [
      ctx.styles.muted(t("cloning", { path: now.target.display, progress })),
    ];
  });
  const problem = new Lines(() => {
    const found = flow.read().problem;
    return found === null ? [] : ctx.styles.error(problemText(found));
  });
  const failure = new Lines(() =>
    startError === undefined ? [] : ctx.styles.error(startError),
  );
  const waiting = new Spinner(ctx, () => {
    if (starting) return t("starting");
    const now = flow.read();
    return checkingPath || (now.page.busy && now.clone === undefined)
      ? t("checking")
      : undefined;
  });

  const whoKey = (data: string) => {
    if (matchesKey(data, "escape")) {
      step = "where";
      startError = undefined;
      return;
    }
    const marked = whoList.selectedKey;
    const ids = agents().map((agent) => agent.id);
    const agent = ids.find((id) => id === marked);
    const guard = decisionGuard(ctx.tui);
    if (matchesKey(data, "space")) {
      guard.claim();
      pick =
        agent === undefined
          ? chooseSteward(pick, null)
          : toggleMember(pick, ids, agent);
    } else if (data === "s") {
      guard.claim();
      pick = chooseSteward(pick, agent ?? null);
    } else if (matchesKey(data, "enter")) {
      if (place === undefined || !guard.takes()) return;
      if (pick.checked.length === 0) startError = t("needMember");
      else start(place, pick);
    } else whoList.handleInput(data);
  };

  const pageKey = (data: string, keys: ReturnType<typeof getKeybindings>) => {
    if (keys.matches(data, "tui.select.up")) flow.key("up");
    else if (keys.matches(data, "tui.select.down")) flow.key("down");
    else if (matchesKey(data, "enter")) flow.key("enter");
    else if (matchesKey(data, "tab")) flow.key("tab");
    else {
      if (matchesKey(data, "left")) flow.key("left");
      decisionGuard(ctx.tui).claim();
      box.handleInput(data);
    }
  };

  const whereKey = (data: string) => {
    const keys = getKeybindings();
    const busy = flow.read().page.busy;
    if (matchesKey(data, "escape")) {
      if (!flow.key("escape")) handle.close();
    } else if (busy) decisionGuard(ctx.tui).unheard(data);
    else pageKey(data, keys);
  };

  const view: LayerView = new LayerView(ctx, {
    title: () => t("newTitle"),
    footer: () => {
      if (starting) return t("closeFooter");
      if (step === "who") return t("whoFooter");
      const { page } = flow.read();
      if (page.busy) return t("cancelFooter");
      return t(page.kind === "browse" ? "browseFlowFooter" : "flowFooter");
    },
    body: () =>
      step === "who"
        ? [carried, whoHeading, whoList, waiting, failure]
        : [carried, header, box, rowList, clone, problem, waiting, failure],
    onKey: (data) => {
      if (starting) {
        if (matchesKey(data, "escape")) handle.close();
        else decisionGuard(ctx.tui).unheard(data);
      } else if (step === "who") whoKey(data);
      else whereKey(data);
      redraw();
    },
  });
  redraw = () => view.redraw();

  view.own(() => {
    closed = true;
    flow.dispose();
    waiting.dispose();
  });
  for (const target of ["projects", "machines"])
    view.own(wire.subscribe(target));
  view.own(
    wire.store.subscribe(() => {
      pick = keepMembers(
        pick,
        agents().map((agent) => agent.id),
      );
      redraw();
    }),
  );

  const typed = startPath?.trim();
  if (
    typed !== undefined &&
    typed !== "" &&
    hostHas(ctx, "places.resolve", COMMAND)
  ) {
    const primary = primaryMachine(wire.store.getState())?.id;
    checkingPath = true;
    wire
      .call<PlaceResolved>("places", "resolve", {
        path: typed,
        ...(primary === undefined ? {} : { machineId: primary }),
      })
      .then(
        (found) => {
          checkingPath = false;
          if (closed) return;
          if (!found.exists) startError = problemText({ code: "not_found" });
          else if (!found.directory)
            startError = problemText({ code: "not_directory" });
          else
            chooseDirectory(
              primary ?? machinesOf(wire.store.getState())[0]?.id ?? "",
              found.path,
            );
          redraw();
        },
        (error: unknown) => {
          checkingPath = false;
          if (closed) return;
          startError = problemText(failureOf(error, ctx.locale));
          redraw();
        },
      );
  }
  return view;
}
