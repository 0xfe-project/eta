import type {
  ProjectFileContent,
  ProjectResults,
  ProjectView,
} from "@eta/client-contracts";
import type { TextViewLinkPressEvent } from "nsh/base";
import type { Layout } from "../../../components";
import { cleanup, computed, effect, Image, openUrl, signal, View } from "nsh";
import {
  Button,
  colors,
  DetailSkeleton,
  dialogWidth,
  grow,
  Label,
  Markdown,
  Modal,
  row,
  SmoothScroll,
} from "../../../components";
import { EmptyState } from "../../../components/empty-state";
import { codeText } from "../../../components/eta-editor";
import { control, space } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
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

/** Read-only modal preview for one file inside a project. */
export function ProjectFilePreview(props: {
  project: ProjectView;
  path: string;
  layout: Layout;
  onMention?: (path: string) => void;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const phone = () => props.layout === "phone";
  const content = signal<ProjectFileContent | undefined>(undefined);
  const loading = signal(true);
  const error = signal<unknown>(undefined);
  const attempt = signal(0);
  /** `source` (highlighted text) or `preview` (rendered Markdown); only a
   * Markdown file offers both, and source is where one always opens. */
  const mode = signal<"source" | "preview">("source");
  // The project row is replaced on every host push. The id and the path are
  // not, so a push does not blank the preview or read the file again.
  const projectId = computed(() => props.project.id);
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
    loading.set(true);
    error.set(undefined);
    content.set(undefined);
    mode.set(landPreview() ? "preview" : "source");
    void host
      .call<ProjectResults["readFile"]>("projects", "readFile", {
        projectId: id,
        path,
      })
      .then((result) => {
        if (!active) return;
        content.set(result);
        loading.set(false);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        error.set(cause);
        loading.set(false);
      });
  });

  const fileName = () => activePath().split("/").pop() ?? activePath();
  const subtitle = () => {
    const data = content();
    const parts = [activePath()];
    if (data) parts.push(formatFileSize(data.size));
    return parts.join(" · ");
  };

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
          <If when={isMarkdownPath(activePath())}>
            <Segmented
              options={[
                { value: "source", label: uiText("fileSourceView") },
                { value: "preview", label: uiText("filePreviewView") },
              ]}
              value={mode()}
              onChange={mode.set}
            />
          </If>
          <CopyButton
            value={activePath()}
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
        when={!loading() && !error() ? content() : undefined}
        else={
          <EmptyState
            size="page"
            status={loading() ? "loading" : "error"}
            loading={<DetailSkeleton label={uiText("fileLoading")} />}
            error={{
              title: uiText("fileLoadError"),
              description: error() ? problemText(error()) : undefined,
              retry: () => attempt.set(attempt() + 1),
            }}
            empty={{ title: uiText("fileEmpty") }}
            style={{ padding: space[16] }}
          />
        }
      >
        {(loaded) => (
          <>
            <If
              when={
                loaded().kind === "image"
                  ? (loaded() as Extract<ProjectFileContent, { kind: "image" }>)
                  : undefined
              }
            >
              {(image) => <ImageBody image={image()} name={fileName()} />}
            </If>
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
                  loaded() as Extract<ProjectFileContent, { kind: "text" }>;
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
                            <SmoothScroll style={grow}>
                              <View style={{ padding: space[12] }}>
                                <codeText.View
                                  variant="small"
                                  text={{
                                    text: fencedCode(
                                      textFile().text,
                                      languageForPath(props.path),
                                    ),
                                  }}
                                />
                              </View>
                            </SmoothScroll>
                          }
                        >
                          {() => (
                            <MarkdownPreview
                              project={props.project}
                              path={activePath()}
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
          </>
        )}
      </If>
    </Modal>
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
  project: ProjectView;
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
      void openUrl(url);
      return;
    }
    const target = resolveMarkdownLink(props.path, url);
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
              const image = resolveMarkdownImage(props.path, src);
              return image ? (
                <PreviewMarkdownImage
                  project={props.project}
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
  project: ProjectView;
  path: string;
  /** The image's own file name, for the oversize note. */
  name: string;
  alt?: string;
}) {
  const host = useHost();
  const projectId = computed(() => props.project.id);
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
    void host
      .call<ProjectResults["readFile"]>("projects", "readFile", {
        projectId: id,
        path,
      })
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
