import type {
  FlowPage,
  MachineView,
  openFlow,
  PathFlavor,
  PlaceListing,
  PlaceMatch,
  PlaceRef,
  PlacesAction,
  PlacesArgs,
  PlacesResults,
  QueryMode,
  RecentPlace,
  RepoChoice,
} from "@eta/client-contracts";
import type { useHost } from "../../services/host";
import type { IconName } from "../icons";
import {
  buildSuggestions,
  childDisplay,
  chooseMachine,
  foldsCase,
  isCloneable,
  isGitRemote,
  machineOptions,
  manualRepoChoices,
  repoName,
  repoOptions,
  switchMachine,
  walkInto,
} from "@eta/client-contracts";
import { localizedText } from "../../i18n";

type Flow = ReturnType<typeof openFlow>;
export type DirectoryTarget = PlaceRef & {
  projectId?: string | null;
  name?: string;
};

export interface ChoiceRow {
  id: string;
  label: string;
  /** On the right: the folder it is in, or what it leads to. */
  detail?: string;
  icon: IconName;
  disabled?: boolean;
  /** A git repository. */
  git?: boolean;
  /** Eta already has a group there: the project's name, or a plain mark when it is the folder's. */
  project?: string;
  /** Project id when this row came from an existing project entry. */
  projectId?: string;
  /** A heading above the row, where a part of the list starts. */
  section?: string;
  /** Kept under the list, outside the part that scrolls: the ways that are always there. */
  docked?: boolean;
  /** Known on the client from what is typed: it does not wait for the machine's answer. */
  local?: boolean;
  /** What Enter does on this row, for the line under the list. */
  action: string;
  /** Enter, or a press on the row. */
  select: () => void;
  /** Tab: walk into this folder. */
  walk?: () => void;
  /** The row's own Choose, while walking, where a press walks in. */
  choose?: () => void;
  /** Shift+Tab or the row's ›: the folder this one is in, with this one highlighted. */
  reveal?: () => void;
}

/** A folder's display without its last part: where it is. */
function parentDisplay(display: string): string {
  const cut = Math.max(display.lastIndexOf("/"), display.lastIndexOf("\\"));
  if (cut <= 0) return display.slice(0, cut + 1);
  return display.slice(0, cut);
}

const chooseText = (display: string) =>
  localizedText(`Choose ${display}`, `选择 ${display}`);

/** What a walked list is for: its first row chooses, clones or makes. */
type WalkTask =
  | { kind: "choose" }
  | { kind: "clone"; repo: RepoChoice }
  | { kind: "new" };

/** A name a folder can have on any machine: the rule the machine applies when it makes one. */
function validFolderName(name: string): boolean {
  return name !== "." && name !== ".." && !/[<>:"/\\|?*\p{Cc}]/u.test(name);
}

/** Deduplicates existing active projects on `machineId` against already-listed paths. */
export function existingProjectTargets(
  projects: ReturnType<ReturnType<typeof useHost>["projects"]>,
  machineId: string | undefined,
  seenPaths?: ReadonlySet<string>,
  query?: string,
): DirectoryTarget[] {
  const needle = query?.trim().toLowerCase() ?? "";
  return projects
    .filter(
      (project) =>
        project.kind === "project" &&
        !project.archived &&
        (!machineId || project.machineId === machineId) &&
        !seenPaths?.has(project.path) &&
        (!needle ||
          project.name.toLowerCase().includes(needle) ||
          project.display.toLowerCase().includes(needle) ||
          project.path.toLowerCase().includes(needle)),
    )
    .map((project) => ({
      path: project.path,
      display: project.display,
      projectId: project.id,
      name: project.name,
    }));
}

export function placeChoices(context: {
  page: () => FlowPage;
  mode: () => QueryMode | undefined;
  flavor: () => PathFlavor;
  capabilities: () => PlacesResults["capabilities"] | undefined;
  flow: { (): Flow; update: (update: (state: Flow) => Flow) => unknown };
  machine: () => MachineView | undefined;
  host: ReturnType<typeof useHost>;
  matches: () => PlaceMatch[];
  listing: () => PlaceListing | undefined;
  nearest: () =>
    | { at: string; listing: PlaceListing; missing: string }
    | undefined;
  repositories: () => PlacesResults["repos"] | undefined;
  choose: (id: string, place: DirectoryTarget) => void;
  perform: <T>(
    request: () => Promise<T>,
    done: (result: T) => void,
  ) => Promise<void>;
  place: <K extends PlacesAction>(
    operation: K,
    args: PlacesArgs[K],
  ) => Promise<PlacesResults[K]>;
  takeLocation: (page: FlowPage, target: DirectoryTarget) => void;
  recent: () => RecentPlace[];
  /** Put `text` in the box; `highlight` is the path to highlight once it is listed. */
  type: (text: string, highlight?: string) => void;
  /** Whether the folder being walked lists with its first row naming a new folder. */
  naming: () => boolean;
  browsing: () => boolean;
  /** Walk the folder the box is in, or the home: to name a new folder there, or to browse it. */
  walk: (name: boolean) => void;
  /** Open the page that asks where `repo` is cloned to. */
  cloneTo: (repo: RepoChoice) => void;
  /** What the box asks is still on its way. */
  loading: () => boolean;
  /** Whether start/search rows prepend existing projects on the active machine. */
  includeExistingProjects?: boolean;
}): ChoiceRow[] {
  const {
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
    perform,
    place,
    takeLocation,
    recent,
    type,
    naming,
    browsing,
    walk,
    cloneTo,
    loading,
    includeExistingProjects = false,
  } = context;
  const current = page();
  const caps = capabilities();

  const projectMark = (target: DirectoryTarget, name: string) => {
    if (!target.projectId) return undefined;
    const project = host
      .projects()
      .find((entry) => entry.id === target.projectId)?.name;
    return project && project !== name
      ? project
      : localizedText("Has a group", "已有群组");
  };
  /** A place to choose by name: Enter chooses it, Tab walks in, Shift+Tab shows where it is. */
  const placeRow = (
    machineId: string,
    target: DirectoryTarget,
    git: boolean | undefined,
    section?: string,
  ): ChoiceRow => {
    const name =
      target.name ?? target.display.split(/[\\/]/).at(-1) ?? target.display;
    const up = parentDisplay(target.display);
    return {
      id: target.path,
      label: name,
      detail: up,
      icon: "folder",
      ...(git ? { git } : {}),
      ...(target.projectId ? { projectId: target.projectId } : {}),
      ...(projectMark(target, name)
        ? { project: projectMark(target, name) }
        : {}),
      ...(section ? { section } : {}),
      action: chooseText(target.display),
      select: () => choose(machineId, target),
      walk: () => type(walkInto(target.display, flavor())),
      ...(up
        ? { reveal: () => type(walkInto(up, flavor()), target.path) }
        : {}),
    };
  };
  const canMake = () => !!caps?.mkdir && host.can("places.mkdir");
  /** The rows under every list. */
  const docked = (): ChoiceRow[] => {
    const browse = localizedText("Browse folders", "浏览文件夹");
    const clone = localizedText("Clone from GitHub", "从 GitHub 克隆");
    const made = localizedText("New folder", "新建文件夹");
    // Where a new folder would go: the folder being walked, or the home.
    const asked = mode();
    const into =
      asked?.kind === "path"
        ? (listing()?.display ?? asked.folder.replace(/(?<=.)[\\/]+$/, ""))
        : "~";
    return [
      {
        id: "dock:browse",
        label: browse,
        icon: "folder",
        docked: true,
        disabled: !host.can("places.list"),
        action: browse,
        select: () => walk(false),
      },
      {
        id: "dock:github",
        label: clone,
        icon: "download",
        docked: true,
        disabled: caps !== undefined && !caps.git,
        action: clone,
        select: () => type("gh "),
      },
      {
        id: "dock:new",
        label: made,
        icon: "plus",
        ...(asked?.kind === "path" ? { detail: into } : {}),
        docked: true,
        disabled:
          (caps !== undefined && !caps.mkdir) || !host.can("places.mkdir"),
        action: made,
        select: () => walk(true),
      },
    ];
  };

  /** Leads back to a folder that is there; `section` says why the list has nothing else. */
  const backRow = (
    display: string,
    text: string,
    section?: string,
  ): ChoiceRow => {
    const label = localizedText(`Go to ${display}`, `回到 ${display}`);
    return {
      id: "nearest",
      label,
      icon: "back",
      ...(section ? { section } : {}),
      action: label,
      select: () => type(walkInto(text, flavor())),
    };
  };
  /**
   * The folders of the one being walked. A press on a folder walks into it everywhere; what the
   * list is for decides its first row: choose this folder, clone here, or make the new folder.
   */
  const walkRows = (
    asked: Extract<QueryMode, { kind: "path" }>,
    id: string,
    task: WalkTask,
  ): ChoiceRow[] => {
    const ways = task.kind === "clone" || browsing() ? [] : docked();
    const found = listing();
    if (!found) {
      const near = nearest();
      if (!near) return ways;
      const missing = near.missing.toLowerCase();
      const rest = asked.folder.slice(near.at.length + near.missing.length);
      const alike = near.listing.entries
        .filter((entry) => {
          const name = entry.name.toLowerCase();
          return (
            !entry.hidden &&
            missing.length > 0 &&
            (name.includes(missing) ||
              missing.includes(name) ||
              name.slice(0, 3) === missing.slice(0, 3))
          );
        })
        .slice(0, 5);
      return [
        backRow(near.listing.display, near.at),
        ...alike.map(
          (entry): ChoiceRow => ({
            id: entry.path,
            label: `${near.at}${entry.name}${rest}`,
            icon: "folder",
            ...(entry.git ? { git: true } : {}),
            action: localizedText(
              `Open ${near.at}${entry.name}${rest}`,
              `打开 ${near.at}${entry.name}${rest}`,
            ),
            select: () => type(`${near.at}${entry.name}${rest}`),
          }),
        ),
        ...ways,
      ];
    }
    const part = asked.part.toLowerCase();
    const hidden = asked.part.startsWith(".");
    const children = found.entries
      .filter(
        (entry) =>
          (hidden || !entry.hidden) && entry.name.toLowerCase().includes(part),
      )
      .sort(
        (a, b) =>
          Number(!a.name.toLowerCase().startsWith(part)) -
          Number(!b.name.toLowerCase().startsWith(part)),
      );
    const fold = foldsCase(machine()?.os, flavor());
    const named = (name: string) =>
      found.entries.find((entry) =>
        fold
          ? entry.name.toLowerCase() === name.toLowerCase()
          : entry.name === name,
      );
    const name = asked.part.trim();
    const open = (entry: (typeof children)[number]) =>
      type(walkInto(entry.display, flavor()));
    const folders = children.map(
      (entry): ChoiceRow => ({
        id: entry.path,
        label: entry.name,
        icon: "folder",
        ...(entry.git ? { git: true } : {}),
        ...(projectMark(entry, entry.name)
          ? { project: projectMark(entry, entry.name) }
          : {}),
        action: localizedText(`Open ${entry.name}`, `打开 ${entry.name}`),
        select: () => open(entry),
        walk: () => open(entry),
        ...(task.kind === "clone" || browsing()
          ? {}
          : { choose: () => choose(id, entry) }),
      }),
    );
    if (browsing()) return folders;
    const at = childDisplay(found, name, flavor());
    const taken = localizedText("Already exists", "已有同名的文件夹");
    const make = (): ChoiceRow => {
      const why = !name
        ? localizedText("Type its name", "输入名称")
        : name === "." || name === ".."
          ? localizedText("A name cannot be . or ..", "名称不能是 . 或 ..")
          : !validFolderName(name)
            ? localizedText(
                'A name cannot hold \\ : * ? " < > |',
                '名称不能包含 \\ : * ? " < > |',
              )
            : named(name)
              ? taken
              : undefined;
      return {
        id: "create",
        label: name
          ? localizedText(`New folder “${name}”`, `新建文件夹「${name}」`)
          : localizedText("New folder", "新建文件夹"),
        detail: why ?? at,
        icon: "plus",
        disabled: why !== undefined || !canMake(),
        action: localizedText(`Create and choose ${at}`, `新建并选择 ${at}`),
        select: () =>
          void perform(
            () => place("mkdir", { machineId: id, parent: found.path, name }),
            (made) => choose(id, made),
          ),
      };
    };
    // A name that matches no folder: the first row leads back, so Enter never acts on a typo.
    const none =
      name && folders.length === 0
        ? [
            backRow(
              found.display,
              found.display,
              localizedText(
                `No folder here matches “${name}”`,
                `这里没有名字包含「${name}」的文件夹`,
              ),
            ),
          ]
        : [];
    switch (task.kind) {
      case "choose":
        return [
          ...(name
            ? none
            : [
                {
                  id: "here",
                  label: localizedText("Choose this folder", "选择这个文件夹"),
                  detail: found.display,
                  icon: "check" as const,
                  action: chooseText(found.display),
                  select: () => choose(id, found),
                },
              ]),
          ...folders,
          ...(name && !named(name) && validFolderName(name) && canMake()
            ? [make()]
            : []),
          ...ways,
        ];
      case "clone": {
        if (name) return [...none, ...folders];
        const repo = repoName(task.repo.cloneUrl);
        const there = named(repo);
        const into = childDisplay(found, repo, flavor());
        return [
          there
            ? {
                id: "existing",
                label: localizedText(
                  `Use the ${there.name} that is here`,
                  `用已有的 ${there.name}`,
                ),
                detail: taken,
                icon: "check",
                action: chooseText(there.display),
                select: () => choose(id, there),
              }
            : {
                id: "here",
                label: localizedText("Clone here", "克隆到这里"),
                detail: into,
                icon: "download",
                action: localizedText(`Clone to ${into}`, `克隆到 ${into}`),
                select: () => takeLocation(current, found),
              },
          ...folders,
        ];
      }
      case "new":
        return [make(), ...folders, ...ways];
    }
  };

  switch (current.kind) {
    case "machine":
      return machineOptions(flow().machines, current.query).map(
        ({ machine: entry, closed }) => ({
          id: entry.id,
          label: entry.name,
          icon: "monitor",
          disabled: !!closed,
          detail:
            closed === "ssh"
              ? localizedText(
                  "Folders on this machine are not reachable yet",
                  "暂时无法查看这台机器上的文件夹",
                )
              : closed === "offline"
                ? localizedText("Offline", "离线")
                : undefined,
          action: entry.name,
          select: () => flow.update((state) => chooseMachine(state, entry.id)),
        }),
      );
    case "search": {
      const asked = mode();
      const id = current.machineId;
      if (asked === undefined) return [];
      switch (asked.kind) {
        case "machine":
          return machineOptions(flow().machines, asked.words).map(
            ({ machine: entry, closed }) => ({
              id: entry.id,
              label: entry.name,
              icon: "monitor",
              disabled: !!closed,
              ...(entry.id === id
                ? { detail: localizedText("Current", "当前") }
                : closed === "offline"
                  ? { detail: localizedText("Offline", "离线") }
                  : {}),
              action: localizedText(
                `Switch to ${entry.name}`,
                `换到 ${entry.name}`,
              ),
              // The machine in use is where the box already is: it goes back to its list.
              select: () =>
                entry.id === id
                  ? type("")
                  : flow.update((state) => switchMachine(state, entry.id)),
            }),
          );
        case "github": {
          const found = repositories();
          const repos = repoOptions(
            manualRepoChoices(asked.words),
            found?.available ? found.repos : [],
          ).map(
            (repo): ChoiceRow => ({
              id: repo.id,
              label: repo.nameWithOwner,
              detail:
                repo.protocol?.toUpperCase() ?? repo.description ?? undefined,
              icon: "download",
              ...(repo.id.startsWith("manual:") ? { local: true } : {}),
              action: localizedText(
                `Clone ${repo.nameWithOwner}`,
                `克隆 ${repo.nameWithOwner}`,
              ),
              select: () => cloneTo(repo),
            }),
          );
          // Nothing found, or no answer, is not a dead end: the other ways stay under the list.
          return repos.length === 0 && !loading() ? docked() : repos;
        }
        case "start": {
          const gitOf = new Map(
            matches().map((entry) => [entry.path, entry.git] as const),
          );
          const existing = includeExistingProjects
            ? existingProjectTargets(host.projects(), id)
            : [];
          const seen = new Set(existing.map((entry) => entry.path));
          const used = recent().filter((entry) => !seen.has(entry.path));
          for (const entry of used) seen.add(entry.path);
          const repos = matches().filter((entry) => !seen.has(entry.path));
          return [
            ...existing.map((entry, index) =>
              placeRow(
                id,
                entry,
                gitOf.get(entry.path),
                index === 0 ? localizedText("Projects", "已有项目") : undefined,
              ),
            ),
            ...used.map((entry, index) =>
              placeRow(
                id,
                entry,
                gitOf.get(entry.path),
                index === 0 ? localizedText("Recent", "最近使用") : undefined,
              ),
            ),
            ...repos.map((entry, index) =>
              placeRow(
                id,
                entry,
                entry.git,
                index === 0
                  ? localizedText("Repositories", "本机仓库")
                  : undefined,
              ),
            ),
            ...docked(),
          ];
        }
        case "name": {
          const gitOf = new Map(
            matches().map((entry) => [entry.path, entry.git] as const),
          );
          const suggestionRows = buildSuggestions<DirectoryTarget>({
            query: asked.words,
            flavor: flavor(),
            os: machine()?.os,
            recent: recent(),
            found: matches(),
          }).flatMap((choice) =>
            choice.kind === "typed"
              ? []
              : [
                  {
                    ...placeRow(id, choice.place, gitOf.get(choice.place.path)),
                    ...(choice.kind === "recent" ? { local: true } : {}),
                  },
                ],
          );
          const suggestionPaths = new Set(suggestionRows.map((r) => r.id));
          const existingRows = includeExistingProjects
            ? existingProjectTargets(
                host.projects(),
                id,
                suggestionPaths,
                asked.words,
              ).map((entry) => placeRow(id, entry, gitOf.get(entry.path)))
            : [];
          const rows = [...existingRows, ...suggestionRows];
          // `owner/repo` is a name that may also be a repository on GitHub.
          const repo =
            isCloneable(asked.words) && !isGitRemote(asked.words)
              ? manualRepoChoices(asked.words)[0]
              : undefined;
          return [
            ...rows,
            ...(repo
              ? [
                  {
                    id: `clone:${repo.id}`,
                    label: localizedText(
                      `Clone ${repo.nameWithOwner}`,
                      `克隆 ${repo.nameWithOwner}`,
                    ),
                    detail: "GitHub",
                    icon: "download" as const,
                    local: true,
                    action: localizedText(
                      `Clone ${repo.nameWithOwner}`,
                      `克隆 ${repo.nameWithOwner}`,
                    ),
                    select: () => cloneTo(repo),
                  },
                ]
              : []),
            ...docked(),
          ];
        }
        case "path":
          return walkRows(asked, id, { kind: naming() ? "new" : "choose" });
        default:
          return [];
      }
    }
    case "clone-location": {
      const asked = mode();
      return asked?.kind === "path"
        ? walkRows(asked, current.machineId, {
            kind: "clone",
            repo: current.repo,
          })
        : [];
    }
    default:
      return [];
  }
}
