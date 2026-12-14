import type { JSX } from "nsh";
import type { EditorPicture } from "../../shared/editor-skin-types";
import type { ShownPicture } from "../../shared/picture-viewer-state";
import { effect, Image, signal, View, windowSize } from "nsh";
import { Tooltip as BaseTooltip } from "nsh/base";
import { uiText } from "../../i18n";
import { editorChipMaxWidth } from "../../shared/editor-skin-types";
import {
  fitPictureBox,
  getKnownPictureSize,
  setKnownPictureSize,
} from "../../shared/picture-viewer-state";
import {
  colors,
  focusRing,
  isDarkCanvas,
  nextElevation,
  row,
  textFaces,
} from "../../shared/theme";
import { border, nextShadow, radius, space } from "../../shared/tokens";
import { KubaiIcon } from "./kubai-icon";
import { NextLightbox } from "./local-file-viewer";
import { NextText } from "./text";

/** Card dimensions matching `src/components/picture-cards.tsx` on the 4px grid. */
const cardWidth = 180;
const cardPictureHeight = 96;
const minCardWidth = 96;
const fallbackWidth = 240;
const fallbackHeight = 160;
const placeholderMinWidth = 160;

export type NextShownPicture = ShownPicture;

const openLabel = (picture: NextShownPicture) =>
  uiText("openPictureNamed", { name: picture.caption });

/** Responsive image cards rendered below `NextMarkdown` for image file attachments. */
export function NextPictureCards(props: {
  pictures: readonly NextShownPicture[];
  onOpen: (key: string) => void;
}) {
  const c = colors();
  const room = signal(0);
  const width = () =>
    room() && room() < cardWidth * 2 + space[8]
      ? Math.max(minCardWidth, Math.floor((room() - space[8]) / 2))
      : cardWidth;
  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  return (
    <View
      onLayout={({ bounds }) => room.set(bounds.size.width)}
      style={{ ...row, flexWrap: "wrap", gap: space[8], paddingTop: space[8] }}
    >
      <Each of={props.pictures} key={(picture) => picture.key}>
        {(picture) => {
          effect(() => picture().load());
          return (
            <View
              role="button"
              testID="picture-card"
              accessibilityLabel={openLabel(picture())}
              onPress={() => props.onOpen(picture().key)}
              focusVisibleStyle={focusRing(c())}
              hoverStyle={{ borderColor: c().strong }}
              style={{
                width: width(),
                flexShrink: 0,
                borderWidth: border.hair,
                borderColor: c().border,
                borderRadius: radius.md,
                overflow: "hidden",
                backgroundColor: c().canvas,
                boxShadow: [...shadowSet().btn],
                cursor: "zoom-in",
              }}
            >
              <View
                style={{
                  height: cardPictureHeight,
                  backgroundColor: c().selected,
                  overflow: "hidden",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <If
                  when={picture().src()}
                  else={
                    <View
                      style={{
                        width: "100%",
                        height: cardPictureHeight,
                        paddingHorizontal: space[8],
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <NextText variant="caption" tone="muted" lines={2}>
                        {picture().failed()
                          ? uiText("pictureFailed")
                          : uiText("pictureLoading", { name: picture().name })}
                      </NextText>
                    </View>
                  }
                >
                  {(src) => (
                    <Image
                      src={src()}
                      fadeDuration={0}
                      accessibilityLabel={picture().name}
                      style={{
                        width: "100%",
                        height: cardPictureHeight,
                        objectFit: "cover",
                      }}
                    />
                  )}
                </If>
              </View>
              <View
                style={{
                  borderTopWidth: border.hair,
                  borderColor: c().border,
                  paddingVertical: space[4],
                  paddingHorizontal: space[8],
                }}
              >
                <NextText variant="caption" tone="muted" mono lines={1}>
                  {picture().caption}
                </NextText>
              </View>
            </View>
          );
        }}
      </Each>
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
}) {
  const c = colors();
  const type = textFaces();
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
      onPress={props.onOpen}
      focusVisibleStyle={focusRing(c(), "inset")}
      hoverStyle={{
        backgroundColor: el().cardHover,
        borderColor: el().isDark ? el().cardBorderHover : c().strong,
      }}
      style={{
        ...row,
        gap: space[4],
        maxWidth: editorChipMaxWidth,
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
            }}
          />
        )}
      </If>
      <NextText
        variant="small"
        tone="ink"
        lines={1}
        style={{ flexShrink: 1, minWidth: 0 }}
      >
        {props.picture.name}
      </NextText>
      <If when={props.detail}>
        <NextText variant="small" tone="faint" lines={1}>
          {props.detail!}
        </NextText>
      </If>
    </View>
  );
}
