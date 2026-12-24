import type { JSX } from "nsh";
import type { EditorPicture } from "../../shared/editor-skin-types";
import type {
  PixelSize,
  ShownPicture,
} from "../../shared/picture-viewer-state";
import { effect, Image, signal, View, windowSize } from "nsh";
import { Tooltip as BaseTooltip } from "nsh/base";
import { uiText } from "../../i18n";
import {
  clampInlineChipMaxWidth,
  editorChipMaxWidth,
  LineRoom,
} from "../../shared/editor-skin-types";
import {
  mediaGridColumns,
  mediaGridImageHeight,
  mediaGridPreferredCellWidth,
  mediaGridRows,
  singlePictureBox,
} from "../../shared/media-grid";
import {
  fitPictureBox,
  getKnownPictureSize,
  setKnownPictureSize,
} from "../../shared/picture-viewer-state";
import {
  colors,
  focusRing,
  nextElevation,
  row,
  textFaces,
} from "../../shared/theme";
import { border, radius, space, weight } from "../../shared/tokens";
import { KubaiIcon } from "./kubai-icon";
import { NextLightbox } from "./local-file-viewer";
import { NextChromeText, NextText } from "./text";

const cardPictureHeight = 96;
const fallbackWidth = 240;
const fallbackHeight = 160;
const placeholderMinWidth = 160;

export type NextShownPicture = ShownPicture;

const openLabel = (picture: NextShownPicture) =>
  uiText("openPictureNamed", { name: picture.caption });

function NextPictureCardImage(props: {
  picture: NextShownPicture;
  height: number;
  contain?: boolean;
}) {
  const c = colors();
  const el = () => nextElevation(c());

  return (
    <View
      style={{
        width: "100%",
        height: props.height,
        backgroundColor: el().recessed,
        overflow: "hidden",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <If
        when={props.picture.src()}
        else={
          <View
            style={{
              width: "100%",
              height: props.height,
              paddingHorizontal: space[8],
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <NextText variant="caption" tone="muted" lines={2}>
              {props.picture.failed()
                ? uiText("pictureFailed")
                : uiText("pictureLoading", { name: props.picture.name })}
            </NextText>
          </View>
        }
      >
        {(src) => (
          <Image
            src={src()}
            fadeDuration={0}
            accessibilityLabel={props.picture.name}
            style={{
              width: "100%",
              height: props.height,
              objectFit: props.contain ? "contain" : "cover",
            }}
            onLoad={(event) => {
              if (event.size.width <= 0 || event.size.height <= 0) return;
              setKnownPictureSize(props.picture.key, event.size);
            }}
          />
        )}
      </If>
    </View>
  );
}

function NextPictureCardCaption(props: {
  picture: NextShownPicture;
  single?: boolean;
}) {
  return (
    <View
      style={{
        minWidth: 0,
        paddingVertical: space[8],
        paddingHorizontal: space[12],
        gap: space[2],
      }}
    >
      <If when={props.picture.description}>
        {(desc) => (
          <NextText
            variant="small"
            tone="ink"
            weight={weight.medium}
            lines={props.single ? 2 : 1}
          >
            {desc()}
          </NextText>
        )}
      </If>
      <NextText
        variant="caption"
        tone={props.picture.description ? "muted" : "mutedInk"}
        mono
        lines={1}
      >
        {props.picture.caption}
      </NextText>
    </View>
  );
}

function NextSinglePictureCard(props: {
  picture: NextShownPicture;
  room: () => number;
  onOpen: (key: string) => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const naturalSize = signal<PixelSize | undefined>(
    getKnownPictureSize(props.picture.key),
  );
  let previousKey: string | undefined;
  effect(() => {
    const pic = props.picture;
    if (pic.key !== previousKey) {
      previousKey = pic.key;
      naturalSize.set(getKnownPictureSize(pic.key));
    }
    pic.load();
  });
  const box = () => singlePictureBox(naturalSize(), props.room());

  return (
    <View
      role="button"
      testID="picture-card"
      accessibilityLabel={openLabel(props.picture)}
      onPress={() => props.onOpen(props.picture.key)}
      focusVisibleStyle={focusRing(c())}
      hoverStyle={{
        backgroundColor: el().cardHover,
        borderColor: el().isDark ? el().cardBorderHover : c().strong,
      }}
      style={{
        width: box().width,
        maxWidth: "100%",
        borderRadius: radius.lg,
        borderWidth: border.hair,
        borderColor: el().isDark ? el().cardBorder : c().border,
        backgroundColor: el().card,
        boxShadow: [...el().shadow.btn],
        overflow: "hidden",
        cursor: "zoom-in",
      }}
    >
      <NextPictureCardImage
        picture={props.picture}
        height={box().height}
        contain={!naturalSize()}
      />
      <NextPictureCardCaption picture={props.picture} single />
    </View>
  );
}

/**
 * Responsive image cards rendered below `NextMarkdown` or in grouped `send_file` media trays:
 * single images preserve natural aspect ratio; 2+ images render in equal-width balanced rows.
 */
export function NextPictureCards(props: {
  pictures: readonly NextShownPicture[];
  onOpen: (key: string) => void;
  flush?: boolean;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const room = signal(0);
  const single = () =>
    props.pictures.length === 1 ? props.pictures[0] : undefined;
  const cols = () => mediaGridColumns(props.pictures.length, room());
  const rows = () => mediaGridRows(props.pictures, cols());
  const imgHeight = () => mediaGridImageHeight(cols(), room(), space[8]);
  const cellBasis = () => mediaGridPreferredCellWidth(cols());

  return (
    <View
      onLayout={({ bounds }) => room.set(bounds.size.width)}
      style={{
        width: "100%",
        ...(props.flush ? {} : { paddingTop: space[8] }),
      }}
    >
      <If
        when={single()}
        else={
          <View
            testID="next-picture-grid"
            style={{ width: "100%", gap: space[8] }}
          >
            <Each of={rows()} key={(r) => r.map((p) => p.key).join("\0")}>
              {(rowItems) => {
                const spacers = () =>
                  Array.from(
                    { length: Math.max(0, cols() - rowItems().length) },
                    (_, i) => i,
                  );
                return (
                  <View
                    style={{
                      ...row,
                      alignItems: "stretch",
                      gap: space[8],
                    }}
                  >
                    <Each of={rowItems()} key={(picture) => picture.key}>
                      {(picture) => {
                        effect(() => picture().load());
                        return (
                          <View
                            role="button"
                            testID="picture-card"
                            accessibilityLabel={openLabel(picture())}
                            onPress={() => props.onOpen(picture().key)}
                            focusVisibleStyle={focusRing(c())}
                            hoverStyle={{
                              backgroundColor: el().cardHover,
                              borderColor: el().isDark
                                ? el().cardBorderHover
                                : c().strong,
                            }}
                            style={{
                              flexGrow: 1,
                              flexShrink: 1,
                              flexBasis: cellBasis(),
                              minWidth: 0,
                              borderRadius: radius.lg,
                              borderWidth: border.hair,
                              borderColor: el().isDark
                                ? el().cardBorder
                                : c().border,
                              backgroundColor: el().card,
                              boxShadow: [...el().shadow.btn],
                              overflow: "hidden",
                              cursor: "zoom-in",
                            }}
                          >
                            <NextPictureCardImage
                              picture={picture()}
                              height={imgHeight()}
                            />
                            <NextPictureCardCaption picture={picture()} />
                          </View>
                        );
                      }}
                    </Each>
                    <Each of={spacers()} key={(i) => `spacer-${i}`}>
                      {() => (
                        <View
                          style={{
                            flexGrow: 1,
                            flexShrink: 1,
                            flexBasis: cellBasis(),
                            minWidth: 0,
                          }}
                        />
                      )}
                    </Each>
                  </View>
                );
              }}
            </Each>
          </View>
        }
      >
        {(pic) => (
          <NextSinglePictureCard
            picture={pic()}
            room={room}
            onOpen={props.onOpen}
          />
        )}
      </If>
    </View>
  );
}

function LightboxImage(props: {
  picture: NextShownPicture;
  maxWidth: number;
  maxHeight: number;
  actual?: boolean;
}) {
  const size = signal(getKnownPictureSize(props.picture.key));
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
              cardPictureHeight,
              props.maxHeight || cardPictureHeight,
            ),
            padding: space[8],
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
          style={{ ...box(), objectFit: "contain" }}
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

/** Fullscreen image viewer for `NextMarkdown` attachment picture cards. */
export function NextPictureLightbox(props: {
  pictures: () => readonly NextShownPicture[];
  index: () => number | undefined;
  onIndex: (index: number | undefined) => void;
}) {
  return <NextLightbox testID="next-picture-lightbox" {...props} />;
}

const defaultPreviewMax = 720;
const compactPreviewSize = 248;
const compactPreviewDelay = 300;
const previewViewportRatio = 0.9;
const previewHeightRatio = 0.7;
const previewSizedAspect = 0.75;

function NextPicturePreviewTooltip(props: {
  picture: EditorPicture;
  size?: number;
  delay?: number;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const outer = () =>
    Math.min(
      windowSize().width * previewViewportRatio,
      props.size ?? defaultPreviewMax,
    );
  const width = () => outer() - space[8] - space[2];
  const height = () =>
    props.size
      ? props.size * previewSizedAspect
      : windowSize().height * previewHeightRatio;
  const adapted = (): NextShownPicture => ({
    ...props.picture,
    name: props.picture.caption,
    load: () => {},
  });

  return (
    <BaseTooltip
      delay={props.delay ?? compactPreviewDelay}
      placement="top"
      align="start"
      offset={space[4]}
      margin={space[8]}
      style={{
        ...el().popoverStyle,
        borderRadius: radius.lg,
        borderWidth: border.hair,
        borderColor: el().isDark ? el().popoverBorder : c().border,
        gap: space[4],
        padding: space[4],
        maxWidth: outer(),
        pointerEvents: "none",
      }}
    >
      <View
        testID="next-picture-preview"
        style={{
          borderRadius: radius.md,
          overflow: "hidden",
          pointerEvents: "none",
        }}
      >
        <LightboxImage
          picture={adapted()}
          maxWidth={width()}
          maxHeight={height()}
        />
      </View>
      <If when={props.picture.description}>
        {(desc) => (
          <NextText
            variant="small"
            tone="ink"
            weight={weight.medium}
            lines={2}
            style={{ minWidth: 0, flexShrink: 1 }}
          >
            {desc()}
          </NextText>
        )}
      </If>
      <NextText
        variant="caption"
        tone="muted"
        mono
        lines={1}
        style={{ minWidth: 0, flexShrink: 1 }}
      >
        {props.picture.caption}
      </NextText>
    </BaseTooltip>
  );
}

/** Hover preview tooltip for Next UI picture chips in composers and compact `NextMarkdown`. */
export function nextPicturePreview(
  picture: EditorPicture,
  size?: number,
  delay = 200,
): JSX.Element {
  return (
    <NextPicturePreviewTooltip picture={picture} size={size} delay={delay} />
  );
}

/** Compact inline picture chip rendered inside `NextMarkdown` when `PictureModes` is `"compact"`. */
export function NextPictureChip(props: {
  picture: NextShownPicture;
  detail?: string;
  label?: string;
  onOpen: () => void;
  onWidth?: (width: number) => void;
}) {
  const c = colors();
  const type = textFaces();
  const room = LineRoom();
  const el = () => nextElevation(c());
  effect(() => props.picture.load());

  return (
    <View
      testID="next-picture-chip"
      role="button"
      tooltip={nextPicturePreview(
        props.picture,
        compactPreviewSize,
        compactPreviewDelay,
      )}
      accessibilityLabel={props.label ?? openLabel(props.picture)}
      onLayout={
        props.onWidth
          ? ({ bounds }) => props.onWidth?.(bounds.size.width)
          : undefined
      }
      onPress={props.onOpen}
      focusVisibleStyle={focusRing(c(), "inset")}
      hoverStyle={{
        backgroundColor: el().cardHover,
        borderColor: el().isDark ? el().cardBorderHover : c().strong,
      }}
      style={{
        ...row,
        gap: space[4],
        maxWidth: clampInlineChipMaxWidth(room(), editorChipMaxWidth),
        minWidth: 0,
        overflow: "hidden",
        height: type("small").line + space[8],
        paddingLeft: props.picture.src() ? space[2] : space[8],
        paddingRight: space[8],
        borderRadius: radius.md,
        borderWidth: border.hair,
        borderColor: el().isDark ? el().cardBorder : c().border,
        backgroundColor: el().isDark ? el().cardActive : c().selected,
        cursor: "zoom-in",
      }}
    >
      <If when={props.picture.src()} else={<KubaiIcon name="file" sm />}>
        {(src) => (
          <Image
            src={src()}
            fadeDuration={0}
            style={{
              width: type("small").line,
              height: type("small").line,
              borderRadius: radius.sm,
              objectFit: "cover",
              flexShrink: 0,
            }}
          />
        )}
      </If>
      <NextChromeText>
        <NextText
          variant="small"
          tone="ink"
          lines={1}
          style={{ flexShrink: 1, minWidth: 0 }}
        >
          {props.picture.name}
        </NextText>
        <If when={props.detail}>
          <NextText
            variant="small"
            tone="faint"
            lines={1}
            style={{ flexShrink: 1, minWidth: 0 }}
          >
            {props.detail!}
          </NextText>
        </If>
      </NextChromeText>
    </View>
  );
}
