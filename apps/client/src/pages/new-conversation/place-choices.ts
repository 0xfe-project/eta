import type {
  FlowPage,
  MachineView,
  openFlow,
  PathFlavor,
  PlaceFailure,
  PlaceListing,
  PlaceMatch,
  PlaceRef,
  PlacesAction,
  PlacesArgs,
  PlacesResults,
  QueryMode,
  RecentPlace,
} from "@eta/client-contracts";
import type { IconName } from "../../components/icons";
import type { useHost } from "../../services/host";
import {
  buildSuggestions,
  childDisplay,
  chooseMachine,
  cloneRepo,
  isCloneable,
  machineOptions,
  manualRepoChoices,
  parentsOf,
  repoName,
  repoOptions,
  switchMachine,
  walkInto,
} from "@eta/client-contracts";
import { localizedText } from "../../i18n";

type Flow = ReturnType<typeof openFlow>;
type DirectoryTarget = PlaceRef & { projectId?: string | null; name?: string };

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
  /** A heading above the row, where a part of the list starts. */
  section?: string;
  /** Kept under the list, outside the part that scrolls: the ways that are always there. */
  docked?: boolean;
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

export function placeChoices(context: {
  page: () => FlowPage;
  mode: () => QueryMode | undefined;
  flavor: () => PathFlavor;
  capabilities: () => PlacesResults["capabilities"] | undefined;
  flow: { (): Flow; update: (update: (state: Flow) => Flow) => unknown };
  machine: () => MachineView | undefined;
  host: ReturnType<typeof useHost>;
  error: {
    (): PlaceFailure | undefined;
    set: (failure: PlaceFailure) => unknown;
  };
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
  newFolder: () => void;
}): ChoiceRow[] {
  const {
    page,
    mode,
    flavor,
    capabilities,
    flow,
    machine,
    host,
    error,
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
    newFolder,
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
  const docked = (): ChoiceRow[] => {
    const browse = localizedText("Browse folders", "浏览文件夹");
    const clone = localizedText("Clone from GitHub", "从 GitHub 克隆");
    const made = localizedText("New folder", "新建文件夹");
    return [
      {
        id: "dock:browse",
        label: browse,
        icon: "folder",
        detail: walkInto("~", flavor()),
        docked: true,
        disabled: !host.can("places.list"),
        action: browse,
        select: () => type(walkInto("~", flavor())),
      },
      {
        id: "dock:github",
        label: clone,
        icon: "download",
        detail: "gh",
        docked: true,
        disabled: caps !== undefined && !caps.git,
        action: clone,
        select: () => type("gh "),
      },
      {
        id: "dock:new",
        label: made,
        icon: "plus",
        detail: "new",
        docked: true,
        disabled:
          (caps !== undefined && !caps.mkdir) || !host.can("places.mkdir"),
        action: made,
        select: newFolder,
      },
    ];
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
        case "new":
          return [];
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
              select: () =>
                flow.update((state) => switchMachine(state, entry.id)),
            }),
          );
        case "github": {
          const found = repositories();
          return repoOptions(
            manualRepoChoices(asked.words),
            found?.available ? found.repos : [],
          ).map((repo) => ({
            id: repo.id,
            label: repo.nameWithOwner,
            detail:
              repo.protocol?.toUpperCase() ?? repo.description ?? undefined,
            icon: "download",
            action: localizedText(
              `Clone ${repo.nameWithOwner}`,
              `克隆 ${repo.nameWithOwner}`,
            ),
            select: () => flow.update((state) => cloneRepo(state, id, repo)),
          }));
        }
        case "start": {
          const used = recent();
          const seen = new Set(used.map((entry) => entry.path));
          const repos = matches().filter((entry) => !seen.has(entry.path));
          return [
            ...used.map((entry, index) =>
              placeRow(
                id,
                entry,
                undefined,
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
          const rows = buildSuggestions<DirectoryTarget>({
            query: asked.words,
            flavor: flavor(),
            os: machine()?.os,
            recent: recent(),
            found: matches(),
          }).flatMap((choice) =>
            choice.kind === "typed"
              ? []
              : [placeRow(id, choice.place, gitOf.get(choice.place.path))],
          );
          const repo = isCloneable(asked.words)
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
                    action: localizedText(
                      `Clone ${repo.nameWithOwner}`,
                      `克隆 ${repo.nameWithOwner}`,
                    ),
                    select: () =>
                      flow.update((state) => cloneRepo(state, id, repo)),
                  },
                ]
              : []),
            ...docked(),
          ];
        }
        case "path": {
          const found = listing();
          if (!found) {
            const near = nearest();
            if (!near) return docked();
            const missing = near.missing.toLowerCase();
            const rest = asked.folder.slice(
              near.at.length + near.missing.length,
            );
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
              {
                id: "nearest",
                label: localizedText(
                  `Go to ${near.listing.display}`,
                  `回到 ${near.listing.display}`,
                ),
                icon: "back",
                action: localizedText(
                  `Go to ${near.listing.display}`,
                  `回到 ${near.listing.display}`,
                ),
                select: () => type(walkInto(near.at, flavor())),
              },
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
              ...docked(),
            ];
          }
          const part = asked.part.toLowerCase();
          const hidden = asked.part.startsWith(".");
          const children = found.entries
            .filter(
              (entry) =>
                (hidden || !entry.hidden) &&
                entry.name.toLowerCase().includes(part),
            )
            .sort(
              (a, b) =>
                Number(!a.name.toLowerCase().startsWith(part)) -
                Number(!b.name.toLowerCase().startsWith(part)),
            );
          const exact = found.entries.some(
            (entry) => entry.name.toLowerCase() === part,
          );
          const name = asked.part.trim();
          const open = (entry: (typeof children)[number]) =>
            type(walkInto(entry.display, flavor()));
          return [
            {
              id: "here",
              label: localizedText("Choose this folder", "选择这个文件夹"),
              detail: found.display,
              icon: "check",
              action: chooseText(found.display),
              select: () => choose(id, found),
            },
            ...children.map(
              (entry): ChoiceRow => ({
                id: entry.path,
                label: entry.name,
                icon: "folder",
                ...(entry.git ? { git: true } : {}),
                ...(projectMark(entry, entry.name)
                  ? { project: projectMark(entry, entry.name) }
                  : {}),
                action: localizedText(
                  `Open ${entry.name}`,
                  `打开 ${entry.name}`,
                ),
                select: () => open(entry),
                walk: () => open(entry),
                choose: () => choose(id, entry),
              }),
            ),
            ...(name && !exact && caps?.mkdir && host.can("places.mkdir")
              ? [
                  {
                    id: "create",
                    label: localizedText(
                      `New folder “${name}”`,
                      `新建文件夹「${name}」`,
                    ),
                    detail: found.display,
                    icon: "plus" as const,
                    action: localizedText(
                      `Create and choose ${childDisplay(found, name, flavor())}`,
                      `新建并选择 ${childDisplay(found, name, flavor())}`,
                    ),
                    select: () =>
                      void perform(
                        () =>
                          place("mkdir", {
                            machineId: id,
                            parent: found.path,
                            name,
                          }),
                        (made) => choose(id, made),
                      ),
                  },
                ]
              : []),
            ...docked(),
          ];
        }
        default:
          return [];
      }
    }
    case "new-parent":
    case "clone-location": {
      const preferred =
        current.kind === "clone-location"
          ? caps?.cloneParent
          : caps
            ? { path: caps.home, display: "~" }
            : undefined;
      const remembered = [
        ...(preferred ? [preferred] : []),
        ...parentsOf(recent()),
      ];
      const cloneName =
        current.kind === "clone-location"
          ? repoName(current.repo.cloneUrl)
          : undefined;
      return buildSuggestions<DirectoryTarget>({
        query: current.query,
        flavor: flavor(),
        os: machine()?.os,
        recent: remembered,
        found: matches(),
      }).map((choice) => {
        if (choice.kind === "typed")
          return {
            id: choice.path,
            label: choice.path,
            icon: "folder",
            detail: localizedText("Open this path", "打开这个路径"),
            action: choice.path,
            select: () =>
              void perform(
                () =>
                  place("resolve", {
                    machineId: current.machineId,
                    path: choice.path,
                  }),
                (checked) => {
                  if (checked.directory) takeLocation(current, checked);
                  else
                    error.set({
                      code: checked.exists ? "not_directory" : "not_found",
                    });
                },
              ),
          };
        const target = choice.place;
        const into = cloneName
          ? childDisplay(target, cloneName, flavor())
          : target.display;
        return {
          id: target.path,
          label: target.display,
          icon: "folder",
          action: cloneName
            ? localizedText(`Clone to ${into}`, `克隆到 ${into}`)
            : localizedText(
                `Make the new folder in ${target.display}`,
                `新文件夹放到 ${target.display}`,
              ),
          select: () => takeLocation(current, target),
        };
      });
    }
    case "new-name": {
      const name = current.query.trim();
      const at = childDisplay(current.parent, name, flavor());
      return name
        ? [
            {
              id: "create",
              label: localizedText(
                `New folder “${name}”`,
                `新建文件夹「${name}」`,
              ),
              detail: at,
              icon: "plus",
              action: localizedText(
                `Create and choose ${at}`,
                `新建并选择 ${at}`,
              ),
              select: () =>
                void perform(
                  () =>
                    place("mkdir", {
                      machineId: current.machineId,
                      parent: current.parent.path,
                      name,
                    }),
                  (made) => choose(current.machineId, made),
                ),
            },
          ]
        : [];
    }
    default:
      return [];
  }
}
