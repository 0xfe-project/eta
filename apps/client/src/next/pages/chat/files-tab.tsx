import type {
  ProjectDirectoryListing,
  ProjectFileContent,
  ProjectResults,
  ProjectView,
} from "@eta/client-contracts";
import type { EmptyStatus } from "../../../shared/pending";
import { cleanup, computed, effect, Image, signal, View } from "nsh";
import { Input } from "nsh/base";
import { useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import { fileIconUrl, formatFileSize } from "../../../shared/file-format";
import { settled } from "../../../shared/pending";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  isDarkCanvas,
  nextElevation,
  nextSansFont,
  row,
} from "../../../shared/theme";
import {
  control,
  nextShadow,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  KubaiIcon,
  Modal,
  NextDetailSkeleton,
  NextEmptyState,
  NextListSkeleton,
  NextScroll,
  NextText,
} from "../../ui";

// design-value: concept v73 IDE file tree row height 26px, indent 14px, chevron 14px, icon 15px, modal 780px
const treeRowHeight = 26;
const indentStep = 14;
// design-value: concept v73 .ft-guide left offset is 10px
const guideOffset = 10;
const chevronSize = 14;
const fileIconSize = 15;
const codeModalWidth = 780;
const lineNumWidth = 36;
const searchFontSize = 12;
// design-value: concept v73 code preview modal height is 72vh
const codeModalHeight = "72%";

interface VisibleFileNode {
  path: string;
  name: string;
  dir: boolean;
  depth: number;
  size?: number;
}

function CodePreviewModal(props: {
  projectId: string;
  path: string;
  size?: number;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const content = signal<ProjectFileContent | undefined>(undefined);
  const loading = signal(true);
  const error = signal("");

  effect(() => {
    const projectId = props.projectId;
    const path = props.path;
    let active = true;
    cleanup(() => {
      active = false;
    });
    loading.set(true);
    error.set("");
    void host
      .call<ProjectResults["readFile"]>("projects", "readFile", {
        projectId,
        path,
      })
      .then((res) => {
        if (!active) return;
        content.set(res);
        loading.set(false);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        error.set(cause instanceof Error ? cause.message : String(cause));
        loading.set(false);
      });
  });

  const lines = (): string[] => {
    const file = content();
    const body = file && file.kind === "text" ? file.text : "";
    return body.split("\n");
  };

  const sizeLabel = () => {
    const bytes = content()?.size ?? props.size;
    return bytes !== undefined ? formatFileSize(bytes) : "";
  };

  return (
    <Modal
      testID="next-code-preview-modal"
      title={props.path}
      subtitle={sizeLabel() || undefined}
      width={codeModalWidth}
      panelStyle={{ height: codeModalHeight }}
      headerActions={
        <Image
          src={fileIconUrl({ name: props.path, dir: false })}
          fadeDuration={0}
          accessibilityElementsHidden
          style={{
            width: fileIconSize,
            height: fileIconSize,
            alignSelf: "center",
          }}
        />
      }
      onClose={props.onClose}
    >
      <If
        when={!loading()}
        else={<NextDetailSkeleton label={text("nextLoading")} />}
      >
        <If
          when={!error()}
          else={
            <NextEmptyState
              testID="next-code-preview-error"
              size="card"
              status="error"
              loading={null}
              error={{
                title: text("nextFilesLoadFailed"),
                description: error(),
              }}
              empty={{ title: "" }}
            />
          }
        >
          <View
            testID="next-code-viewer"
            style={{
              ...nextElevation(c()).surfaceStyle,
              borderRadius: radius.lg,
              paddingVertical: space[12],
            }}
          >
            <NextScroll horizontal scrollbar={false}>
              <View style={{ minWidth: "100%" }}>
                <Each of={lines()}>
                  {(line, idx) => (
                    <View
                      hoverStyle={{ backgroundColor: c().selectedSoft }}
                      style={{
                        ...row,
                        alignItems: "flex-start",
                        paddingHorizontal: space[16],
                      }}
                    >
                      <View
                        style={{
                          width: lineNumWidth,
                          paddingRight: space[12],
                          alignItems: "flex-end",
                          flexShrink: 0,
                        }}
                      >
                        <NextText variant="caption" tone="faint" mono tabular>
                          {idx() + 1}
                        </NextText>
                      </View>
                      <NextText variant="caption" tone="ink" mono>
                        {line() || " "}
                      </NextText>
                    </View>
                  )}
                </Each>
              </View>
            </NextScroll>
          </View>
        </If>
      </If>
    </Modal>
  );
}

/**
 * Right-sidebar Files tab matching concept v73:
 * - Modern IDE expandable file tree with 1px indent guides, chevrons, and `vscode-material-icon-theme` icons
 * - NO redundant uppercase extension labels on the right
 * - Collapse-all button and path-flattening search
 * - Line-numbered Code Preview Modal (`780px × 72vh`)
 */
export function NextFilesTab(props: { project?: ProjectView }) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const text = useText();
  const query = signal("");
  const expanded = signal<Record<string, boolean>>({});
  const dirCache = signal<Record<string, ProjectDirectoryListing["entries"]>>(
    {},
  );
  const loadingRoot = signal(false);
  const rootError = signal<unknown>(undefined);
  const retryingRoot = signal(false);
  const rootSettled = settled(() => !loadingRoot());
  const previewFile = signal<{ path: string; size?: number } | undefined>(
    undefined,
  );

  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  const projectId = computed(() => props.project?.id ?? "");

  function loadDirectory(id: string, dirPath: string) {
    if (!id) return;
    const key = dirPath;
    if (dirCache()[key]) return;
    if (dirPath === "") {
      loadingRoot.set(true);
      rootError.set(undefined);
    }
    void host
      .call<ProjectResults["directory"]>("projects", "directory", {
        projectId: id,
        ...(dirPath ? { path: dirPath } : {}),
      })
      .then((res: ProjectDirectoryListing) => {
        if (projectId() !== id) return;
        const sorted = [...res.entries].sort((a, b) => {
          if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1;
          return a.name.localeCompare(b.name);
        });
        dirCache.update((prev) => ({ ...prev, [key]: sorted }));
        if (dirPath === "") {
          loadingRoot.set(false);
          retryingRoot.set(false);
          rootError.set(undefined);
        }
      })
      .catch((cause: unknown) => {
        if (dirPath === "") {
          loadingRoot.set(false);
          retryingRoot.set(false);
          rootError.set(cause);
        }
      });
  }

  let lastProjectId = "";
  effect(() => {
    const id = projectId();
    if (id === lastProjectId) return;
    lastProjectId = id;
    dirCache.set({});
    expanded.set({});
    query.set("");
    rootError.set(undefined);
    retryingRoot.set(false);
    previewFile.set(undefined);
    if (id) loadDirectory(id, "");
  });

  function toggleDir(path: string) {
    const isOpen = !!expanded()[path];
    if (isOpen) {
      expanded.update(({ [path]: _removed, ...rest }) => rest);
    } else {
      expanded.update((prev) => ({ ...prev, [path]: true }));
      loadDirectory(projectId(), path);
    }
  }

  function collapseAll() {
    expanded.set({});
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
        {(proj) => (
          <>
            <View
              style={{
                ...row,
                width: "100%",
                minWidth: 0,
                gap: space[8],
                paddingHorizontal: space[2],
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
                  backgroundColor: c().canvas,
                  boxShadow: [...shadowSet().btn],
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
                testID="next-files-collapse-all"
                role="button"
                accessibilityLabel={text("nextCollapseAll")}
                onPress={collapseAll}
                hoverStyle={{ backgroundColor: c().selected }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  width: control.md,
                  height: control.md,
                  borderRadius: radius.lg,
                  backgroundColor: c().canvas,
                  boxShadow: [...shadowSet().btn],
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                  cursor: "pointer",
                }}
              >
                <KubaiIcon name="folder" sm />
              </View>
            </View>

            <If
              when={visibleNodes().length > 0}
              else={
                <NextEmptyState
                  testID="next-files-tab-empty"
                  size="card"
                  status={
                    (query().trim()
                      ? "empty"
                      : !rootSettled()
                        ? "loading"
                        : rootError()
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
                    description: rootError()
                      ? problemText(rootError())
                      : undefined,
                    retrying: retryingRoot(),
                    retry: () => {
                      retryingRoot.set(true);
                      loadDirectory(proj().id, "");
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
                        hoverStyle={{
                          backgroundColor: isSelected()
                            ? c().selected
                            : c().selectedSoft,
                        }}
                        focusVisibleStyle={focusRing(c(), "inset")}
                        style={{
                          ...row,
                          width: "100%",
                          minWidth: 0,
                          height: treeRowHeight,
                          paddingLeft: node().depth * indentStep + space[4],
                          paddingRight: space[8],
                          gap: space[4],
                          borderRadius: radius.md,
                          backgroundColor: isSelected()
                            ? c().selected
                            : "transparent",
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
                          weight={node().dir ? weight.medium : weight.regular}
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
                <CodePreviewModal
                  projectId={proj().id}
                  path={file().path}
                  size={file().size}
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
