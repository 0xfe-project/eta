import type {
  MachinePathContent,
  ProjectFileContent,
  ProjectFileEntry,
  ProjectResults,
  ProjectView,
} from "@eta/client-contracts";
import type { ScrollRef } from "nsh";
import type { TextViewLinkPressEvent } from "nsh/base";
import type { Layout } from "../../../components";
import { cleanup, computed, effect, Image, signal, View } from "nsh";
import {
  Button,
  colors,
  DetailSkeleton,
  dialogWidth,
  focusRing,
  grow,
  Icon,
  Label,
  Markdown,
  Modal,
  row,
  SmoothScroll,
  textFaces,
} from "../../../components";
import { EmptyState } from "../../../components/empty-state";
import { codeText } from "../../../components/eta-editor";
import {
  border,
  control,
  icon,
  opacity,
  space,
} from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { pathPreviewSupport } from "../../../services/local-files";
import {
  baseName,
  imageTarget,
  linkTarget,
  parentPath,
} from "../../../services/local-target";
import { problemText } from "../../../services/problem-text";
import { openLinkOrPickBrowser } from "../../../shared/browsers";
import { CopyButton, Segmented } from "../../../ui";
import {
  fencedCode,
  formatFileSize,
  isMarkdownPath,
  languageForPath,
} from "./format";
import { resolveMarkdownImage, resolveMarkdownLink } from "./markdown";

/** Desktop preview modal height. */
const previewHeight = "80%" as const;
/** Leading window read by the host for large text files (matches `MAX_PREVIEW_BYTES`). */
const maxPreviewBytes = 256 * 1024;

/** Where a preview reads from `projects.readPath`: any path on the project's
 * machine (the primary's without a project), opened from a link in shown text. */
export interface MachineSource {
  projectId?: string;
  /** The line to scroll to and mark, from 1. */
  line?: number;
}

/**
 * Read-only modal preview for one file inside a project (`project`), or for
 * any path on its machine (`machine`): then the machine and the full path head
 * it, a directory lists its entries to walk through, and a file opened at a
 * line shows that line marked.
 */
export function ProjectFilePreview(props: {
  project?: ProjectView;
  machine?: MachineSource;
  path: string;
  layout: Layout;
  onMention?: (path: string) => void;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const phone = () => props.layout === "phone";
  const content = signal<ProjectFileContent | undefined>(undefined);
  /** A directory read from the machine (`machine` only). */
  const listing = signal<
    | Omit<Extract<MachinePathContent, { kind: "directory" }>, "machine">
    | undefined
  >(undefined);
  /** The machine and the absolute path it resolved (`machine` only). */
  const where = signal<{ machine: string; path: string } | undefined>(
    undefined,
  );
  const loading = signal(true);
  const error = signal<unknown>(undefined);
  const attempt = signal(0);
  /** `source` (highlighted text) or `preview` (rendered Markdown); only a
   * Markdown file offers both, and source is where one always opens. */
  const mode = signal<"source" | "preview">("source");
  // The project row is replaced on every host push. The id and the path are
  // not, so a push does not blank the preview or read the file again.
  const projectId = computed(
    () => props.project?.id ?? props.machine?.projectId,
  );
  const filePath = computed(() => props.path);
  /** The file the layer shows now. It opens at the caller's path, and a link
   * in a rendered Markdown moves it to the link's target. */
  const activePath = signal(props.path);
  /** Whether that move came from a link, so a Markdown target lands rendered
   * rather than in its source. A fresh path from the caller lands in source. */
  const landPreview = signal(false);
  effect(() => {
    activePath.set(filePath());
    landPreview.set(false);
  });
  const onMachine = () => props.machine !== undefined;
  const support = computed(() =>
    onMachine() ? pathPreviewSupport(host) : "supported",
  );
  /** Opens a file this file linked to, here in this layer. */
  const openLinked = (path: string) => {
    landPreview.set(isMarkdownPath(path));
    activePath.set(path);
  };

  effect(() => {
    const id = projectId();
    const path = activePath();
    void attempt();
    let active = true;
    cleanup(() => {
      active = false;
    });
    const unsupported = support() === "unsupported";
    loading.set(!unsupported);
    error.set(undefined);
    content.set(undefined);
    listing.set(undefined);
    where.set(undefined);
    mode.set(landPreview() ? "preview" : "source");
    if (unsupported) return;
    const read = onMachine()
      ? host
          .call<ProjectResults["readPath"]>("projects", "readPath", {
            path,
            ...(id === undefined ? {} : { projectId: id }),
          })
          .then((result) => {
            if (!active) return;
            const { machine, ...found } = result;
            where.set({ machine: machine.name, path: found.path });
            if (found.kind === "directory") listing.set(found);
            else content.set(found);
          })
      : host
          .call<ProjectResults["readFile"]>("projects", "readFile", {
            projectId: id!,
            path,
          })
          .then((result) => {
            if (active) content.set(result);
          });
    void read
      .then(() => {
        if (active) loading.set(false);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        error.set(cause);
        loading.set(false);
      });
  });

  /** What the preview names: the absolute path the machine resolved, or the
   * project-relative one. */
  const shownPath = () => where()?.path ?? activePath();
  const fileName = () => baseName(shownPath()) || shownPath();
  const subtitle = () => {
    const data = content();
    const at = where();
    const parts = [at ? `${at.machine}:${at.path}` : activePath()];
    if (data) parts.push(formatFileSize(data.size));
    return parts.join(" · ");
  };
  /** The line to mark: the one the link named, on the file it named. */
  const line = () =>
    activePath() === filePath() ? props.machine?.line : undefined;

  return (
    <Modal
      title={fileName()}
      subtitle={subtitle()}
      width={dialogWidth.xl}
      height={phone() ? "100%" : previewHeight}
      phone={phone()}
      phonePage={phone()}
      headerActions={
        <View style={{ ...row, gap: space[4] }}>
          <If
            when={support() !== "unsupported" && isMarkdownPath(activePath())}
          >
            <Segmented
              options={[
                { value: "source", label: uiText("fileSourceView") },
                { value: "preview", label: uiText("filePreviewView") },
              ]}
              value={mode()}
              onChange={mode.set}
            />
          </If>
          <If when={where() && where()!.path !== "/" ? where() : undefined}>
            {(at) => (
              <Button
                label={listing() ? uiText("filesUp") : uiText("fileOpenFolder")}
                tooltip={
                  listing() ? uiText("filesUp") : uiText("fileOpenFolder")
                }
                icon={listing() ? "back" : "folder"}
                iconOnly
                tone="ghost"
                labelTone="muted"
                hoverTone="ink"
                size={control.md}
                onPress={() => openLinked(parentPath(at().path))}
              />
            )}
          </If>
          <CopyButton
            value={shownPath()}
            label={uiText("filesCopyPath")}
            tooltip={uiText("filesCopyPath")}
            iconOnly={!phone()}
            tone="ghost"
            labelTone="muted"
            hoverTone="ink"
            size={control.md}
          />
          <If when={props.onMention}>
            <Button
              label={uiText("filesMention")}
              icon="chat"
              tone="plain"
              size={control.md}
              onPress={() => {
                props.onMention?.(activePath());
                props.onClose();
              }}
            />
          </If>
        </View>
      }
      onClose={props.onClose}
    >
      <If
        when={!loading() && !error() ? (content() ?? listing()) : undefined}
        else={
          <EmptyState
            size="page"
            status={loading() ? "loading" : error() ? "error" : "empty"}
            loading={<DetailSkeleton label={uiText("fileLoading")} />}
            error={{
              title: uiText("fileLoadError"),
              description: error() ? problemText(error()) : undefined,
              retry: () => attempt.set(attempt() + 1),
            }}
            empty={{ title: uiText("filePreviewNeedsHostUpdate") }}
            style={{ padding: space[16] }}
          />
        }
      >
        {(found) => (
          <If
            when={found().kind === "directory" ? listing() : undefined}
            else={(() => {
              const loaded = () => found() as ProjectFileContent;
              return (
                <If
                  when={
                    loaded().kind === "image"
                      ? (loaded() as Extract<
                          ProjectFileContent,
                          { kind: "image" }
                        >)
                      : undefined
                  }
                  else={
                    <If
                      when={loaded().kind === "text"}
                      else={
                        <EmptyState
                          size="page"
                          status="empty"
                          loading={null}
                          error={null}
                          empty={{
                            title: uiText("fileBinaryTitle"),
                            description: uiText("fileBinaryHint"),
                          }}
                          style={{ padding: space[16] }}
                        />
                      }
                    >
                      {() => {
                        const textFile = () =>
                          loaded() as Extract<
                            ProjectFileContent,
                            { kind: "text" }
                          >;
                        return (
                          <View style={grow}>
                            <If
                              when={textFile().text.length > 0}
                              else={
                                <EmptyState
                                  size="page"
                                  status="empty"
                                  loading={null}
                                  error={null}
                                  empty={{ title: uiText("fileEmpty") }}
                                  style={{ padding: space[16] }}
                                />
                              }
                            >
                              {() => (
                                <If
                                  when={mode() === "preview"}
                                  else={
                                    <SourceView
                                      text={textFile().text}
                                      path={activePath()}
                                      line={line()}
                                    />
                                  }
                                >
                                  {() => (
                                    <MarkdownPreview
                                      projectId={projectId()}
                                      machine={onMachine()}
                                      path={shownPath()}
                                      text={textFile().text}
                                      onOpenPath={openLinked}
                                    />
                                  )}
                                </If>
                              )}
                            </If>
                            <If when={textFile().truncated}>
                              <View
                                style={{
                                  paddingHorizontal: space[12],
                                  paddingVertical: space[8],
                                  borderTopWidth: 1,
                                  borderColor: c().border,
                                  backgroundColor: c().surface,
                                  flexShrink: 0,
                                }}
                              >
                                <Label variant="caption" tone="muted">
                                  {uiText("fileTruncatedNotice", {
                                    shown: formatFileSize(maxPreviewBytes),
                                    total: formatFileSize(textFile().size),
                                  })}
                                </Label>
                              </View>
                            </If>
                          </View>
                        );
                      }}
                    </If>
                  }
                >
                  {(image) => <ImageBody image={image()} name={fileName()} />}
                </If>
              );
            })()}
          >
            {(directory) => (
              <DirectoryEntries
                entries={directory().entries}
                truncated={directory().truncated}
                phone={phone()}
                onOpen={openLinked}
              />
            )}
          </If>
        )}
      </If>
    </Modal>
  );
}

/**
 * A text file's source, highlighted by its extension; opened at a line, it is
 * scrolled there and the line is marked.
 */
function SourceView(props: { text: string; path: string; line?: number }) {
  const c = colors();
  const type = textFaces();
  let scroll: ScrollRef | undefined;
  /** The code's box in the scroll's content: where its lines are. */
  const box = signal<{ top: number; height: number } | undefined>(undefined);
  const lines = () => props.text.replace(/\n+$/, "").split("\n").length;
  const line = () =>
    props.line !== undefined && props.line >= 1 && props.line <= lines()
      ? props.line
      : undefined;
  /** The marked line's box: the code block's padding is what its box has
   * beyond its lines, as much above as below. */
  const mark = () => {
    const at = line();
    const code = box();
    if (at === undefined || !code) return undefined;
    const height = type("small").prose;
    const padding = Math.max(0, (code.height - height * lines()) / 2);
    return { top: code.top + padding + (at - 1) * height, height };
  };
  let scrolled = false;
  effect(() => {
    const marked = mark();
    if (!marked || scrolled || !scroll) return;
    scrolled = true;
    // Not at the very top, so what leads to it shows too.
    scroll.scrollTo({ y: Math.max(0, marked.top - 120), animated: false });
  });
  return (
    <SmoothScroll
      style={grow}
      ref={(node) => {
        scroll = node;
      }}
    >
      <View style={{ padding: space[12] }}>
        <View
          onLayout={(event) =>
            box.set({
              top: event.bounds.origin.y,
              height: event.bounds.size.height,
            })
          }
        >
          <codeText.View
            variant="small"
            text={{
              text: fencedCode(props.text, languageForPath(props.path)),
            }}
          />
        </View>
        <If when={mark()}>
          {(marked) => (
            <View
              testID="file-line-mark"
              accessibilityLabel={uiText("fileLineMarked", {
                line: line() ?? 0,
              })}
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                top: marked().top,
                height: marked().height,
                // Over the code (its block has a ground of its own), let through.
                // design-value: the highlight, see-through so the marked line's code shows under it
                backgroundColor: `${c().highlight}66`,
                borderLeftWidth: border.thick,
                borderColor: c().blue,
                pointerEvents: "none",
              }}
            />
          )}
        </If>
      </View>
    </SmoothScroll>
  );
}

/** A directory's entries on the machine, as the project's file browser lists
 * them; a press opens one in the same preview. */
function DirectoryEntries(props: {
  entries: ProjectFileEntry[];
  truncated: boolean;
  phone: boolean;
  onOpen: (path: string) => void;
}) {
  const c = colors();
  const rowHeight = () => (props.phone ? control.touch : space[32]);
  return (
    <If
      when={props.entries.length > 0}
      else={
        <EmptyState
          size="page"
          status="empty"
          loading={null}
          error={null}
          empty={{ title: uiText("filesEmpty") }}
          style={{ padding: space[16] }}
        />
      }
    >
      <SmoothScroll style={grow} scrollbar={false}>
        <View style={{ paddingVertical: space[4] }}>
          <Each of={props.entries} key={(entry) => entry.path}>
            {(entry) => (
              <View
                role="button"
                accessibilityLabel={entry().name}
                onPress={() => props.onOpen(entry().path)}
                hoverStyle={{ backgroundColor: c().selected }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  height: rowHeight(),
                  paddingHorizontal: space[12],
                  gap: space[8],
                  cursor: "pointer",
                }}
              >
                <Icon
                  name={entry().kind === "directory" ? "folder" : "file"}
                  size={icon.sm}
                  tone="muted"
                />
                <Label
                  variant="small"
                  lines={1}
                  style={{
                    flex: 1,
                    opacity: entry().hidden ? opacity.muted : 1,
                  }}
                >
                  {entry().name}
                </Label>
                <If when={entry().kind === "directory"}>
                  <Icon name="right" size={icon.sm} tone="muted" />
                </If>
              </View>
            )}
          </Each>
          <If when={props.truncated}>
            <View
              style={{
                paddingHorizontal: space[12],
                paddingVertical: space[8],
              }}
            >
              <Label variant="caption" tone="faint">
                {uiText("filesTruncated", { count: props.entries.length })}
              </Label>
            </View>
          </If>
        </View>
      </SmoothScroll>
    </If>
  );
}

/** How tall a preview image is drawn at, once its own size is known. */
const maxImageHeight = 280;

/** A picture file's preview: the image alone, drawn whole (`kind: "image"`).
 * One over the preview cap arrives without bytes and is said so instead. */
function ImageBody(props: {
  image: Extract<ProjectFileContent, { kind: "image" }>;
  name: string;
}) {
  return props.image.data === undefined ? (
    <EmptyState
      size="page"
      status="empty"
      loading={null}
      error={null}
      empty={{
        title: uiText("fileImageTooLarge", {
          name: props.name,
          size: formatFileSize(props.image.size),
        }),
      }}
      style={{ padding: space[16] }}
    />
  ) : (
    <SmoothScroll style={grow}>
      <View style={{ padding: space[16] }}>
        <Markdown
          document={{
            blocks: [
              {
                type: "paragraph",
                content: [
                  {
                    type: "image",
                    src: `data:${props.image.mime};base64,${props.image.data}`,
                    alt: props.name,
                  },
                ],
              },
            ],
          }}
        />
      </View>
    </SmoothScroll>
  );
}

/** The rendered view of a Markdown file's preview: the `Markdown` body, its
 * project-relative images read and drawn in place, its project-relative links
 * opened in the layer that holds the file and the rest opened outside, the
 * way the skills reader draws its documents. */
function MarkdownPreview(props: {
  projectId?: string;
  /** Read from anywhere on the machine (`readPath`): links and images may
   * also be absolute or `~`. */
  machine?: boolean;
  path: string;
  text: string;
  /** Opens a file this document linked to, in the layer that holds it. */
  onOpenPath: (path: string) => void;
}) {
  const c = colors();
  /** The link a press could not follow, if one could not be. */
  const refused = signal<string | undefined>(undefined);
  const press = (event: TextViewLinkPressEvent) => {
    const url = event.url;
    // A heading or footnote of this very document: nothing to follow.
    if (url.startsWith("#")) return;
    // A URL the platform can reach (`https://…`, `mailto:…`) goes outside; a
    // Windows drive letter is a path, not a scheme.
    if (/^[a-z][a-z0-9+.-]*:/i.test(url) && !/^[a-z]:/i.test(url)) {
      refused.set(undefined);
      void openLinkOrPickBrowser(url, { modifiers: event.modifiers });
      return;
    }
    const local = linkTarget(url);
    const target =
      resolveMarkdownLink(props.path, url) ??
      (props.machine && local.kind === "local" ? local.path : undefined);
    if (target) {
      refused.set(undefined);
      props.onOpenPath(target);
    } else {
      refused.set(uiText("fileLinkUnavailable", { link: url }));
    }
  };
  return (
    <View style={grow}>
      <SmoothScroll style={grow}>
        <View style={{ padding: space[12] }}>
          <Markdown
            value={props.text}
            onLinkPress={press}
            renderImage={({ src, alt }) => {
              const local = imageTarget(src);
              const image =
                resolveMarkdownImage(props.path, src) ??
                (props.machine && local.kind === "local"
                  ? local.path
                  : undefined);
              return image ? (
                <PreviewMarkdownImage
                  projectId={props.projectId}
                  machine={props.machine}
                  path={image}
                  name={src.split("/").pop() ?? src}
                  alt={alt}
                />
              ) : (
                <Label variant="small" tone="muted">
                  {alt || uiText("imageUnavailable")}
                </Label>
              );
            }}
          />
        </View>
      </SmoothScroll>
      <If when={refused()}>
        {(line) => (
          <View
            style={{
              paddingHorizontal: space[12],
              paddingVertical: space[8],
              borderTopWidth: 1,
              borderColor: c().border,
              backgroundColor: c().surface,
              flexShrink: 0,
            }}
          >
            <Label variant="caption" tone="muted">
              {line()}
            </Label>
          </View>
        )}
      </If>
    </View>
  );
}

/** One image of a Markdown preview, its bytes read from its machine the way
 * the file's own were. Until they arrive, and when they never do, its alt
 * text stands in; one over the preview cap is named with its size. */
function PreviewMarkdownImage(props: {
  projectId?: string;
  machine?: boolean;
  path: string;
  /** The image's own file name, for the oversize note. */
  name: string;
  alt?: string;
}) {
  const host = useHost();
  const projectId = computed(() => props.projectId);
  const image = signal<
    Extract<ProjectFileContent, { kind: "image" }> | undefined
  >(undefined);
  /** Its own height once loaded, within the box a preview gives an image. */
  const height = signal(160);
  effect(() => {
    const id = projectId();
    const path = props.path;
    let active = true;
    cleanup(() => {
      active = false;
    });
    image.set(undefined);
    const read = props.machine
      ? host.call<ProjectResults["readPath"]>("projects", "readPath", {
          path,
          ...(id === undefined ? {} : { projectId: id }),
        })
      : host.call<ProjectResults["readFile"]>("projects", "readFile", {
          projectId: id!,
          path,
        });
    void read
      .then((content) => {
        if (active && content.kind === "image") image.set(content);
      })
      .catch(() => {
        // An image that cannot be read leaves its alt text.
      });
  });
  const oversize = () => {
    const picture = image();
    return picture && picture.data === undefined
      ? uiText("fileImageTooLarge", {
          name: props.name,
          size: formatFileSize(picture.size),
        })
      : undefined;
  };
  return (
    <If
      when={image()?.data !== undefined ? image() : undefined}
      else={
        <Label variant="small" tone="muted">
          {oversize() ?? (props.alt || uiText("imageUnavailable"))}
        </Label>
      }
    >
      {(picture) => (
        <Image
          accessibilityLabel={props.alt || props.name}
          fadeDuration={0}
          src={`data:${picture().mime};base64,${picture().data}`}
          style={{ width: "100%", height: height(), objectFit: "contain" }}
          onLoad={(event) => {
            if (event.size.width <= 0 || event.size.height <= 0) return;
            height.set(Math.min(maxImageHeight, event.size.height));
          }}
        />
      )}
    </If>
  );
}
