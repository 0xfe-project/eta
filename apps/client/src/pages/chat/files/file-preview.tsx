import type {
  ProjectFileContent,
  ProjectResults,
  ProjectView,
} from "@eta/client-contracts";
import type { TextViewImage } from "nsh/base";
import type { Layout } from "../../../components";
import { cleanup, computed, effect, Image, signal, View } from "nsh";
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
import { CopyButton } from "../../../ui";
import { fencedCode, formatFileSize, languageForPath } from "./format";
import { remoteImageSrc, sanitizePreviewMarkdown } from "./html";
import { codeLanguage, previewKind } from "./preview";

/** Desktop preview modal height. */
const previewHeight = "80%" as const;
/** Cap on a remote image in the preview, taller than a banner and still on the grid. */
const previewImageMaxHeight = 280;
/** Leading window read by the host for large text files (matches `MAX_PREVIEW_BYTES`). */
const maxPreviewBytes = 256 * 1024;

/**
 * A remote image loads. A project-relative one (`public/Eta-Banner.png`) has no
 * bytes on this preview, so its alt stands in and the paragraph around it stays.
 */
function PreviewImage(props: { image: TextViewImage }) {
  const src = remoteImageSrc(props.image.src);
  if (src) {
    return (
      <Image
        accessibilityLabel={props.image.alt || undefined}
        src={src}
        fadeDuration={0}
        style={{
          width: props.image.width,
          height: props.image.height,
          maxWidth: "100%",
          maxHeight: previewImageMaxHeight,
          objectFit: "contain",
        }}
      />
    );
  }
  return (
    <Label variant="small" tone="muted">
      {props.image.alt || uiText("imageUnavailable")}
    </Label>
  );
}

/** Read-only modal preview for one file inside a project. */
export function ProjectFilePreview(props: {
  project: ProjectView;
  path: string;
  layout: Layout;
  onMention?: (path: string) => void;
  onClose: () => void;
}) {
  const host = useHost();
  const phone = () => props.layout === "phone";
  const content = signal<ProjectFileContent | undefined>(undefined);
  const loading = signal(true);
  const error = signal<unknown>(undefined);
  const attempt = signal(0);
  // The project row is replaced on every host push. The id string is not, so a
  // push does not blank the preview or read the file again.
  const projectId = computed(() => props.project.id);
  const filePath = computed(() => props.path);
  let seen = "";

  effect(() => {
    const id = projectId();
    const path = filePath();
    void attempt();
    const place = `${id}\0${path}`;
    const moved = place !== seen;
    if (moved) {
      seen = place;
      content.set(undefined);
      loading.set(true);
    }
    let active = true;
    cleanup(() => {
      active = false;
    });
    error.set(undefined);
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

  const fileName = () => props.path.split("/").pop() ?? props.path;
  const subtitle = () => {
    const data = content();
    const parts = [props.path];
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
          <CopyButton
            value={props.path}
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
                props.onMention?.(props.path);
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
                  <TextPreview
                    path={props.path}
                    text={textFile().text}
                    truncated={textFile().truncated}
                    size={textFile().size}
                  />
                </If>
              );
            }}
          </If>
        )}
      </If>
    </Modal>
  );
}

/**
 * Markdown opens rendered and can switch to highlighted source. Other text is
 * the highlighted source. The mode resets when another file is opened.
 */
function TextPreview(props: {
  path: string;
  text: string;
  truncated: boolean;
  size: number;
}) {
  const c = colors();
  const markdown = () => previewKind(props.path, false) === "markdown";
  const source = signal(false);
  let shown = "";
  effect(() => {
    const path = props.path;
    if (path === shown) return;
    shown = path;
    source.set(false);
  });
  const language = () => codeLanguage(props.path);
  return (
    <View style={grow}>
      <If when={markdown()}>
        <View
          style={{
            ...row,
            justifyContent: "flex-end",
            paddingRight: space[12],
            flexShrink: 0,
          }}
        >
          <Button
            label={
              source() ? uiText("filesShowRendered") : uiText("filesShowSource")
            }
            tone="ghost"
            onPress={() => source.set(!source())}
          />
        </View>
      </If>
      <SmoothScroll style={grow}>
        <View style={{ padding: space[12] }}>
          <If
            when={markdown() && !source()}
            else={
              <codeText.View
                variant="small"
                label={language()?.label}
                text={{
                  text: fencedCode(props.text, languageForPath(props.path)),
                }}
              />
            }
          >
            <Markdown
              value={sanitizePreviewMarkdown(props.text)}
              html
              dense
              renderImage={(image) => <PreviewImage image={image} />}
            />
          </If>
        </View>
      </SmoothScroll>
      <If when={props.truncated}>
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
              total: formatFileSize(props.size),
            })}
          </Label>
        </View>
      </If>
    </View>
  );
}
