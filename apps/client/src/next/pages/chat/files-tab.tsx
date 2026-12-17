import type {
  ProjectDirectoryListing,
  ProjectView,
} from "@eta/client-contracts";
import type { EmptyStatus } from "../../../shared/pending";
import { computed, effect, Image, signal, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { useQuery } from "tanstack-query-nsh";
import { projectsApi } from "../../../api/domains/projects";
import {
  useEtaQueryClientAccessor,
  useSettledQueryStatus,
} from "../../../api/eta-query";
import { useTransport } from "../../../api/transport";
import { useText } from "../../../i18n";
import { problemText } from "../../../services/problem-text";
import {
  directoryCrumbs,
  fileIconUrl,
  parentDirectory,
} from "../../../shared/file-format";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  nextElevation,
  nextSansFont,
  row,
} from "../../../shared/theme";
import { control, radius, space, weight } from "../../../shared/tokens";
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

interface VisibleFileNode {
  path: string;
  name: string;
  dir: boolean;
  depth: number;
  size?: number;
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
  const crumbs = computed(() => directoryCrumbs(currentPath()));

  function openDirectory(path: string) {
    previewFile.set(undefined);
    if (!path) return;
    expanded.update((prev) => ({ ...prev, [path]: true }));
    loadSubdirectory(projectId(), path);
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
                  flexWrap: "wrap",
                  gap: space[4],
                  paddingHorizontal: space[4],
                  minWidth: 0,
                }}
              >
                <View
                  role="button"
                  accessibilityLabel={props.project?.name ?? ""}
                  onPress={() => openDirectory("")}
                  hoverStyle={{ backgroundColor: el().cardHover }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    height: control.sm,
                    paddingHorizontal: space[4],
                    borderRadius: radius.md,
                    cursor: "pointer",
                  }}
                >
                  <NextText variant="caption" tone="muted" lines={1}>
                    {props.project?.name ?? ""}
                  </NextText>
                </View>
                <Each of={crumbs()} key={(crumb) => crumb.path}>
                  {(crumb) => (
                    <View style={{ ...row, gap: space[4], minWidth: 0 }}>
                      <NextText variant="caption" tone="faint">
                        /
                      </NextText>
                      <View
                        role="button"
                        accessibilityLabel={crumb().label}
                        onPress={() => openDirectory(crumb().path)}
                        hoverStyle={{ backgroundColor: el().cardHover }}
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          ...row,
                          height: control.sm,
                          paddingHorizontal: space[4],
                          borderRadius: radius.md,
                          cursor: "pointer",
                        }}
                      >
                        <NextText
                          variant="caption"
                          tone={
                            crumb().path === currentPath() ? "ink" : "muted"
                          }
                          lines={1}
                        >
                          {crumb().label}
                        </NextText>
                      </View>
                    </View>
                  )}
                </Each>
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
          </>
        )}
      </If>
    </View>
  );
}
