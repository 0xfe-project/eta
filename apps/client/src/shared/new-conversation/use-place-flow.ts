import type {
  CloneView,
  FlowPage,
  MachineView,
  PlaceFailure,
  PlaceListing,
  PlaceMatch,
  PlaceRef,
  PlacesAction,
  PlacesArgs,
  PlacesResults,
  RecentPlace,
  RepoChoice,
} from "@eta/client-contracts";
import type { ChoiceRow, DirectoryTarget } from "./place-choices";
import {
  childDisplay,
  clampActive,
  cloneRepo,
  currentPage,
  isGitRemote,
  isOpenablePath,
  managedGroupDisplayPath,
  openFlow,
  queryMode,
  repoName,
  setActive,
  setMachines,
  setQuery,
  walkInto,
  walkUp,
} from "@eta/client-contracts";
import { cleanup, computed, effect, signal, untracked } from "nsh";
import { localizedText } from "../../i18n";
import { follow, useHost } from "../../services/host";
import { notePlaceRead, onMac } from "../../services/mac-permissions";
import { startedHost } from "../local-host-state";
import { placeChoices, validFolderName } from "./place-choices";
import { placeFailure } from "./place-errors";

export interface DirectoryChoice extends DirectoryTarget {
  machineId: string;
  managed?: boolean;
}

/** The most folders a search lists. */
const SEARCH_LIMIT = 40;

export function usePlaceFlow() {
  const host = useHost();
  follow(() => "machines");
  follow(() => "places");
  const machines = () =>
    host
      .list<MachineView>("machines")
      .filter((machine) => machine.status !== "pending");
  const primary = () =>
    machines().find((m) => m.kind === "primary" && m.status === "online")?.id;
  const flow = signal(
    openFlow({ machines: machines(), machineId: primary(), entry: "search" }),
  );
  effect(() => {
    const values = machines();
    flow.update((state) => setMachines(state, values, primary()));
  });
  const page = () => currentPage(flow());
  const machineId = computed(() => {
    const current = page();
    return current.kind === "machine" ? undefined : current.machineId;
  });
  const machine = () => machines().find((entry) => entry.id === machineId());
  const machineName = () => machine()?.name ?? localizedText("Machine", "机器");
  /** The home folder of this Mac, when the machine is the one the host this app started runs
   * on: what it reads there is what macOS lets Eta.app read. */
  const thisMacHome = () => {
    const current = machine();
    return onMac &&
      current?.kind === "primary" &&
      host.address()?.origin === startedHost()
      ? (current.home ?? undefined)
      : undefined;
  };
  const directory = signal<DirectoryChoice | undefined>(undefined);
  /** New folder was pressed: the folder being walked lists with its first row naming one. */
  const naming = signal(false);
  const browseFrom = signal<string | undefined>(undefined);
  const browsing = () => browseFrom() !== undefined;
  const busy = signal(false);
  const error = signal<PlaceFailure | undefined>(undefined);
  const clone = signal<CloneView | undefined>(undefined);
  const cancelling = signal(false);

  function place<K extends PlacesAction>(op: K, args: PlacesArgs[K]) {
    return host.call<PlacesResults[K]>("places", op, args);
  }

  const capabilities = signal<PlacesResults["capabilities"] | undefined>(
    undefined,
  );
  const capabilitiesAvailable = computed(() => host.can("places.capabilities"));
  effect(() => {
    const id = machineId();
    capabilities.set(undefined);
    if (!id || !capabilitiesAvailable()) return;
    let current = true;
    void place("capabilities", { machineId: id }).then(
      (value) => {
        if (current) capabilities.set(value);
      },
      (failure: unknown) => {
        if (current) error.set(placeFailure(failure));
      },
    );
    cleanup(() => {
      current = false;
    });
  });

  const listing = signal<PlaceListing | undefined>(undefined);
  /**
   * A typed folder that is not there: the deepest folder above it that is, as typed (`at`), its
   * listing, and the name that was not found in it.
   */
  const nearest = signal<
    { at: string; listing: PlaceListing; missing: string } | undefined
  >(undefined);
  const matches = signal<PlaceMatch[]>([]);
  /** The machine stopped looking before it saw every folder: what is listed is not all. */
  const partial = signal(false);
  /** A name search found as many folders as it lists at most: there may be more that match. */
  const capped = signal(false);
  const repositories = signal<PlacesResults["repos"] | undefined>(undefined);
  const loading = signal(false);
  /**
   * What the box asks is still on its way, so the list is not its answer yet. The list a box
   * with nothing typed opens with is: what was used lately is known here.
   */
  const stale = signal(false);
  const kind = computed(() => page().kind);
  const flavor = computed(
    () =>
      capabilities()?.flavor ?? (machine()?.os === "win32" ? "win32" : "posix"),
  );
  /**
   * What the box asks for. The search page reads all of it; the page that asks where a clone
   * goes only walks folders, and what is typed there without a root is under the home.
   */
  const mode = computed(() => {
    const current = page();
    if (current.kind === "search") return queryMode(current.query, flavor());
    if (current.kind !== "clone-location") return undefined;
    const typed = current.query.trimStart();
    return queryMode(
      isOpenablePath(typed, flavor())
        ? typed
        : `${walkInto("~", flavor())}${typed}`,
      flavor(),
    );
  });
  const canBrowse = computed(() => host.can("places.list"));
  const canSearch = computed(() => host.can("places.search"));
  const canChooseManaged = computed(
    () =>
      machineId() !== undefined &&
      machine()?.status === "online" &&
      machine()?.kind !== "ssh" &&
      (capabilities() === undefined || capabilities()!.mkdir) &&
      host.can("projects.createManaged"),
  );
  const canSearchGitHub = computed(
    () => capabilities()?.gh === "ready" && host.can("places.repos"),
  );
  /** One request per thing asked: the folder walked into, not each letter typed after it. */
  const request = computed(() => {
    const id = machineId();
    const current = mode();
    if (!id || current === undefined) return undefined;
    switch (current.kind) {
      case "start":
        return canSearch()
          ? { id, op: "search" as const, words: "", wait: 0 }
          : undefined;
      case "name":
        return canSearch()
          ? { id, op: "search" as const, words: current.words, wait: 160 }
          : undefined;
      case "path":
        return canBrowse()
          ? { id, op: "list" as const, words: current.folder, wait: 0 }
          : undefined;
      case "github":
        // An address names its repository: there is nothing to search for.
        return canSearchGitHub() && !isGitRemote(current.words)
          ? { id, op: "repos" as const, words: current.words, wait: 160 }
          : undefined;
      case "machine":
        return undefined;
    }
  });
  const requestKey = computed(() => {
    const asked = request();
    return asked ? `${asked.id}\0${asked.op}\0${asked.words}` : "";
  });
  let lastAsked = "";
  effect(() => {
    requestKey();
    const asked = untracked(request);
    const what = `${asked?.id ?? ""}\0${untracked(kind)}\0${untracked(mode)?.kind ?? ""}`;
    // Another page or another kind of question: what the last one found does not belong here.
    if (what !== lastAsked) {
      lastAsked = what;
      listing.set(undefined);
      matches.set([]);
      repositories.set(undefined);
      partial.set(false);
    }
    loading.set(false);
    stale.set(false);
    nearest.set(undefined);
    if (asked === undefined) {
      listing.set(undefined);
      matches.set([]);
      repositories.set(undefined);
      partial.set(false);
      return;
    }
    let current = true;
    loading.set(true);
    stale.set(untracked(mode)?.kind !== "start");
    const timer = setTimeout(() => {
      const done =
        asked.op === "list"
          ? place("list", { machineId: asked.id, path: asked.words }).then(
              (value) => {
                const home = thisMacHome();
                if (home) notePlaceRead(value.path, home, "granted");
                if (!current) return;
                listing.set(value);
                partial.set(value.truncated);
              },
              async (failure: unknown) => {
                const home = thisMacHome();
                if (home && placeFailure(failure).code === "denied")
                  notePlaceRead(asked.words, home, "denied");
                // Keep the last readable folder available to navigate out of a failed browse.
                if (current && !untracked(browsing)) listing.set(undefined);
                // The answer to a folder that is not there is the nearest one that is.
                if (placeFailure(failure).code === "not_found")
                  await findNearest(asked.id, asked.words, () => current);
                throw failure;
              },
            )
          : asked.op === "repos"
            ? place("repos", { machineId: asked.id, query: asked.words }).then(
                (value) => {
                  if (current) repositories.set(value);
                },
              )
            : place("search", {
                machineId: asked.id,
                query: asked.words,
                limit: SEARCH_LIMIT,
              }).then((value) => {
                if (!current) return;
                matches.set(value.matches);
                partial.set(value.truncated);
                capped.set(value.matches.length >= SEARCH_LIMIT);
              });
      void done
        .catch((failure: unknown) => {
          if (current) error.set(placeFailure(failure));
        })
        .finally(() => {
          if (!current) return;
          loading.set(false);
          stale.set(false);
        });
    }, asked.wait);
    cleanup(() => {
      current = false;
      clearTimeout(timer);
    });
  });

  /** Walk up from a folder that is not there to the first one that is. */
  async function findNearest(
    id: string,
    folder: string,
    current: () => boolean,
  ) {
    let at = walkUp(folder, flavor());
    for (let level = 0; at !== null && level < 8; level += 1) {
      const found = await place("list", { machineId: id, path: at }).catch(
        () => undefined,
      );
      if (!current()) return;
      if (found) {
        const missing = folder.slice(at.length).split(/[\\/]/)[0] ?? "";
        nearest.set({ at, listing: found, missing });
        return;
      }
      at = walkUp(at, flavor());
    }
  }

  function choose(id: string, place: DirectoryTarget) {
    directory.set({ ...place, machineId: id });
    naming.set(false);
    error.set(undefined);
  }

  function chooseManaged() {
    const id = machineId();
    if (!id || !canChooseManaged() || busy() || clone()) return;
    directory.set({
      machineId: id,
      path: "",
      display: managedGroupDisplayPath("", flavor(), {
        placeholder: "<group>",
      }),
      managed: true,
    });
    naming.set(false);
    error.set(undefined);
  }

  async function perform<T>(
    request: () => Promise<T>,
    done: (result: T) => void,
  ) {
    if (busy()) return;
    busy.set(true);
    error.set(undefined);
    try {
      const result = await request();
      busy.set(false);
      done(result);
    } catch (failure) {
      busy.set(false);
      error.set(placeFailure(failure));
    }
  }

  async function cancelClone() {
    const active = clone();
    if (!active || cancelling() || !host.can("places.cancelClone")) return;
    cancelling.set(true);
    try {
      await place("cancelClone", { cloneId: active.id });
    } catch (failure) {
      error.set(placeFailure(failure));
    } finally {
      cancelling.set(false);
    }
  }

  const cloneProgress = () => {
    const active = clone();
    return (
      active &&
      (host
        .list<CloneView>("places", "clones")
        .find((entry) => entry.id === active.id) ??
        active)
    );
  };
  effect(() => {
    const active = cloneProgress();
    if (!active || active.status === "running") return;
    clone.set(undefined);
    if (active.status === "done") choose(active.machineId, active.target);
    else
      error.set(
        active.failure ?? {
          code: active.status === "cancelled" ? "cancelled" : "other",
        },
      );
  });

  function startClone(options: PlacesArgs["clone"]) {
    if (clone()) return;
    void perform(
      () => place("clone", options),
      (result) => clone.set(result.clone),
    );
  }

  function takeLocation(
    current: FlowPage,
    target: PlaceRef & { projectId?: string | null; name?: string },
  ) {
    if (current.kind === "machine") return;
    if (current.kind === "clone-location") {
      startClone({
        machineId: current.machineId,
        url: current.repo.cloneUrl,
        protocol: current.repo.protocol,
        parent: target.path,
      });
    } else {
      choose(current.machineId, target);
    }
  }

  const recent = () =>
    host
      .list<RecentPlace>("places", "recent")
      .filter((entry) => entry.machineId === machineId());
  /** Bumped when the box's text is set from outside it, so the box shows it. */
  const typed = signal(0);
  /** A path to highlight once the list shows it: the folder a revealed result is in. */
  const highlight = signal<string | undefined>(undefined);
  function type(text: string, path?: string) {
    error.set(undefined);
    highlight.set(path);
    flow.update((state) => setQuery(state, text));
    typed.update((count) => count + 1);
  }
  /** Walk the folder the box is in, or the home: to browse it, or to name a new folder there. */
  function walk(name: boolean) {
    const asked = mode();
    if (!name) {
      naming.set(false);
      browseFrom.set(page().query);
      type(walkInto(asked?.kind === "path" ? asked.folder : "~", flavor()));
      return;
    }
    type(asked?.kind === "path" ? page().query : walkInto("~", flavor()));
    naming.set(name);
  }
  // Naming a new folder is a way of walking: it ends when the box no longer holds a path.
  effect(() => {
    if (page().kind !== "search" || mode()?.kind !== "path") naming.set(false);
  });
  /** Ask where `repo` is cloned to, starting where the last clone went. */
  function cloneTo(repo: RepoChoice) {
    const id = machineId();
    if (!id) return;
    const text = walkInto(capabilities()?.cloneParent.display ?? "~", flavor());
    flow.update((state) => setQuery(cloneRepo(state, id, repo), text));
    typed.update((count) => count + 1);
  }
  // A pasted remote already identifies the repository. Offer the final
  // directory immediately while leaving the parent browser available.
  const remote = computed(() => {
    const current = mode();
    return current?.kind === "github" && isGitRemote(current.words)
      ? current.words
      : undefined;
  });
  const destination = signal<string | undefined>(undefined);
  const clonePath = () => {
    const url = remote();
    if (!url) return "";
    const parent = capabilities()?.cloneParent ?? { display: "~", path: "~" };
    const proposed = childDisplay(parent, repoName(url), flavor());
    const used = new Set(recent().map((entry) => entry.display));
    let candidate = proposed;
    for (let i = 2; used.has(candidate); i++) candidate = `${proposed}-${i}`;
    return destination() ?? candidate;
  };
  const cloneRequest = () => {
    const url = remote();
    const id = machineId();
    const target = queryMode(clonePath(), flavor());
    if (
      !url ||
      !id ||
      target.kind !== "path" ||
      !target.part ||
      !validFolderName(target.part)
    )
      return;
    return { machineId: id, url, parent: target.folder, name: target.part };
  };
  function cloneRemote() {
    const request = cloneRequest();
    if (request) startClone(request);
  }

  const rows = () =>
    placeChoices({
      page,
      mode,
      flavor,
      capabilities,
      flow,
      machine,
      host,
      matches,
      listing,
      nearest,
      repositories,
      choose,
      takeLocation,
      recent,
      type,
      naming,
      browsing,
      walk,
      cloneTo,
    });
  effect(() => {
    const path = highlight();
    if (!path) return;
    const at = rows().findIndex((row) => row.id === path);
    if (at === -1) return;
    highlight.set(undefined);
    flow.update((state) => setActive(state, at));
  });
  const optionsList = () => rows().map((entry) => !entry.disabled);
  const selected = () => clampActive(page().activeIndex, optionsList());
  function select(entry: ChoiceRow | undefined) {
    if (!busy() && !clone() && entry && !entry.disabled) {
      error.set(undefined);
      entry.select();
    }
  }
  function leaveBrowser() {
    const previous = browseFrom();
    if (previous === undefined) return false;
    browseFrom.set(undefined);
    type(previous);
    return true;
  }
  return {
    browsing,
    leaveBrowser,
    chooseCurrentFolder() {
      const id = machineId();
      const folder = listing();
      if (id && folder && !stale() && !error()) choose(id, folder);
    },
    cancelClone,
    cancelling,
    canChooseManaged,
    capabilities,
    chooseManaged,
    clone,
    cloneProgress,
    cloneTo,
    remote,
    destination,
    clonePath,
    cloneRequest,
    cloneRemote,
    directory,
    error,
    flavor,
    flow,
    kind,
    listing,
    loading,
    machine,
    machineId,
    machineName,
    machines,
    mode,
    naming,
    options: optionsList,
    partial,
    page,
    perform,
    place,
    rows,
    select,
    selected,
    stale,
    busy,
    capped,
    type,
    typed,
    walk,
  };
}
