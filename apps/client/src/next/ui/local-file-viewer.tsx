import type {
  MachinePathContent,
  MachineView,
  ProjectFileContent,
  ProjectFileEntry,
} from "@eta/client-contracts";
import type { ScrollRef, ViewRef } from "nsh";
import type { TextViewLinkPressEvent } from "nsh/base";
import type { ViewedPicture } from "../../shared/picture-viewer-state";
import {
  cleanup,
  Clipboard,
  computed,
  effect,
  Image,
  keymap,
  reduceMotion,
  safeArea,
  Scroll,
  signal,
  untracked,
  Video,
  View,
} from "nsh";
import { TextView } from "nsh/base";
import { useQuery } from "tanstack-query-nsh";
import { projectsApi } from "../../api/domains/projects";
import { useTransport } from "../../api/transport";
import { uiText } from "../../i18n";
import { LocalFiles, pathPreviewSupport } from "../../services/local-files";
import { baseName, parentPath } from "../../services/local-target";
import { problemText } from "../../services/problem-text";
import { openLinkOrPickBrowser } from "../../shared/browsers";
import { onThisMachine } from "../../shared/diagnostics-format";
import {
  fileIconUrl,
  formatFileSize,
  isMarkdownPath,
} from "../../shared/file-format";
import {
  formatFilePreviewSubtitle,
  MAX_PREVIEW_BYTES,
  resolvePreviewImageTarget,
  resolvePreviewLinkAction,
} from "../../shared/file-preview-helpers";
import { motion, passing } from "../../shared/motion";
import {
  fitPictureBox,
  getKnownPictureSize,
  setKnownPictureSize,
} from "../../shared/picture-viewer-state";
import { macTitleBarTop, screenInsets } from "../../shared/safe-area";
import { createLightboxGesture } from "../../shared/sheet-gesture";
import { fileDialogsAvailable, revealSaved } from "../../shared/system-save";
import {
  colors,
  fill,
  focusRing,
  fontFamily,
  Fonts,
  grow,
  light,
  monoFontFamily,
  nextElevation,
  nextMonoFont,
  nextSansFont,
  row,
  textFaces,
} from "../../shared/theme";
import { showToast } from "../../shared/toast-store";
import {
  border,
  control,
  icon,
  opacity,
  radius,
  space,
  weight,
} from "../../shared/tokens";
import { KubaiIcon } from "./kubai-icon";
import { NextEmptyState } from "./load-state";
import { buildNextMarkdownStyles, useNextCodeBlockActions } from "./markdown";
import { Modal, NextFullscreenOverlay } from "./modal";
import { NextScroll } from "./scroll";
import { SegControl } from "./seg-control";
import { NextDetailSkeleton } from "./skeleton";
import { NextText } from "./text";

const fallbackWidth = 240;
const fallbackHeight = 160;
const placeholderMinWidth = 160;
const placeholderMinHeight = 96;
const fileViewerWidth = 840;
const fileViewerHeight = "80%" as const;
const lineNumWidth = 44;
const maxPreviewImageHeight = 280;
const placeholderImageHeight = 160;
const lightboxBarMaxWidth = 720;

export type LightboxPicture = ViewedPicture & { load?: () => void };

function NextLightboxImage(props: {
  picture: LightboxPicture;
  maxWidth: number;
  maxHeight: number;
  actual?: boolean;
  onZoom?: () => void;
}) {
  const c = colors();
  const size = signal(getKnownPictureSize(props.picture.key));
  effect(() => props.picture.load?.());
  const box = () => {
    const known = size();
    if (!known) {
      return {
        width: Math.min(fallbackWidth, props.maxWidth || fallbackWidth),
        height: Math.min(fallbackHeight, props.maxHeight || fallbackHeight),
      };
    }
    return props.actual
      ? known
      : fitPictureBox(
          known,
          props.maxWidth || known.width,
          props.maxHeight || known.height,
        );
  };

  return (
    <If
      when={props.picture.src()}
      else={
        <View
          style={{
            minWidth: Math.min(
              placeholderMinWidth,
              props.maxWidth || placeholderMinWidth,
            ),
            minHeight: Math.min(
              placeholderMinHeight,
              props.maxHeight || placeholderMinHeight,
            ),
            padding: space[12],
            borderRadius: radius.lg,
            ...nextElevation(c()).surfaceStyle,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <NextText variant="caption" tone="muted">
            {props.picture.failed()
              ? uiText("pictureFailed")
              : props.picture.caption}
          </NextText>
        </View>
      }
    >
      {(src) => (
        <Image
          src={src()}
          fadeDuration={0}
          accessibilityLabel={props.picture.caption}
          testID={props.onZoom ? "picture-image" : undefined}
          onPress={props.onZoom}
          style={{
            ...box(),
            objectFit: "contain",
            flexShrink: 0,
            cursor: props.onZoom
              ? props.actual
                ? "zoom-out"
                : "zoom-in"
              : undefined,
          }}
          onLoad={(event) => {
            if (event.size.width <= 0 || event.size.height <= 0) return;
            setKnownPictureSize(props.picture.key, event.size);
            size.set(event.size);
          }}
        />
      )}
    </If>
  );
}

function NextLightboxOverlay(props: {
  pictures: () => readonly LightboxPicture[];
  index: () => number;
  onIndex: (index: number | undefined) => void;
  testID?: string;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const surface = screenInsets();
  const baseInsets = () => {
    const root = safeArea();
    const s = surface();
    return {
      top: Math.max(root.top, s.top),
      right: Math.max(root.right, s.right),
      bottom: Math.max(root.bottom, s.bottom),
      left: Math.max(root.left, s.left),
    };
  };
  const topPad = () => {
    const titleTop = macTitleBarTop();
    return Math.max(
      baseInsets().top + space[16],
      titleTop > 0 ? titleTop + space[8] : 0,
    );
  };
  const actual = signal(false);
  const stage = signal({ width: 0, height: 0 });
  const count = () => props.pictures().length;
  const picture = () => props.pictures()[props.index()]!;

  const step = (by: number) => {
    const next = props.index() + by;
    if (next < 0 || next >= count()) return;
    actual.set(false);
    props.onIndex(next);
  };

  const gesture = createLightboxGesture({
    enabled: () => !actual(),
    canPrev: () => props.index() > 0,
    canNext: () => props.index() < count() - 1,
    stageHeight: () => stage().height,
    onStep: step,
    onDismiss: () => props.onIndex(undefined),
    onZoom: () => actual.update((was) => !was),
  });

  const enterBackdrop = passing();
  if (!reduceMotion()) {
    void enterBackdrop.play({
      keyframes: { opacity: [0, 1] },
      duration: motion.dialogIn.window,
      easing: motion.open,
    });
  }

  const unbindKeys = keymap.bind(
    { left: () => step(-1), right: () => step(1) },
    { when: "always", overFocused: true },
  );
  cleanup(() => {
    if (typeof unbindKeys === "function") unbindKeys();
  });

  return (
    <NextFullscreenOverlay
      dismissible
      overFocused
      onDismiss={() => props.onIndex(undefined)}
    >
      <View
        testID={props.testID ?? "next-lightbox"}
        {...gesture.backdropHandlers}
        focusable={false}
        role="dialog"
        accessibilityLabel={uiText("pictureTitle", {
          index: props.index() + 1,
          count: count(),
        })}
        style={{
          ...fill,
          paddingTop: topPad(),
          paddingBottom: Math.max(space[16], baseInsets().bottom + space[16]),
          paddingLeft: baseInsets().left + space[16],
          paddingRight: baseInsets().right + space[16],
          gap: space[12],
          // design-value: dark glass lightbox backdrop for crisp contrast in both light and dark themes
          backgroundColor: "rgba(10, 10, 12, 0.92)",
          ...enterBackdrop.style(),
          ...gesture.backdropStyle,
        }}
      >
        <View
          {...gesture.panHandlers}
          role="button"
          testID="picture-stage"
          accessibilityLabel={picture().caption}
          accessibilityState={{ selected: actual() }}
          focusable={false}
          onLayout={(event) =>
            stage.set({
              width: event.bounds.size.width,
              height: event.bounds.size.height,
            })
          }
          onPress={gesture.onStagePress}
          style={{
            flex: 1,
            minHeight: 0,
            alignItems: "center",
            justifyContent: "center",
            overflow: "hidden",
            cursor: "default",
            ...gesture.stageStyle,
          }}
        >
          <Each of={[`${picture().key}:${actual()}`]}>
            {() => (
              <If
                when={actual()}
                else={
                  <NextLightboxImage
                    picture={picture()}
                    onZoom={gesture.onZoom}
                    maxWidth={stage().width}
                    maxHeight={stage().height}
                  />
                }
              >
                <NextScroll style={fill} contentStyle={{ flexGrow: 1 }}>
                  <Scroll horizontal contentStyle={{ flexGrow: 1 }}>
                    <NextLightboxImage
                      picture={picture()}
                      onZoom={gesture.onZoom}
                      maxWidth={stage().width}
                      maxHeight={stage().height}
                      actual
                    />
                  </Scroll>
                </NextScroll>
              </If>
            )}
          </Each>
        </View>

        {/* The toolbar takes its own presses, including the space between buttons. */}
        <View
          focusable={false}
          onPress={() => {}}
          style={{
            ...row,
            alignSelf: "center",
            width: "100%",
            maxWidth: lightboxBarMaxWidth,
            gap: space[8],
            paddingVertical: space[8],
            paddingHorizontal: space[12],
            borderRadius: radius.lg,
            ...el().popoverStyle,
          }}
        >
          <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
            <If when={picture().description}>
              {(desc) => (
                <NextText
                  variant="small"
                  tone="ink"
                  weight={weight.medium}
                  lines={2}
                >
                  {desc()}
                </NextText>
              )}
            </If>
            <NextText variant="caption" tone="mutedInk" mono lines={1}>
              {`${count() > 1 ? `${props.index() + 1} / ${count()} · ` : ""}${picture().caption}`}
            </NextText>
          </View>
          <View
            testID="next-lightbox-zoom-btn"
            role="button"
            accessibilityLabel={actual() ? "Fit to screen" : "Actual size"}
            onPress={() => actual.update((was) => !was)}
            hoverStyle={{ backgroundColor: el().cardHover }}
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              gap: space[4],
              height: control.sm,
              paddingHorizontal: space[8],
              borderRadius: radius.md,
              ...el().cardStyle,
              cursor: "pointer",
            }}
          >
            <KubaiIcon name={actual() ? "zoomOut" : "zoomIn"} sm />
            <NextText variant="caption" tone="ink" mono tabular>
              {actual() ? "100%" : "Fit"}
            </NextText>
          </View>
          <If when={count() > 1}>
            <View
              role="button"
              accessibilityLabel={uiText("previous")}
              accessibilityState={{ disabled: props.index() === 0 }}
              onPress={props.index() === 0 ? undefined : () => step(-1)}
              hoverStyle={
                props.index() === 0
                  ? undefined
                  : { backgroundColor: el().cardHover }
              }
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                gap: space[4],
                height: control.sm,
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                ...el().cardStyle,
                opacity: props.index() === 0 ? opacity.disabled : 1,
                cursor: props.index() === 0 ? "default" : "pointer",
              }}
            >
              <KubaiIcon name="back" sm />
              <NextText variant="caption" tone="ink" weight={weight.medium}>
                {uiText("previous")}
              </NextText>
            </View>
            <View
              role="button"
              accessibilityLabel={uiText("next")}
              accessibilityState={{ disabled: props.index() === count() - 1 }}
              onPress={
                props.index() === count() - 1 ? undefined : () => step(1)
              }
              hoverStyle={
                props.index() === count() - 1
                  ? undefined
                  : { backgroundColor: el().cardHover }
              }
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                gap: space[4],
                height: control.sm,
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                ...el().cardStyle,
                opacity: props.index() === count() - 1 ? opacity.disabled : 1,
                cursor: props.index() === count() - 1 ? "default" : "pointer",
              }}
            >
              <NextText variant="caption" tone="ink" weight={weight.medium}>
                {uiText("next")}
              </NextText>
              <KubaiIcon name="right" sm />
            </View>
          </If>
          <View
            role="button"
            accessibilityLabel={uiText("close")}
            onPress={() => props.onIndex(undefined)}
            hoverStyle={{ backgroundColor: el().cardHover }}
            focusVisibleStyle={focusRing(c())}
            style={{
              width: control.sm,
              height: control.sm,
              borderRadius: radius.md,
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <KubaiIcon name="close" sm />
          </View>
        </View>
      </View>
    </NextFullscreenOverlay>
  );
}

/**
 * Fullscreen Next UI image viewer with dark glass chrome, rounded elevated
 * bottom control bar, 1:1 / Fit toggle, keyboard/swipe navigation, and
 * `NotificationDepth` overlay integration.
 */
export function NextLightbox(props: {
  pictures: () => readonly LightboxPicture[];
  index: () => number | undefined;
  onIndex: (index: number | undefined) => void;
  testID?: string;
}) {
  return (
    <If when={props.index() !== undefined && props.pictures().length > 0}>
      <NextLightboxOverlay
        pictures={props.pictures}
        index={() =>
          Math.min(props.index() ?? 0, Math.max(0, props.pictures().length - 1))
        }
        onIndex={props.onIndex}
        testID={props.testID}
      />
    </If>
  );
}

function NextSourceView(props: { text: string; path: string; line?: number }) {
  const c = colors();
  const el = () => nextElevation(c());
  let scroll: ScrollRef | undefined;
  const markedY = signal<number | undefined>(undefined);
  const sourceLines = () => props.text.replace(/\n+$/, "").split("\n");
  const targetLine = () =>
    props.line !== undefined &&
    props.line >= 1 &&
    props.line <= sourceLines().length
      ? props.line
      : undefined;

  let scrolled = false;
  effect(() => {
    void props.path;
    void props.line;
    scrolled = false;
    markedY.set(undefined);
  });
  effect(() => {
    const y = markedY();
    if (y === undefined || scrolled || !scroll) return;
    scrolled = true;
    scroll.scrollTo({ y: Math.max(0, y - 120), animated: false });
  });

  return (
    <NextScroll
      style={grow}
      ref={(node) => {
        scroll = node;
      }}
    >
      <View
        testID="next-file-source-viewer"
        style={{
          ...el().surfaceStyle,
          borderRadius: radius.lg,
          paddingVertical: space[12],
        }}
      >
        <Scroll horizontal scrollbar={false}>
          <View style={{ minWidth: "100%" }}>
            <Each of={sourceLines()}>
              {(textLine, idx) => {
                const lineNum = () => idx() + 1;
                const marked = () => targetLine() === lineNum();
                return (
                  <View
                    testID={marked() ? "file-line-mark" : undefined}
                    accessibilityLabel={
                      marked()
                        ? uiText("fileLineMarked", { line: lineNum() })
                        : undefined
                    }
                    onLayout={
                      marked()
                        ? (event) => markedY.set(event.bounds.origin.y)
                        : undefined
                    }
                    hoverStyle={
                      marked()
                        ? undefined
                        : { backgroundColor: c().selectedSoft }
                    }
                    style={{
                      ...row,
                      alignItems: "flex-start",
                      paddingHorizontal: space[12],
                      borderLeftWidth: border.thick,
                      borderColor: marked() ? c().blue : "transparent",
                      backgroundColor: marked() ? c().blueFill : "transparent",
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
                      <NextText
                        variant="caption"
                        tone={marked() ? "blue" : "faint"}
                        weight={marked() ? weight.strong : weight.regular}
                        mono
                        tabular
                      >
                        {lineNum()}
                      </NextText>
                    </View>
                    <NextText variant="caption" tone="ink" mono>
                      {textLine() || " "}
                    </NextText>
                  </View>
                );
              }}
            </Each>
          </View>
        </Scroll>
      </View>
    </NextScroll>
  );
}

function NextDirectoryEntries(props: {
  entries: ProjectFileEntry[];
  truncated: boolean;
  onOpen: (path: string) => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  return (
    <If
      when={props.entries.length > 0}
      else={
        <NextEmptyState
          size="page"
          status="empty"
          loading={null}
          error={null}
          empty={{ title: uiText("filesEmpty") }}
          style={{ padding: space[16] }}
        />
      }
    >
      <NextScroll style={grow} scrollbar={false}>
        <View style={{ gap: space[2], paddingVertical: space[4] }}>
          <Each of={props.entries} key={(entry) => entry.path}>
            {(entry) => (
              <View
                role="button"
                accessibilityLabel={entry().name}
                onPress={() => props.onOpen(entry().path)}
                hoverStyle={{ backgroundColor: el().cardHover }}
                focusVisibleStyle={focusRing(c(), "inset")}
                style={{
                  ...row,
                  height: control.lg,
                  paddingHorizontal: space[12],
                  gap: space[8],
                  borderRadius: radius.md,
                  cursor: "pointer",
                }}
              >
                <KubaiIcon
                  name={entry().kind === "directory" ? "folder" : "file"}
                  sm
                />
                <NextText
                  variant="small"
                  lines={1}
                  style={{
                    flex: 1,
                    opacity: entry().hidden ? opacity.muted : 1,
                  }}
                >
                  {entry().name}
                </NextText>
                <If when={entry().kind === "directory"}>
                  <KubaiIcon name="right" sm />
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
              <NextText variant="caption" tone="faint">
                {uiText("filesTruncated", { count: props.entries.length })}
              </NextText>
            </View>
          </If>
        </View>
      </NextScroll>
    </If>
  );
}

function PreviewMarkdownImage(props: {
  projectId?: string;
  machine?: boolean;
  path: string;
  name: string;
  alt?: string;
}) {
  const transport = useTransport();
  const projectId = computed(() => props.projectId);
  const height = signal(placeholderImageHeight);
  const imgQuery = useQuery(() =>
    props.machine
      ? projectsApi.queries.readPath(transport, props.path, projectId(), {
          errorPolicy: "silent",
        })
      : projectsApi.queries.readFile(transport, projectId() ?? "", props.path, {
          errorPolicy: "silent",
        }),
  );
  const image = ():
    | Extract<ProjectFileContent, { kind: "image" }>
    | undefined => {
    const content = imgQuery.data();
    return content?.kind === "image" ? content : undefined;
  };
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
        <NextText variant="small" tone="muted">
          {oversize() ?? (props.alt || uiText("imageUnavailable"))}
        </NextText>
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
            height.set(Math.min(maxPreviewImageHeight, event.size.height));
          }}
        />
      )}
    </If>
  );
}

function NextMarkdownPreview(props: {
  projectId?: string;
  machine?: boolean;
  path: string;
  text: string;
  onOpenPath: (path: string) => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const fonts = Fonts();
  const face = textFaces();
  const refused = signal<string | undefined>(undefined);
  let rootRef: ViewRef | undefined;
  const codeActions = useNextCodeBlockActions(() => rootRef);

  const styles = computed(() =>
    buildNextMarkdownStyles(
      c(),
      fontFamily(fonts().interface, nextSansFont),
      monoFontFamily(fonts(), nextMonoFont),
      face,
      "small",
    ),
  );

  const press = (event: TextViewLinkPressEvent) => {
    const action = resolvePreviewLinkAction(
      props.path,
      event.url,
      props.machine,
    );
    if (action.kind === "anchor") return;
    if (action.kind === "external") {
      refused.set(undefined);
      void openLinkOrPickBrowser(action.url, { modifiers: event.modifiers });
      return;
    }
    if (action.kind === "path") {
      refused.set(undefined);
      props.onOpenPath(action.path);
      return;
    }
    refused.set(uiText("fileLinkUnavailable", { link: event.url }));
  };

  return (
    <View style={grow}>
      <NextScroll style={grow}>
        <View
          ref={(node) => {
            rootRef = node;
          }}
          testID="next-file-markdown-preview"
          style={{
            ...el().surfaceStyle,
            borderRadius: radius.lg,
            padding: space[16],
          }}
        >
          <TextView
            markdown={props.text}
            options={{ html: false }}
            selectable
            links="report"
            onLinkPress={press}
            styles={styles()}
            codeBlockActions={codeActions.actions()}
            renderCodeBlockAction={codeActions.renderAction}
            onCodeBlockAction={codeActions.onAction}
            renderImage={({ src, alt }) => {
              const image = resolvePreviewImageTarget(
                props.path,
                src,
                props.machine,
              );
              return image ? (
                <PreviewMarkdownImage
                  projectId={props.projectId}
                  machine={props.machine}
                  path={image}
                  name={src.split("/").pop() ?? src}
                  alt={alt}
                />
              ) : (
                <NextText variant="small" tone="muted">
                  {alt || uiText("imageUnavailable")}
                </NextText>
              );
            }}
          />
        </View>
      </NextScroll>
      <If when={refused()}>
        {(line) => (
          <View
            style={{
              marginTop: space[8],
              paddingHorizontal: space[12],
              paddingVertical: space[8],
              borderRadius: radius.md,
              ...el().surfaceStyle,
              flexShrink: 0,
            }}
          >
            <NextText variant="caption" tone="muted">
              {line()}
            </NextText>
          </View>
        )}
      </If>
    </View>
  );
}

function NextVideoPreview(props: {
  video: Extract<ProjectFileContent, { kind: "video" }>;
  origin?: string;
}) {
  const failed = signal(false);
  effect(() => {
    void props.video.url;
    failed.set(false);
  });
  const src = () =>
    props.origin
      ? new URL(props.video.url, props.origin).toString()
      : props.video.url;

  return (
    <View
      style={{
        flex: 1,
        minHeight: 0,
        borderRadius: radius.lg,
        overflow: "hidden",
        backgroundColor: failed() ? "transparent" : light.ink,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <If
        when={!failed()}
        else={
          <NextText variant="small" tone="muted" style={{ padding: space[16] }}>
            {uiText("videoFailed")}
          </NextText>
        }
      >
        <Video
          testID="file-video-player"
          src={src()}
          controls
          paused
          onError={() => failed.set(true)}
          style={{ ...fill, backgroundColor: light.ink, objectFit: "contain" }}
        />
      </If>
    </View>
  );
}

export function NextFilePreviewModal(props: {
  path: string;
  projectId?: string;
  line?: number;
  machine?: boolean;
  onMention?: (path: string) => void;
  onClose: () => void;
}) {
  const transport = useTransport();
  const { host } = transport;
  const c = colors();
  const el = () => nextElevation(c());
  const mode = signal<"source" | "preview">("source");
  const projectId = computed(() => props.projectId);
  const filePath = computed(() => props.path);
  const activePath = signal(props.path);
  const landPreview = signal(false);

  effect(() => {
    activePath.set(filePath());
    landPreview.set(false);
  });
  effect(() => {
    void activePath();
    mode.set(untracked(landPreview) ? "preview" : "source");
  });

  const onMachine = () => props.machine !== false;
  const support = computed(() =>
    onMachine() ? pathPreviewSupport(host) : "supported",
  );
  const unsupported = () => onMachine() && support() === "unsupported";
  const openLinked = (path: string) => {
    landPreview.set(isMarkdownPath(path));
    activePath.set(path);
  };

  const previewQuery = useQuery(() =>
    onMachine()
      ? projectsApi.queries.readPath(transport, activePath(), projectId(), {
          enabled: !unsupported(),
        })
      : projectsApi.queries.readFile(
          transport,
          projectId() ?? "",
          activePath(),
        ),
  );

  const where = (): { machine: string; path: string } | undefined => {
    const res = previewQuery.data();
    return res && "machine" in res
      ? { machine: res.machine.name, path: res.path }
      : undefined;
  };
  const listing = ():
    | Omit<Extract<MachinePathContent, { kind: "directory" }>, "machine">
    | undefined => {
    const res = previewQuery.data();
    if (!res || res.kind !== "directory") return undefined;
    const { machine: _machine, ...found } = res;
    return found;
  };
  const content = (): ProjectFileContent | undefined => {
    const res = previewQuery.data();
    if (!res || res.kind === "directory") return undefined;
    if ("machine" in res) {
      const { machine: _machine, ...found } = res;
      return found;
    }
    return res;
  };
  const loading = () => !unsupported() && previewQuery.isPending();
  const error = () =>
    unsupported() ? undefined : (previewQuery.error() ?? undefined);

  const shownPath = () => where()?.path ?? activePath();
  const fileName = () => baseName(shownPath()) || shownPath();

  // The file as its own machine spells it: a read from the machine (`where`) is absolute already;
  // a project file read by content needs the project's folder joined in front, in its separator.
  const revealedPath = (): string | undefined => {
    const at = where();
    if (at) return at.path;
    const project = host.projects().find((item) => item.id === projectId());
    if (!project) return undefined;
    const windows = project.path.includes("\\");
    const base = windows
      ? project.path.replace(/[\\/]+$/, "")
      : project.path.replace(/\/+$/, "");
    const rest = activePath();
    if (!rest) return base;
    return `${base}${windows ? "\\" : "/"}${rest.replaceAll("/", windows ? "\\" : "/")}`;
  };

  // Only a file on this machine's own disk can the file manager here show: the dialog runs where
  // the client runs, and a project on a daemon or SSH machine keeps its files elsewhere.
  const revealable = () => {
    if (!fileDialogsAvailable() || !onThisMachine(host.address())) return false;
    if (listing()) return false;
    const machineId =
      where()?.machine ??
      host.projects().find((item) => item.id === projectId())?.machineId;
    if (!machineId) return false;
    const machine = host
      .list<MachineView>("machines")
      .find((item) => item.id === machineId);
    return machine?.kind === "primary";
  };
  const reveal = () => {
    const path = revealedPath();
    if (!path) return;
    void revealSaved(path).catch(() =>
      showToast({ title: uiText("fileRevealFailed"), tone: "red" }),
    );
  };

  const subtitle = () =>
    formatFilePreviewSubtitle({
      where: where(),
      activePath: activePath(),
      size: content()?.size,
    });
  const line = () =>
    activePath() === filePath() && onMachine() ? props.line : undefined;

  return (
    <Modal
      testID="next-local-file-viewer"
      title={fileName()}
      subtitle={subtitle()}
      subtitleMono
      width={fileViewerWidth}
      scroll={false}
      panelStyle={{ height: fileViewerHeight }}
      headerLeading={
        <Image
          src={fileIconUrl({
            name: shownPath(),
            dir: Boolean(listing()),
            open: Boolean(listing()),
          })}
          fadeDuration={0}
          accessibilityElementsHidden
          style={{ width: icon.md, height: icon.md, flexShrink: 0 }}
        />
      }
      headerActions={
        <View style={{ ...row, gap: space[8] }}>
          <If
            when={
              support() !== "unsupported" &&
              isMarkdownPath(activePath()) &&
              !listing()
            }
          >
            <SegControl
              testID="next-file-mode-seg"
              value={mode()}
              options={[
                { value: "source", label: uiText("fileSourceView") },
                { value: "preview", label: uiText("filePreviewView") },
              ]}
              onChange={mode.set}
            />
          </If>
          <If when={where() && where()!.path !== "/" ? where() : undefined}>
            {(at) => (
              <View
                role="button"
                accessibilityLabel={
                  listing() ? uiText("filesUp") : uiText("fileOpenFolder")
                }
                onPress={() => openLinked(parentPath(at().path))}
                hoverStyle={{ backgroundColor: el().cardHover }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  width: control.sm,
                  height: control.sm,
                  borderRadius: radius.md,
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                }}
              >
                <KubaiIcon name={listing() ? "back" : "folder"} sm />
              </View>
            )}
          </If>
          <View
            testID="next-file-copy-path-btn"
            role="button"
            accessibilityLabel={uiText("filesCopyPath")}
            onPress={() =>
              void Clipboard.writeText(shownPath())
                .then(() => showToast({ title: uiText("copied") }))
                .catch(() => {})
            }
            hoverStyle={{ backgroundColor: el().cardHover }}
            focusVisibleStyle={focusRing(c())}
            style={{
              width: control.sm,
              height: control.sm,
              borderRadius: radius.md,
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <KubaiIcon name="copy" sm />
          </View>
          <If when={revealable() && !listing()}>
            <View
              testID="next-file-reveal-btn"
              role="button"
              accessibilityLabel={uiText("fileRevealSystem")}
              onPress={reveal}
              hoverStyle={{ backgroundColor: el().cardHover }}
              focusVisibleStyle={focusRing(c())}
              style={{
                width: control.sm,
                height: control.sm,
                borderRadius: radius.md,
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <KubaiIcon name="external" sm />
            </View>
          </If>
          <If when={props.onMention}>
            <View
              testID="next-file-mention-btn"
              role="button"
              accessibilityLabel={uiText("filesMention")}
              onPress={() => {
                props.onMention?.(activePath());
                props.onClose();
              }}
              hoverStyle={{ backgroundColor: el().cardHover }}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                gap: space[4],
                height: control.sm,
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                ...el().cardStyle,
                cursor: "pointer",
              }}
            >
              <KubaiIcon name="chat" sm />
              <NextText variant="caption" weight={weight.medium}>
                {uiText("filesMention")}
              </NextText>
            </View>
          </If>
        </View>
      }
      onClose={props.onClose}
    >
      <If
        when={!loading() && !error() ? (content() ?? listing()) : undefined}
        else={
          <NextEmptyState
            size="page"
            status={loading() ? "loading" : error() ? "error" : "empty"}
            loading={<NextDetailSkeleton label={uiText("fileLoading")} />}
            error={{
              title: uiText("fileLoadError"),
              description: error() ? problemText(error()) : undefined,
              retry: () => void previewQuery.refetch(),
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
                      when={
                        loaded().kind === "video"
                          ? (loaded() as Extract<
                              ProjectFileContent,
                              { kind: "video" }
                            >)
                          : undefined
                      }
                      else={
                        <If
                          when={loaded().kind === "text"}
                          else={
                            <NextEmptyState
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
                                    <NextEmptyState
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
                                        <NextSourceView
                                          text={textFile().text}
                                          path={activePath()}
                                          line={line()}
                                        />
                                      }
                                    >
                                      {() => (
                                        <NextMarkdownPreview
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
                                      marginTop: space[8],
                                      paddingHorizontal: space[12],
                                      paddingVertical: space[8],
                                      borderRadius: radius.md,
                                      ...el().surfaceStyle,
                                      flexShrink: 0,
                                    }}
                                  >
                                    <NextText variant="caption" tone="muted">
                                      {uiText("fileTruncatedNotice", {
                                        shown:
                                          formatFileSize(MAX_PREVIEW_BYTES),
                                        total: formatFileSize(textFile().size),
                                      })}
                                    </NextText>
                                  </View>
                                </If>
                              </View>
                            );
                          }}
                        </If>
                      }
                    >
                      {(video) => (
                        <NextVideoPreview
                          video={video()}
                          origin={host.address()?.origin}
                        />
                      )}
                    </If>
                  }
                >
                  {(image) =>
                    image().data === undefined ? (
                      <NextEmptyState
                        size="page"
                        status="empty"
                        loading={null}
                        error={null}
                        empty={{
                          title: uiText("fileImageTooLarge", {
                            name: fileName(),
                            size: formatFileSize(image().size),
                          }),
                        }}
                        style={{ padding: space[16] }}
                      />
                    ) : (
                      <NextScroll style={grow}>
                        <View
                          style={{
                            ...el().surfaceStyle,
                            borderRadius: radius.lg,
                            padding: space[16],
                            alignItems: "center",
                          }}
                        >
                          <Image
                            accessibilityLabel={fileName()}
                            fadeDuration={0}
                            src={`data:${image().mime};base64,${image().data}`}
                            style={{
                              width: "100%",
                              height: maxPreviewImageHeight,
                              objectFit: "contain",
                            }}
                          />
                        </View>
                      </NextScroll>
                    )
                  }
                </If>
              );
            })()}
          >
            {(directory) => (
              <NextDirectoryEntries
                entries={directory().entries}
                truncated={directory().truncated}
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
 * Root Next UI viewer for `LocalFiles`: renders a rounded Next `Modal` file/directory
 * preview for paths or `NextLightbox` for pictures.
 */
export function NextLocalFileViewer() {
  const files = LocalFiles();
  const opened = () => files?.opened();
  const path = () => {
    const open = opened();
    return open?.kind === "path" ? open : undefined;
  };
  return (
    <>
      <If when={path()}>
        {(open) => (
          <NextFilePreviewModal
            path={open().path}
            projectId={open().projectId}
            line={open().line}
            onClose={() => files?.close()}
          />
        )}
      </If>
      <NextLightbox
        pictures={() => {
          const open = opened();
          return open?.kind === "picture" ? [open.picture] : [];
        }}
        index={() => (opened()?.kind === "picture" ? 0 : undefined)}
        onIndex={(index) => {
          if (index === undefined) files?.close();
        }}
      />
    </>
  );
}
