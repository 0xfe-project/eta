import type { JSX } from "nsh";
import type { ViewedPicture } from "../shared/picture-viewer-state";
import { Image, keymap, Scroll, signal, View, windowSize } from "nsh";
import { uiText } from "../i18n";
import {
  fitPictureBox,
  getKnownPictureSize,
  setKnownPictureSize,
} from "../shared/picture-viewer-state";
import { createLightboxGesture } from "../shared/sheet-gesture";
import { NativeDialog, Tooltip } from "../ui";
import { Button } from "./controls";
import { CloseButton } from "./navigation-buttons";
import { overlaySafeInsets } from "./safe-area";
import { Label } from "./text";
import { colors, fill, Fonts, monoFontFamily, row } from "./theme";
import { space } from "./tokens";

export type { ViewedPicture } from "../shared/picture-viewer-state";

/** The viewer's bottom bar. */
const barHeight = 32;

/**
 * The picture, at its own size within `maxWidth` × `maxHeight` (or at its own size, `actual`);
 * until it is here, its caption (or that it failed) in a box of the size a picture would take.
 */
function PictureImage(props: {
  picture: ViewedPicture;
  maxWidth: number;
  maxHeight: number;
  actual?: boolean;
  onZoom?: () => void;
}) {
  const size = signal(getKnownPictureSize(props.picture.key));
  const box = () => {
    const known = size();
    if (!known)
      return {
        width: Math.min(240, props.maxWidth),
        height: Math.min(160, props.maxHeight),
      };
    return props.actual
      ? known
      : fitPictureBox(known, props.maxWidth, props.maxHeight);
  };
  return (
    <If
      when={props.picture.src()}
      else={
        <View
          style={{
            minWidth: Math.min(160, props.maxWidth),
            minHeight: Math.min(96, props.maxHeight),
            padding: space[8],
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Label variant="caption" tone="faint">
            {props.picture.failed()
              ? uiText("pictureFailed")
              : props.picture.caption}
          </Label>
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

function PictureCaption(props: { children: string }) {
  const fonts = Fonts();
  return (
    <Label
      variant="caption"
      tone="muted"
      lines={1}
      style={{
        fontFamily: monoFontFamily(fonts()),
        minWidth: 0,
        flexShrink: 1,
      }}
    >
      {props.children}
    </Label>
  );
}

/**
 * The `tooltip` of a picture's chip or thumbnail: the picture beside it, at most
 * `min(90vw, 720px)` × `70vh`, with its caption under it. NSH shows it once the mouse has rested
 * on the trigger for 200ms or the keyboard has focused it, and hides it as either leaves; never
 * on a touch screen, where a tap opens the lightbox instead. It takes no pointer, so it cannot
 * hold itself open. `size` caps it (an editor's chip previews at 248).
 */
export function picturePreview(
  picture: ViewedPicture,
  size?: number,
  /** How long the pointer rests before it shows (shown text waits 300ms). */
  delay = 200,
): JSX.Element {
  const outer = () => Math.min(windowSize().width * 0.9, size ?? 720);
  const width = () => outer() - 10;
  const height = () => (size ? size * 0.75 : windowSize().height * 0.7);
  return (
    <Tooltip
      delay={delay}
      placement="top"
      align="start"
      offset={6}
      margin={8}
      style={{
        gap: space[4],
        padding: space[4],
        maxWidth: outer(),
      }}
    >
      <PictureImage picture={picture} maxWidth={width()} maxHeight={height()} />
      <If when={picture.description}>
        {(desc) => (
          <Label variant="small" tone="ink" lines={2}>
            {desc()}
          </Label>
        )}
      </If>
      <PictureCaption>{picture.caption}</PictureCaption>
    </Tooltip>
  );
}

/**
 * Pictures over the whole window: the one at `index` fitted to the screen, at its own size once
 * pressed (pressed again, fitted again); the arrow keys, a swipe or the bar's buttons walk through
 * the rest; Escape, the back button or the close button close it.
 */
export function Lightbox(props: {
  pictures: () => readonly ViewedPicture[];
  index: () => number | undefined;
  onIndex: (index: number | undefined) => void;
}) {
  return (
    <If when={props.index() !== undefined && props.pictures().length > 0}>
      <LightboxDialog
        pictures={props.pictures}
        index={() =>
          Math.min(props.index() ?? 0, Math.max(0, props.pictures().length - 1))
        }
        onIndex={props.onIndex}
      />
    </If>
  );
}

function LightboxDialog(props: {
  pictures: () => readonly ViewedPicture[];
  index: () => number;
  onIndex: (index: number | undefined) => void;
}) {
  const c = colors();
  const insets = overlaySafeInsets();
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
  keymap.bind(
    { left: () => step(-1), right: () => step(1) },
    { when: "always" },
  );
  return (
    <NativeDialog
      animation="fade"
      accessibilityLabel={uiText("pictureTitle", {
        index: props.index() + 1,
        count: count(),
      })}
      accessibilityDescription={uiText("pictureHint")}
      style={{ ...fill, backgroundColor: c().canvas, ...gesture.backdropStyle }}
      onOpenChange={({ open }) => {
        if (!open) props.onIndex(undefined);
      }}
    >
      <View
        testID="picture-viewer-surface"
        {...gesture.backdropHandlers}
        focusable={false}
        style={{
          flex: 1,
          minHeight: 0,
          paddingTop: insets().top,
          paddingLeft: insets().left,
          paddingRight: insets().right,
          backgroundColor: c().surface,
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
                  <PictureImage
                    picture={picture()}
                    onZoom={gesture.onZoom}
                    maxWidth={stage().width}
                    maxHeight={stage().height}
                  />
                }
              >
                {/* At its own size the picture scrolls, from its top-left corner. */}
                {/* eslint-disable-next-line no-restricted-syntax -- a pan area: it scrolls both ways, with the horizontal Scroll inside */}
                <Scroll style={{ ...fill }} contentStyle={{ flexGrow: 1 }}>
                  <Scroll horizontal contentStyle={{ flexGrow: 1 }}>
                    <PictureImage
                      picture={picture()}
                      onZoom={gesture.onZoom}
                      maxWidth={stage().width}
                      maxHeight={stage().height}
                      actual
                    />
                  </Scroll>
                </Scroll>
              </If>
            )}
          </Each>
        </View>
      </View>
      <View
        style={{
          ...row,
          gap: space[12],
          minHeight: barHeight,
          paddingTop: space[4],
          paddingBottom: Math.max(4, insets().bottom),
          paddingLeft: 12 + insets().left,
          paddingRight: 6 + insets().right,
          borderTopWidth: 1,
          borderColor: c().border,
          backgroundColor: c().canvas,
        }}
      >
        <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
          <If when={picture().description}>
            {(desc) => (
              <Label variant="small" tone="ink" lines={2}>
                {desc()}
              </Label>
            )}
          </If>
          <PictureCaption>
            {`${count() > 1 ? `${props.index() + 1} / ${count()} · ` : ""}${picture().caption}`}
          </PictureCaption>
        </View>
        <If when={count() > 1}>
          <Button
            label={uiText("previous")}
            tone="ghost"
            labelVariant="caption"
            disabled={props.index() === 0}
            onPress={() => step(-1)}
          />
          <Button
            label={uiText("next")}
            tone="ghost"
            labelVariant="caption"
            disabled={props.index() === count() - 1}
            onPress={() => step(1)}
          />
        </If>
        <CloseButton onPress={() => props.onIndex(undefined)} />
      </View>
    </NativeDialog>
  );
}
