import type {
  CloneView,
  FlowMachine,
  FlowState,
  MachineView,
  MethodNote,
  PlaceCapabilities,
  PlaceFailure,
  PlaceListing,
  PlaceRef,
  PlaceResolved,
  PlaceSearchResult,
  RecentPlace,
  RepoChoice,
  ReposResult,
} from "@eta/client-contracts";
import type { Locale } from "../../../config/types";
import type { WireClient } from "../../../connection/types";
import type { Translate as TranslateOf } from "../../../i18n/messages";
import type { manageMessages } from "../messages";
import {
  back,
  buildSuggestions,
  childDisplay,
  chooseMachine,
  chooseMethod,
  chooseNewParent,
  chooseRepo,
  clampActive,
  currentPage,
  machineOptions,
  manualRepoChoices,
  methodOptions,
  moveActive,
  openBrowse,
  openFlow,
  parentsOf,
  PLACE_PROBLEMS,
  repoName,
  repoOptions,
  setActive,
  setBusy,
  setError,
  setMachines,
  setQuery,
  setShowHidden,
} from "@eta/client-contracts";
import { machinesOf } from "../../../extensions/eager-lists";
import { callErrorText } from "../../kit/errors";

type Translate = TranslateOf<keyof (typeof manageMessages)["en"]>;

/** Where the flow ends: a directory on a machine, as that machine writes it. */
export interface PlaceChoice {
  machineId: string;
  path: string;
  display: string;
}

export interface FlowRow {
  key: string;
  label: string;
  note?: string;
  disabled: boolean;
  take: () => void;
}

const NONE: readonly never[] = [];

const NOTE_KEYS = {
  checking: "noteChecking",
  no_git: "noteNoGit",
  paste_only: "notePasteOnly",
  update: "noteUpdate",
  native: "noteNative",
} as const satisfies Record<MethodNote, string>;

const WAY_KEYS = {
  search: "waySearch",
  browse: "wayBrowse",
  github: "wayGithub",
  new: "wayNew",
} as const;

/** The words for a failure: `not_found` is `problemNotFound`. */
export const PROBLEM_KEYS = {
  offline: "problemOffline",
  timeout: "problemTimeout",
  unsupported: "problemUnsupported",
  not_found: "problemNotFound",
  denied: "problemDenied",
  not_directory: "problemNotDirectory",
  exists: "problemExists",
  invalid: "problemInvalid",
  not_absolute: "problemNotAbsolute",
  auth: "problemAuth",
  network: "problemNetwork",
  repo_not_found: "problemRepoNotFound",
  cancelled: "problemCancelled",
  no_git: "problemNoGit",
  gh_signed_out: "problemGhSignedOut",
  other: "problemOther",
} as const satisfies Record<PlaceFailure["code"], string>;

const flowMachines = (machines: readonly MachineView[]): FlowMachine[] =>
  machines
    .filter((m) => m.status !== "pending")
    .map(({ id, name, kind, status }) => ({ id, name, kind, status }));

/** A failure as the host said it: its `problem.code`, or what went wrong on the way. */
export function failureOf(error: unknown, locale: Locale): PlaceFailure {
  const problem = (
    error as {
      problem?: { code?: unknown; params?: { detail?: unknown } };
    } | null
  )?.problem;
  const code = PLACE_PROBLEMS.find((known) => known === problem?.code);
  if (code !== undefined) {
    const detail = problem?.params?.detail;
    return typeof detail === "string" ? { code, detail } : { code };
  }
  return {
    code: "other",
    detail: callErrorText(error, locale),
  };
}

const SETTLE_MS = 150;

interface Answer<T> {
  value: T | undefined;
  error: unknown;
  pending: boolean;
}

function newestAnswer<T>(changed: () => void) {
  let asked: { key: string; askable: boolean } | undefined;
  let answer: { key: string; value?: T; error?: unknown } = { key: "" };
  let round = 0;
  return {
    ask(key: string, question: (() => Promise<T>) | undefined): void {
      const askable = question !== undefined;
      if (asked?.key === key && asked.askable === askable) return;
      asked = { key, askable };
      const mine = (round += 1);
      question?.().then(
        (value) => {
          if (mine !== round) return;
          answer = { key, value };
          changed();
        },
        (error: unknown) => {
          if (mine !== round) return;
          answer = { key, error: error ?? new Error("failed") };
          changed();
        },
      );
    },
    read(): Answer<T> {
      const fresh = answer.key === asked?.key;
      return {
        value: fresh ? answer.value : undefined,
        error: fresh ? answer.error : undefined,
        pending: asked?.askable === true && !fresh,
      };
    },
    drop(): void {
      round += 1;
    },
  };
}

export type PlaceKey = "up" | "down" | "enter" | "escape" | "tab" | "left";

export function createPlaceFlow(options: {
  wire: WireClient;
  t: Translate;
  locale: () => Locale;
  onChoose: (choice: PlaceChoice) => void;
  changed: () => void;
  notify: (text: string) => void;
  lead?: () => FlowRow | undefined;
}) {
  const { wire, t, locale } = options;
  const call = <T>(action: string, args: unknown, timeoutMs = 25_000) => {
    try {
      return wire.call<T>("places", action, args, { timeoutMs });
    } catch (failure) {
      return Promise.reject<T>(failure);
    }
  };

  let disposed = false;
  let attempt = 0;
  let cloneId: string | undefined;
  let lastListed: PlaceListing | undefined;
  let machines = machinesOf(wire.store.getState());
  let state: FlowState = openFlow({ machines: flowMachines(machines) });
  let settled = currentPage(state).query.trim();
  let typed = settled;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const answered = () => refresh();
  const capabilities = newestAnswer<PlaceCapabilities>(answered);
  const search = newestAnswer<PlaceSearchResult>(answered);
  const listing = newestAnswer<PlaceListing>(answered);
  const repos = newestAnswer<ReposResult>(answered);

  const recentPlaces = (): readonly RecentPlace[] =>
    (wire.store.getState().targets.places?.sections.recent as
      | RecentPlace[]
      | undefined) ?? NONE;
  const clones = (): readonly CloneView[] =>
    (wire.store.getState().targets.places?.sections.clones as
      | CloneView[]
      | undefined) ?? NONE;
  const runningClone = () => clones().find((each) => each.id === cloneId);

  const machineIdNow = () => {
    const page = currentPage(state);
    return page.kind === "machine" ? undefined : page.machineId;
  };

  const searching = () => {
    const page = currentPage(state);
    return (
      machineIdNow() !== undefined &&
      settled !== "" &&
      (page.kind === "search" ||
        page.kind === "new-parent" ||
        page.kind === "clone-location")
    );
  };

  function settleQuery(): void {
    const query = currentPage(state).query.trim();
    if (query === typed) return;
    typed = query;
    clearTimeout(timer);
    timer = setTimeout(() => {
      settled = typed;
      refresh();
    }, SETTLE_MS);
  }

  function ask(): void {
    const page = currentPage(state);
    const machineId = machineIdNow();
    capabilities.ask(
      `caps\0${machineId ?? ""}`,
      machineId === undefined
        ? undefined
        : () => call("capabilities", { machineId }, 40_000),
    );
    search.ask(
      `search\0${machineId ?? ""}\0${searching() ? settled : ""}`,
      searching()
        ? () => call("search", { machineId, query: settled })
        : undefined,
    );
    const browsePath = page.kind === "browse" ? page.path : undefined;
    listing.ask(
      `list\0${machineId ?? ""}\0${page.kind === "browse" ? (browsePath ?? "~") : ""}`,
      page.kind === "browse"
        ? () =>
            call("list", {
              machineId,
              ...(browsePath === null || browsePath === undefined
                ? {}
                : { path: browsePath }),
            })
        : undefined,
    );
    repos.ask(
      `repos\0${machineId ?? ""}\0${page.kind === "github" ? settled : ""}`,
      page.kind === "github" && capabilities.read().value?.gh === "ready"
        ? () => call("repos", { machineId, query: settled }, 40_000)
        : undefined,
    );
    lastListed = listing.read().value ?? lastListed;
  }

  function followClone(): void {
    const clone = runningClone();
    if (clone === undefined || clone.status === "running") return;
    cloneId = undefined;
    if (clone.status === "done")
      options.onChoose({ machineId: clone.machineId, ...clone.target });
    else state = setError(state, clone.failure ?? { code: "other" });
  }

  function refresh(): void {
    if (disposed) return;
    const now = machinesOf(wire.store.getState());
    if (now !== machines) {
      machines = now;
      state = setMachines(state, flowMachines(machines));
    }
    settleQuery();
    ask();
    followClone();
    options.changed();
  }

  const update = (next: (now: FlowState) => FlowState) => {
    state = next(state);
    refresh();
  };

  const waitFor = <T>(
    started: () => Promise<T>,
    then: (value: T) => void,
    abandoned?: (value: T) => void,
    failedAfterLeave?: (error: string) => string,
  ) => {
    const mine = (attempt += 1);
    const current = () => !disposed && mine === attempt;
    update((now) => setBusy(now, true));
    started().then(
      (value) => {
        if (current()) then(value);
        else abandoned?.(value);
      },
      (error: unknown) => {
        if (current())
          update((now) => setError(now, failureOf(error, locale())));
        else if (failedAfterLeave !== undefined)
          options.notify(failedAfterLeave(problemOf(error)));
      },
    );
  };

  const cancelClone = (id: string) => {
    call("cancelClone", { cloneId: id }).catch((error: unknown) => {
      if (!disposed) update((now) => setError(now, failureOf(error, locale())));
      else options.notify(t("cloneNotCancelled", { error: problemOf(error) }));
    });
  };

  function problemOf(error: unknown): string {
    const failure = failureOf(error, locale());
    return t(PROBLEM_KEYS[failure.code], { detail: failure.detail ?? "" });
  }

  const open = (target: string, then?: (place: PlaceRef) => void) => {
    const machineId = machineIdNow();
    if (machineId === undefined) return;
    waitFor(
      () => call<PlaceResolved>("resolve", { machineId, path: target }),
      (found) => {
        if (!found.exists || !found.directory) {
          const code = found.exists ? "not_directory" : "not_found";
          update((now) => setError(now, { code }));
          return;
        }
        update((now) => setBusy(now, false));
        const place = { path: found.path, display: found.display };
        if (then !== undefined) then(place);
        else options.onChoose({ machineId, ...place });
      },
    );
  };

  const startClone = (repo: RepoChoice, parent: PlaceRef) => {
    const machineId = machineIdNow();
    if (machineId === undefined) return;
    waitFor(
      () =>
        call<{ clone: CloneView }>("clone", {
          machineId,
          url: repo.cloneUrl,
          ...(repo.protocol === undefined ? {} : { protocol: repo.protocol }),
          parent: parent.path,
        }),
      (started) => {
        cloneId = started.clone.id;
        refresh();
      },
      (started) => {
        if (!disposed) cancelClone(started.clone.id);
      },
      (error) => t("notCloned", { repo: repo.nameWithOwner, error }),
    );
  };

  const takeLocation = (place: PlaceRef) => {
    const machineId = machineIdNow();
    const page = currentPage(state);
    if (machineId === undefined) return;
    if (page.kind === "new-parent")
      update((now) => chooseNewParent(now, place));
    else if (page.kind === "clone-location") startClone(page.repo, place);
    else options.onChoose({ machineId, ...place });
  };

  const note = (value: MethodNote | undefined): string | undefined =>
    value === undefined ? undefined : t(NOTE_KEYS[value]);

  const pageRows = (): FlowRow[] => {
    const page = currentPage(state);
    const machineId = machineIdNow();
    const machine = machines.find((m) => m.id === machineId);
    const caps = capabilities.read().value;
    const flavor =
      caps?.flavor ?? (machine?.os === "win32" ? "win32" : "posix");
    const recent = recentPlaces().filter(
      (place) => place.machineId === machineId,
    );
    switch (page.kind) {
      case "machine":
        return machineOptions(state.machines, page.query).map(
          ({ machine: each, closed }) => ({
            key: each.id,
            label: each.name,
            ...(closed === undefined
              ? {}
              : { note: t(closed === "ssh" ? "closedSsh" : "closedOffline") }),
            disabled: closed !== undefined,
            take: () => update((now) => chooseMachine(now, each.id)),
          }),
        );
      case "method": {
        const needle = page.query.trim().toLowerCase();
        return methodOptions(caps)
          .map((option) => ({ option, label: t(WAY_KEYS[option.id]) }))
          .filter(({ label }) => label.toLowerCase().includes(needle))
          .map(({ option, label }) => {
            const why = note(option.note);
            return {
              key: option.id,
              label,
              ...(why === undefined ? {} : { note: why }),
              disabled: option.disabled,
              take: () =>
                update((now) => chooseMethod(now, page.machineId, option.id)),
            };
          });
      }
      case "search":
      case "new-parent":
      case "clone-location": {
        const parents: PlaceRef[] =
          caps === undefined
            ? []
            : page.kind === "clone-location"
              ? [caps.cloneParent]
              : page.kind === "new-parent"
                ? [{ path: caps.home, display: "~" }]
                : [];
        const name =
          page.kind === "clone-location"
            ? repoName(page.repo.nameWithOwner)
            : undefined;
        return buildSuggestions({
          query: page.query,
          flavor,
          os: machine?.os,
          recent:
            page.kind === "search"
              ? recent
              : [...parents, ...parentsOf(recent)],
          found:
            settled === page.query.trim()
              ? (search.read().value?.matches ?? [])
              : [],
        }).map((suggestion) => {
          if (suggestion.kind === "typed")
            return {
              key: `typed:${suggestion.path}`,
              label: t("openPath", { path: suggestion.path }),
              disabled: false,
              take: () =>
                open(
                  suggestion.path,
                  page.kind === "search" ? undefined : takeLocation,
                ),
            };
          const place = suggestion.place;
          const tags = [
            ...("git" in place && place.git === true ? [t("tagGit")] : []),
            ...("projectId" in place && place.projectId !== null
              ? [t("tagProject")]
              : []),
            ...(suggestion.kind === "recent" && page.kind === "search"
              ? [t("tagRecent")]
              : []),
          ];
          return {
            key: `${suggestion.kind}:${place.path}`,
            label:
              name === undefined
                ? place.display
                : childDisplay(place, name, flavor),
            ...(tags.length === 0 ? {} : { note: tags.join("  ") }),
            disabled: false,
            take: () =>
              takeLocation({ path: place.path, display: place.display }),
          };
        });
      }
      case "browse": {
        const at = listing.read().value;
        if (at === undefined) return [];
        const needle = page.query.trim().toLowerCase();
        return [
          {
            key: `here:${at.path}`,
            label: t("useDirectory"),
            note: at.display,
            disabled: false,
            take: () =>
              options.onChoose({
                machineId: page.machineId,
                path: at.path,
                display: at.display,
              }),
          },
          ...at.entries
            .filter(
              (entry) =>
                (page.showHidden || !entry.hidden) &&
                entry.name.toLowerCase().includes(needle),
            )
            .map((entry) => {
              const tags = [
                ...(entry.git ? [t("tagGit")] : []),
                ...(entry.projectId === null ? [] : [t("tagProject")]),
              ];
              return {
                key: entry.path,
                label: entry.name,
                ...(tags.length === 0 ? {} : { note: tags.join("  ") }),
                disabled: false,
                take: () =>
                  update((now) => openBrowse(now, page.machineId, entry.path)),
              };
            }),
        ];
      }
      case "github": {
        const answer = repos.read().value;
        const found = answer?.available === true ? answer.repos : [];
        return repoOptions(manualRepoChoices(page.query), found).map(
          (repo) => ({
            key: repo.id,
            label: repo.nameWithOwner,
            ...(repo.protocol === undefined
              ? repo.description === null
                ? {}
                : { note: repo.description }
              : { note: t("via", { protocol: repo.protocol.toUpperCase() }) }),
            disabled: false,
            take: () => update((now) => chooseRepo(now, repo)),
          }),
        );
      }
      case "new-name": {
        const name = page.query.trim();
        if (name === "") return [];
        return [
          {
            key: `new:${name}`,
            label: t("createDir", {
              path: childDisplay(page.parent, name, flavor),
            }),
            disabled: false,
            take: () =>
              waitFor(
                () =>
                  call<PlaceRef>("mkdir", {
                    machineId: page.machineId,
                    parent: page.parent.path,
                    name,
                  }),
                (made) => {
                  update((now) => setBusy(now, false));
                  options.onChoose({ machineId: page.machineId, ...made });
                },
                undefined,
                (error) => t("notCreated", { path: name, error }),
              ),
          },
        ];
      }
    }
  };

  const rows = (): FlowRow[] => {
    const first =
      state.pages.length === 1 && currentPage(state).query.trim() === ""
        ? options.lead?.()
        : undefined;
    return first === undefined ? pageRows() : [first, ...pageRows()];
  };

  const view = () => {
    const page = currentPage(state);
    const list = rows();
    const selectable = list.map((row) => !row.disabled);
    const active = clampActive(page.activeIndex, selectable);
    return { page, rows: list, selectable, active };
  };

  const key = (name: PlaceKey): boolean => {
    const { page, rows: list, selectable, active } = view();
    if (name === "up" || name === "down") {
      update((now) =>
        moveActive(
          setActive(now, active),
          selectable,
          name === "down" ? "next" : "previous",
        ),
      );
      return true;
    }
    if (name === "enter") {
      if (page.busy) return true;
      const row = list[active];
      if (row === undefined || row.disabled) return true;
      row.take();
      return true;
    }
    if (name === "tab") {
      if (page.kind === "browse")
        update((now) => setShowHidden(now, !page.showHidden));
      return true;
    }
    if (name === "left") {
      if (page.kind !== "browse" || page.query !== "") return true;
      const at = listing.read().value;
      const up = at === undefined ? lastListed?.path : at.parent?.path;
      if (up !== undefined)
        update((now) => openBrowse(now, page.machineId, up));
      return true;
    }
    if (cloneId !== undefined) {
      cancelClone(cloneId);
      return true;
    }
    if (page.busy) {
      attempt += 1;
      update((now) => setBusy(now, false));
      return true;
    }
    const previous = back(state);
    if (previous === null) return false;
    update(() => previous);
    return true;
  };

  const releases = [wire.subscribe("places"), wire.store.subscribe(refresh)];
  refresh();

  return {
    key,
    type: (value: string) => update((now) => setQuery(now, value)),
    point: (rowKey: string) => {
      const index = rows().findIndex((row) => row.key === rowKey);
      if (index >= 0) update((now) => setActive(now, index));
    },
    read: () => {
      const { page, rows: list, active } = view();
      const machineId = machineIdNow();
      const machine = machines.find((m) => m.id === machineId);
      const caps = capabilities.read();
      const listed = listing.read();
      const problem: PlaceFailure | null =
        page.error ??
        (page.kind === "browse" && listed.error !== undefined
          ? failureOf(listed.error, locale())
          : null) ??
        (page.kind === "method" && caps.error !== undefined
          ? failureOf(caps.error, locale())
          : null);
      return {
        page,
        machine,
        rows: list,
        cursor: list[active]?.key,
        listing:
          page.kind === "browse" ? (listed.value ?? lastListed) : undefined,
        loading:
          (page.kind === "browse" && listed.pending) ||
          (searching() && search.read().pending) ||
          (page.kind === "method" && caps.pending),
        problem,
        clone: runningClone(),
        flavor:
          caps.value?.flavor ?? (machine?.os === "win32" ? "win32" : "posix"),
      };
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      clearTimeout(timer);
      for (const answer of [capabilities, search, listing, repos])
        answer.drop();
      for (const release of releases) release();
    },
  };
}

export type PlaceFlow = ReturnType<typeof createPlaceFlow>;
export type FlowView = ReturnType<PlaceFlow["read"]>;
