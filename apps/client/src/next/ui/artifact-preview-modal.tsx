import { effect, signal, View, WebView } from "nsh";
import { useText } from "../../i18n";
import { useHost } from "../../services/host";
import {
  openArtifactInBrowser,
  resolveArtifactPreviewUrl,
} from "../../shared/preview-url";
import {
  colors,
  focusRing,
  grow,
  nextElevation,
  row,
} from "../../shared/theme";
import { control, radius, space } from "../../shared/tokens";
import { KubaiIcon } from "./kubai-icon";
import { Modal } from "./modal";
import { NextText } from "./text";

const artifactModalWidth = 780;
// design-value: artifact preview modal height
const artifactModalHeight = "78%";
const previewFrameHeight = 480;

/**
 * Shared artifact preview modal for `src/next/` pages (Chat and Tasks).
 */
export function ArtifactPreviewModal(props: {
  artifact: { id: string; title: string };
  version?: number;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const url = signal<string | undefined>(undefined);
  const loading = signal(true);

  effect(() => {
    const id = props.artifact.id;
    const version = props.version;
    loading.set(true);
    void resolveArtifactPreviewUrl(host, id, version)
      .then((resolved) => {
        url.set(resolved?.href);
        loading.set(false);
      })
      .catch(() => {
        loading.set(false);
      });
  });

  return (
    <Modal
      testID="next-artifact-preview-modal"
      title={props.artifact.title}
      subtitle={props.version !== undefined ? `v${props.version}` : undefined}
      width={artifactModalWidth}
      panelStyle={{ height: artifactModalHeight }}
      headerActions={
        <View
          role="button"
          accessibilityLabel={text("nextOpenInBrowser")}
          onPress={(event) =>
            void host.action(() =>
              openArtifactInBrowser(host, props.artifact.id, props.version, {
                modifiers: event?.modifiers,
              }),
            )
          }
          hoverStyle={{ backgroundColor: c().selected }}
          focusVisibleStyle={focusRing(c())}
          style={{
            ...row,
            gap: space[4],
            height: control.sm,
            paddingHorizontal: space[8],
            borderRadius: radius.md,
            cursor: "pointer",
          }}
        >
          <KubaiIcon name="external" sm />
          <NextText variant="caption" tone="mutedInk">
            {text("nextOpen")}
          </NextText>
        </View>
      }
      onClose={props.onClose}
    >
      <If
        when={!loading() ? url() : undefined}
        else={
          <View style={{ paddingVertical: space[32], alignItems: "center" }}>
            <NextText variant="small" tone="muted">
              {loading() ? text("nextLoading") : text("nextNoPreview")}
            </NextText>
          </View>
        }
      >
        {(href) => (
          <View
            style={{
              height: previewFrameHeight,
              borderRadius: radius.lg,
              overflow: "hidden",
              ...nextElevation(c()).surfaceStyle,
            }}
          >
            <WebView src={href()} incognito style={grow} />
          </View>
        )}
      </If>
    </Modal>
  );
}
