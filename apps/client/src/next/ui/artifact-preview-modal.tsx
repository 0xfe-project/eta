import { effect, signal, View, WebView, windowSize } from "nsh";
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

const artifactModalMargin = 64;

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
      width={Math.max(0, windowSize().width - artifactModalMargin)}
      scroll={false}
      panelStyle={{
        height: Math.max(0, windowSize().height - artifactModalMargin),
        maxHeight: "100%",
      }}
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
          <View
            style={{
              flex: 1,
              minHeight: 0,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <NextText variant="small" tone="muted">
              {loading() ? text("nextLoading") : text("nextNoPreview")}
            </NextText>
          </View>
        }
      >
        {(href) => (
          <View
            testID="next-artifact-preview-frame"
            style={{
              flex: 1,
              minHeight: 0,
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
