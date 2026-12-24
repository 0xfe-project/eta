import type {
  MachineView,
  ProjectDirectoryListing,
  ProjectFileContent,
  ProjectView,
} from "@eta/client-contracts";
import type { ContextMenuEvent, Point } from "nsh";
import type { MenuItem } from "nsh/desktop";
import type { EmptyStatus } from "../../../shared/pending";
import { computed, effect, Overlay, signal, untracked, View } from "nsh";
import { FileDialogs } from "nsh-file-dialogs";
import { Input } from "nsh/base";
import { isAvailable as desktopAvailable, Menu } from "nsh/desktop";
import { useQuery, useQueryClientAccessor } from "tanstack-query-nsh";
import { projectsApi } from "../../../api/domains/projects";
import { useSettledQueryStatus } from "../../../api/eta-query";
import { useTransport } from "../../../api/transport";
import { uiText, useText } from "../../../i18n";
import { problemText } from "../../../services/problem-text";
import { registerBackHandler } from "../../../shared/back-handler";
import { onThisMachine } from "../../../shared/diagnostics-format";
import { parentDirectory } from "../../../shared/file-format";
import { menuEnter } from "../../../shared/motion";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  nextElevation,
  nextSansFont,
  row,
} from "../../../shared/theme";
import { showToast } from "../../../shared/toast-store";
import { control, opacity, radius, space } from "../../../shared/tokens";
import {
  KubaiIcon,
  NextChromeText,
  NextEmptyState,
  NextFilePreviewModal,
  NextFileTreeRow,
  NextListSkeleton,
  NextText,
} from "../../ui";

const searchFontSize = 12;
/** `FileDialogs.save` rejects contents above 64 MiB. */
const saveAsMaxBytes = 64 * 1024 * 1024;

interface FileMenuAction {
  id: string;
  label: string;
  disabled?: boolean;
  onSelect: () => void;
}

interface VisibleFileNode {
  path: string;
  name: string;
  dir: boolean;
  depth: number;
  size?: number;
}

function entryBaseName(path: string): string {
  const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return slash === -1 ? path : path.slice(slash + 1);
}

/** The path the file manager on this machine can show, spelled the way the project stores it. */
function absoluteProjectPath(projectPath: string, relative: string): string {
  const windows = projectPath.includes("\\");
  const base = windows
    ? projectPath.replace(/[\\/]+$/, "")
    : projectPath.replace(/\/+$/, "");
  if (!relative) return base;
  return `${base}${windows ? "\\" : "/"}${relative.replaceAll("/", windows ? "\\" : "/")}`;
}

async function dialogsAvailable(): Promise<boolean> {
  try {
    // Headless tests stand in with a function, and that call comes back as a promise
    // even though the real export returns a boolean at once. Awaiting covers both.
    return Boolean(await FileDialogs.available());
  } catch {
    return false;
  }
}

/** Bytes `FileDialogs.save` can write. A truncated preview or a file without bytes is not the file. */
function saveAsContents(
  content: ProjectFileContent,
): string | Uint8Array | undefined {
  if (content.size > saveAsMaxBytes) return undefined;
  if (content.kind === "text") {
    if (content.truncated) return undefined;
    return content.text;
  }
  if (content.kind === "image" && content.data)
    return Uint8Array.from(atob(content.data), (char) => char.charCodeAt(0));
  return undefined;
}

function sortEntries(entries?: ProjectDirectoryListing["entries"]) {
  return [...(entries ?? [])].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

/**
 * Right-sidebar Files tab matching concept v73:
 * - Modern IDE expandable file tree with 1px indent guides, chevrons, and `vscode-material-icon-theme` icons
 * - NO redundant uppercase extension labels on the right
 * - Collapse-all button and path-flattening search
 * - Unified `NextFilePreviewModal` supporting code, Markdown preview, images, copy path, and `@mention`
 */
export function NextFilesTab(props: {
  project?: ProjectView;
  onMention?: (path: string) => void;
}) {
  const transport = useTransport();
  const getClient = useQueryClientAccessor();
  const c = colors();
  const fonts = Fonts();
  const text = useText();
  const query = signal("");
  const expanded = signal<Record<string, boolean>>({});
  const subDirCache = signal<
    Record<string, ProjectDirectoryListing["entries"]>
  >({});
  const previewFile = signal<{ path: string; size?: number } | undefined>(
    undefined,
  );
  const webMenu = signal<
    { at: Point; items: readonly FileMenuAction[] } | undefined
  >(undefined);
  registerBackHandler({
    priority: "overlay",
    enabled: () => Boolean(webMenu()),
    onBack: () => {
      webMenu.set(undefined);
      return true;
    },
  });

  const el = () => nextElevation(c());

  const projectId = computed(() => props.project?.id ?? "");
  const rootQuery = useQuery(() =>
    projectsApi.queries.directory(transport, projectId(), ""),
  );
  const rootSettledStatus = useSettledQueryStatus(rootQuery);

  const dirCache = computed<Record<string, ProjectDirectoryListing["entries"]>>(
    () => {
      const rootData = rootQuery.data();
      const subs = subDirCache();
      if (!rootData) return subs;
      return { "": sortEntries(rootData.entries), ...subs };
    },
  );

  const notRead = (problem: unknown) =>
    showToast({
      title: text("nextFilesLoadFailed"),
      body: problemText(problem),
      tone: "red",
    });

  function loadSubdirectory(id: string, dirPath: string) {
    if (!id || !dirPath || subDirCache()[dirPath]) return;
    void untracked(getClient)
      .fetchQuery(projectsApi.queries.directory(transport, id, dirPath))
      .then((res) => {
        if (projectId() !== id) return;
        subDirCache.update((prev) => ({
          ...prev,
          [dirPath]: sortEntries(res.entries),
        }));
      })
      .catch((problem: unknown) => {
        if (projectId() !== id) return;
        expanded.update(({ [dirPath]: _closed, ...rest }) => rest);
        notRead(problem);
      });
  }

  let lastProjectId = "";
  effect(() => {
    const id = projectId();
    if (id === lastProjectId) return;
    lastProjectId = id;
    subDirCache.set({});
    expanded.set({});
    query.set("");
    previewFile.set(undefined);
    webMenu.set(undefined);
  });

  function toggleDir(path: string) {
    const isOpen = !!expanded()[path];
    if (isOpen) {
      expanded.update(({ [path]: _removed, ...rest }) => rest);
    } else {
      expanded.update((prev) => ({ ...prev, [path]: true }));
      loadSubdirectory(projectId(), path);
    }
  }

  function collapseAll() {
    expanded.set({});
  }

  // Where the user is looking: the previewed file's folder, else the deepest expanded folder.
  const currentPath = computed(() => {
    const file = previewFile();
    if (file) return parentDirectory(file.path);
    let deepest = "";
    let bestDepth = 0;
    for (const path of Object.keys(untracked(expanded))) {
      const depth = path.split("/").length;
      if (depth > bestDepth) {
        bestDepth = depth;
        deepest = path;
      }
    }
    return deepest;
  });
  const currentFolderName = computed(() => {
    const path = currentPath();
    if (!path) return "";
    return path.split("/").pop() ?? path;
  });

  function openDirectory(path: string) {
    previewFile.set(undefined);
    if (!path) return;
    expanded.update((prev) => ({ ...prev, [path]: true }));
    loadSubdirectory(projectId(), path);
  }

  // Same gate as the preview's reveal button: the dialog runs on this machine, and only a
  // primary machine's project lives on the disk it can show.
  function revealable(dialogs: boolean): boolean {
    const project = props.project;
    if (!dialogs || !onThisMachine(transport.host.address())) return false;
    if (!project?.machineId) return false;
    const machine = transport.host
      .list<MachineView>("machines")
      .find((item) => item.id === project.machineId);
    return machine?.kind === "primary";
  }

  function reveal(relative: string) {
    const project = props.project;
    if (!project) {
      showToast({ title: uiText("fileRevealFailed"), tone: "red" });
      return;
    }
    void FileDialogs.reveal(absoluteProjectPath(project.path, relative)).catch(
      () => showToast({ title: uiText("fileRevealFailed"), tone: "red" }),
    );
  }

  async function saveAs(node: VisibleFileNode) {
    const id = projectId();
    const name = entryBaseName(node.path);
    const fail = () =>
      showToast({ title: uiText("fileSaveFailed", { name }), tone: "red" });
    if (!id) {
      fail();
      return;
    }
    let content: ProjectFileContent;
    try {
      content = await untracked(getClient).fetchQuery(
        projectsApi.queries.readFile(transport, id, node.path),
      );
    } catch {
      fail();
      return;
    }
    if (projectId() !== id) return;
    const contents = saveAsContents(content);
    if (contents === undefined) {
      fail();
      return;
    }
    try {
      const saved = await FileDialogs.save(name, contents);
      if (!saved) return;
      showToast({ title: uiText("fileSaved", { name }) });
    } catch {
      fail();
    }
  }

  function fileMenu(node: VisibleFileNode, dialogs: boolean): FileMenuAction[] {
    const actions: FileMenuAction[] = [
      {
        id: "open",
        label: uiText("filesContextOpen"),
        onSelect: () => {
          if (node.dir) openDirectory(node.path);
          else previewFile.set({ path: node.path, size: node.size });
        },
      },
      {
        id: "reveal",
        label: uiText("filesContextReveal"),
        disabled: !revealable(dialogs),
        onSelect: () => reveal(node.path),
      },
    ];
    if (!node.dir) {
      actions.push({
        id: "save",
        label: uiText("filesContextSaveAs"),
        disabled: !dialogs,
        onSelect: () => void saveAs(node),
      });
    }
    if (props.onMention) {
      actions.push({
        id: "mention",
        label: uiText("filesMention"),
        onSelect: () => props.onMention?.(node.path),
      });
    }
    return actions;
  }

  async function openFileMenu(event: ContextMenuEvent, node: VisibleFileNode) {
    const dialogs = await dialogsAvailable();
    const items = fileMenu(node, dialogs);
    if (desktopAvailable) {
      const popup: MenuItem[] = items.map((item) => ({
        label: item.label,
        disabled: item.disabled,
        onSelect: item.onSelect,
      }));
      void Menu.popup(popup, event.pagePosition);
      return;
    }
    webMenu.set({ at: event.pagePosition, items });
  }

  // Reloads the root and every folder already in the tree; folders never opened stay unopened.
  function refresh() {
    const id = projectId();
    if (!id) return;
    const folders = Object.keys(untracked(subDirCache)).map((dirPath) =>
      untracked(getClient)
        .fetchQuery(projectsApi.queries.directory(transport, id, dirPath))
        .then((res) => {
          if (projectId() !== id) return;
          subDirCache.update((prev) => ({
            ...prev,
            [dirPath]: sortEntries(res.entries),
          }));
        }),
    );
    // The tree stays as it was where a folder could not be read again: said once for all of them.
    void Promise.all([
      rootQuery.refetch({ throwOnError: true }),
      ...folders,
    ]).catch((problem: unknown) => {
      if (projectId() === id) notRead(problem);
    });
  }

  const visibleNodes = computed<VisibleFileNode[]>(() => {
    const cache = dirCache();
    const exp = expanded();
    const q = query().trim().toLowerCase();

    if (q) {
      const matches: VisibleFileNode[] = [];
      const seen = new Set<string>();
      for (const [parentPath, entries] of Object.entries(cache)) {
        for (const entry of entries) {
          const fullPath = parentPath
            ? `${parentPath}/${entry.name}`
            : entry.name;
          if (seen.has(fullPath)) continue;
          if (fullPath.toLowerCase().includes(q)) {
            seen.add(fullPath);
            matches.push({
              path: fullPath,
              name: fullPath,
              dir: entry.kind === "directory",
              depth: 0,
            });
          }
        }
      }
      return matches.sort((a, b) => a.path.localeCompare(b.path));
    }

    const out: VisibleFileNode[] = [];
    const visit = (dirPath: string, depth: number) => {
      const entries = cache[dirPath] ?? [];
      for (const entry of entries) {
        const fullPath = dirPath ? `${dirPath}/${entry.name}` : entry.name;
        const isDir = entry.kind === "directory";
        out.push({
          path: fullPath,
          name: entry.name,
          dir: isDir,
          depth,
        });
        if (isDir && exp[fullPath]) {
          visit(fullPath, depth + 1);
        }
      }
    };
    visit("", 0);
    return out;
  });

  return (
    <View
      testID="next-tab-files"
      style={{ width: "100%", minWidth: 0, gap: space[8] }}
    >
      <If
        when={props.project}
        else={
          <View style={{ paddingVertical: space[24], alignItems: "center" }}>
            <NextText variant="caption" tone="muted">
              {text("nextNoProject")}
            </NextText>
          </View>
        }
      >
        {() => (
          <>
            <View
              style={{
                ...row,
                width: "100%",
                minWidth: 0,
                gap: space[8],
              }}
            >
              <View
                style={{
                  ...row,
                  flex: 1,
                  minWidth: 0,
                  height: control.md,
                  paddingHorizontal: space[8],
                  borderRadius: radius.lg,
                  ...el().cardStyle,
                  gap: space[4],
                }}
              >
                <KubaiIcon name="search" sm />
                <Input
                  testID="next-files-search"
                  accessibilityLabel={text("nextSearchFiles")}
                  value={query()}
                  onChange={({ value }) => query.set(value)}
                  placeholder={text("nextSearchFiles")}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    fontFamily: fontFamily(fonts().interface, nextSansFont),
                    fontSize: searchFontSize,
                    color: c().ink,
                    placeholderColor: c().faint,
                    caretColor: c().ink,
                    backgroundColor: "transparent",
                    padding: 0,
                  }}
                />
              </View>

              <View
                testID="next-files-refresh"
                role="button"
                accessibilityLabel={text("filesRefresh")}
                onPress={refresh}
                hoverStyle={{ backgroundColor: el().cardHover }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  width: control.md,
                  height: control.md,
                  borderRadius: radius.lg,
                  ...el().cardStyle,
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                  cursor: "pointer",
                }}
              >
                <KubaiIcon name="refresh" sm />
              </View>

              <View
                testID="next-files-collapse-all"
                role="button"
                accessibilityLabel={text("nextCollapseAll")}
                onPress={collapseAll}
                hoverStyle={{ backgroundColor: el().cardHover }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  width: control.md,
                  height: control.md,
                  borderRadius: radius.lg,
                  ...el().cardStyle,
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                  cursor: "pointer",
                }}
              >
                <KubaiIcon name="folder" sm />
              </View>
            </View>

            <If when={currentPath()}>
              <View
                testID="next-files-crumbs"
                style={{
                  ...row,
                  gap: space[4],
                  paddingHorizontal: space[4],
                  minWidth: 0,
                  alignItems: "center",
                }}
              >
                <View
                  testID="next-files-up"
                  role="button"
                  accessibilityLabel={text("back")}
                  onPress={() => openDirectory(parentDirectory(currentPath()))}
                  hoverStyle={{ backgroundColor: el().cardHover }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    width: control.sm,
                    height: control.sm,
                    borderRadius: radius.md,
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                    cursor: "pointer",
                  }}
                >
                  <KubaiIcon name="back" sm />
                </View>
                <NextText
                  variant="caption"
                  tone="ink"
                  lines={1}
                  style={{ flex: 1, minWidth: 0 }}
                >
                  {currentFolderName()}
                </NextText>
              </View>
            </If>

            <If
              when={visibleNodes().length > 0}
              else={
                <NextEmptyState
                  testID="next-files-tab-empty"
                  size="card"
                  status={
                    (query().trim()
                      ? "empty"
                      : rootSettledStatus() === "loading"
                        ? "loading"
                        : rootQuery.isError()
                          ? "error"
                          : "empty") satisfies EmptyStatus
                  }
                  loading={
                    <NextListSkeleton
                      label={text("nextLoadingFiles")}
                      compact
                      rows={5}
                    />
                  }
                  error={{
                    title: text("nextFilesLoadFailed"),
                    description: rootQuery.error()
                      ? problemText(rootQuery.error())
                      : undefined,
                    retrying: rootQuery.isFetching(),
                    retry: () => {
                      void rootQuery.refetch();
                    },
                  }}
                  empty={{
                    title: text("nextNoFiles"),
                  }}
                />
              }
            >
              <View style={{ width: "100%", minWidth: 0, gap: space[1] }}>
                <Each of={visibleNodes()} key={(n) => n.path}>
                  {(node) => (
                    <NextFileTreeRow
                      testID={`next-file-node-${node().path}`}
                      name={node().name}
                      dir={node().dir}
                      depth={node().depth}
                      expanded={Boolean(expanded()[node().path])}
                      selected={previewFile()?.path === node().path}
                      onPress={() => {
                        if (node().dir) {
                          toggleDir(node().path);
                        } else {
                          previewFile.set({
                            path: node().path,
                            size: node().size,
                          });
                        }
                      }}
                      onContextMenu={(event) => openFileMenu(event, node())}
                    />
                  )}
                </Each>
              </View>
            </If>

            <If when={previewFile()}>
              {(file) => (
                <NextFilePreviewModal
                  projectId={projectId()}
                  path={file().path}
                  machine={false}
                  onMention={props.onMention}
                  onClose={() => previewFile.set(undefined)}
                />
              )}
            </If>

            <If when={webMenu()}>
              {(menu) => {
                const enter = menuEnter("top left");
                return (
                  <Overlay
                    anchor={menu().at}
                    placement="bottom"
                    align="start"
                    offset={space[2]}
                    onPressOutside={() => webMenu.set(undefined)}
                    onCancel={() => webMenu.set(undefined)}
                  >
                    <View
                      testID="next-file-context-menu"
                      style={{
                        padding: space[4],
                        borderRadius: radius.md,
                        gap: space[2],
                        ...el().popoverStyle,
                        ...enter(),
                      }}
                    >
                      <Each of={menu().items}>
                        {(entry) => {
                          const item = entry();
                          return (
                            <View
                              testID={`next-file-menu-${item.id}`}
                              role="menuitem"
                              disabled={item.disabled}
                              onPress={() => {
                                if (item.disabled) return;
                                webMenu.set(undefined);
                                item.onSelect();
                              }}
                              hoverStyle={
                                item.disabled
                                  ? undefined
                                  : { backgroundColor: el().cardHover }
                              }
                              style={{
                                paddingVertical: space[4],
                                paddingHorizontal: space[8],
                                borderRadius: radius.sm,
                                opacity: item.disabled
                                  ? opacity.disabled
                                  : undefined,
                                cursor: item.disabled ? "default" : "pointer",
                              }}
                            >
                              <NextChromeText>
                                <NextText
                                  variant="small"
                                  tone={item.disabled ? "muted" : "ink"}
                                >
                                  {item.label}
                                </NextText>
                              </NextChromeText>
                            </View>
                          );
                        }}
                      </Each>
                    </View>
                  </Overlay>
                );
              }}
            </If>
          </>
        )}
      </If>
    </View>
  );
}
