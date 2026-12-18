import type {
  MachineView,
  ProjectDirectoryListing,
  ProjectFileContent,
  ProjectView,
} from "@eta/client-contracts";
import type { ContextMenuEvent, Point } from "nsh";
import type { MenuItem } from "nsh/desktop";
import type { EmptyStatus } from "../../../shared/pending";
import { computed, effect, Image, Overlay, signal, untracked, View } from "nsh";
import { FileDialogs } from "nsh-file-dialogs";
import { Input } from "nsh/base";
import { isAvailable as desktopAvailable, Menu } from "nsh/desktop";
import { useQuery } from "tanstack-query-nsh";
import { projectsApi } from "../../../api/domains/projects";
import {
  useEtaQueryClientAccessor,
  useSettledQueryStatus,
} from "../../../api/eta-query";
import { useTransport } from "../../../api/transport";
import { uiText, useText } from "../../../i18n";
import { problemText } from "../../../services/problem-text";
import { onThisMachine } from "../../../shared/diagnostics-format";
import { fileIconUrl, parentDirectory } from "../../../shared/file-format";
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
import {
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  KubaiIcon,
  NextEmptyState,
  NextFilePreviewModal,
  NextListSkeleton,
  NextText,
} from "../../ui";

// design-value: concept v73 IDE file tree row height 26px, indent 14px, chevron 14px, icon 15px
const treeRowHeight = 26;
const indentStep = 14;
// design-value: concept v73 .ft-guide left offset is 10px
const guideOffset = 10;
const chevronSize = 14;
const fileIconSize = 15;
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
  const getClient = useEtaQueryClientAccessor();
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
      .catch(() => {});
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
    void rootQuery.refetch();
    for (const dirPath of Object.keys(untracked(subDirCache))) {
      void untracked(getClient)
        .fetchQuery(projectsApi.queries.directory(transport, id, dirPath))
        .then((res) => {
          if (projectId() !== id) return;
          subDirCache.update((prev) => ({
            ...prev,
            [dirPath]: sortEntries(res.entries),
          }));
        })
        .catch(() => {});
    }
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
                  {(node) => {
                    const isOpen = () => !!expanded()[node().path];
                    const isSelected = () =>
                      previewFile()?.path === node().path;
                    const guides = () =>
                      Array.from({ length: node().depth }, (_, i) => i);
                    return (
                      <View
                        testID={`next-file-node-${node().path}`}
                        role="button"
                        accessibilityLabel={node().name}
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
                        hoverStyle={
                          isSelected()
                            ? undefined
                            : { backgroundColor: c().selectedSoft }
                        }
                        focusVisibleStyle={focusRing(c(), "inset")}
                        style={{
                          ...row,
                          width: "100%",
                          minWidth: 0,
                          height: treeRowHeight,
                          paddingLeft: node().depth * indentStep + space[4],
                          paddingRight: space[8],
                          gap: space[4],
                          borderRadius: radius.lg,
                          ...(isSelected()
                            ? el().cardStyle
                            : el().cardGhostStyle),
                          position: "relative",
                          cursor: "pointer",
                        }}
                      >
                        <Each of={guides()}>
                          {(g) => (
                            <View
                              style={{
                                position: "absolute",
                                top: 0,
                                bottom: 0,
                                left: g() * indentStep + guideOffset,
                                width: space[1],
                                backgroundColor: c().border,
                                pointerEvents: "none",
                              }}
                            />
                          )}
                        </Each>

                        <View
                          style={{
                            width: chevronSize,
                            height: chevronSize,
                            alignItems: "center",
                            justifyContent: "center",
                            flexShrink: 0,
                          }}
                        >
                          <If when={node().dir}>
                            <KubaiIcon name={isOpen() ? "down" : "right"} sm />
                          </If>
                        </View>

                        <Image
                          src={fileIconUrl({
                            name: node().name,
                            dir: node().dir,
                            open: isOpen(),
                          })}
                          fadeDuration={0}
                          accessibilityElementsHidden
                          style={{
                            width: fileIconSize,
                            height: fileIconSize,
                            flexShrink: 0,
                          }}
                        />

                        <NextText
                          variant="small"
                          tone={isSelected() || node().dir ? "ink" : "mutedInk"}
                          weight={
                            isSelected()
                              ? weight.strong
                              : node().dir
                                ? weight.medium
                                : weight.regular
                          }
                          lines={1}
                          style={{ flex: 1, minWidth: 0 }}
                        >
                          {node().name}
                        </NextText>
                      </View>
                    );
                  }}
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
              {(menu) => (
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
                            <NextText
                              variant="small"
                              tone={item.disabled ? "muted" : "ink"}
                            >
                              {item.label}
                            </NextText>
                          </View>
                        );
                      }}
                    </Each>
                  </View>
                </Overlay>
              )}
            </If>
          </>
        )}
      </If>
    </View>
  );
}
