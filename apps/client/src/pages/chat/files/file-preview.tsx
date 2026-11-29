import type {
  ProjectFileContent,
  ProjectResults,
  ProjectView,
} from "@eta/client-contracts";
import type { Layout } from "../../../components";
import { PROJECT_FILE_LIMITS } from "@eta/client-contracts";
import { resource, View } from "nsh";
import { Editor } from "nsh/base";
import { basename } from "pathe";
import prettyBytes from "pretty-bytes";
import {
  Button,
  colors,
  DetailSkeleton,
  dialogWidth,
  Fonts,
  grow,
  Label,
  Modal,
  monoFontFamily,
  row,
  textFaces,
  textStyle,
} from "../../../components";
import { EmptyState } from "../../../components/empty-state";
import { control, space } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import { CopyButton } from "../../../ui";

/** Desktop preview modal height. */
const previewHeight = "80%" as const;
/** Sizes in KiB / MiB: the preview window is 256 KiB, not 262 kB. */
const size = (bytes: number) => prettyBytes(bytes, { binary: true });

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
  const fonts = Fonts();
  const type = textFaces();
  const file = resource(
    () => ({ projectId: props.project.id, path: props.path }),
    (source) =>
      host.call<ProjectResults["readFile"]>("projects", "readFile", source),
  );
  // The value stays while another file loads: only the one asked for is shown.
  const content = () => (!file.loading() && !file.error() ? file() : undefined);

  const fileName = () => basename(props.path);
  const subtitle = () => {
    const data = content();
    return data ? `${props.path} · ${size(data.size)}` : props.path;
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
        when={content()}
        else={
          <EmptyState
            size="page"
            status={file.error() ? "error" : "loading"}
            loading={<DetailSkeleton label={uiText("fileLoading")} />}
            error={{
              title: uiText("fileLoadError"),
              description: file.error() ? problemText(file.error()) : undefined,
              retry: file.refetch,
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
                    <Editor
                      value={textFile().text}
                      language={fileName()}
                      readOnly
                      lineNumbers
                      softWrap
                      accessibilityLabel={props.path}
                      fontFamily={monoFontFamily(fonts())}
                      {...textStyle(type("small"))}
                      style={grow}
                    />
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
                          shown: size(PROJECT_FILE_LIMITS.previewBytes),
                          total: size(textFile().size),
                        })}
                      </Label>
                    </View>
                  </If>
                </View>
              );
            }}
          </If>
        )}
      </If>
    </Modal>
  );
}
