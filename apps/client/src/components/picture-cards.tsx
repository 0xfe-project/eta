import type { PixelSize, ShownPicture } from "../shared/picture-viewer-state";
import { effect, Image, signal, View } from "nsh";
import { uiText } from "../i18n";
import {
  mediaGridColumns,
  mediaGridImageHeight,
  mediaGridPreferredCellWidth,
  mediaGridRows,
  singlePictureBox,
} from "../shared/media-grid";
import {
  getKnownPictureSize,
  setKnownPictureSize,
} from "../shared/picture-viewer-state";
import { Chip } from "./eta-editor/chip";
import { SkeletonBar } from "./loading-skeleton";
import { picturePreview } from "./picture-viewer";
import { Label } from "./text";
import { colors, focusRing, row } from "./theme";
import { border, opacity, radius, space, weight } from "./tokens";

export type { ShownPicture } from "../shared/picture-viewer-state";

// Pictures in shown text (a message, a reply, a step's screenshots), as Settings › Appearance ›
// Images in messages says: expanded (default), aspect-ratio-preserving single cards or balanced
// multi-column grids under the text; compact, a chip with the picture's name where it was put.

/** How long the pointer rests on a chip before its thumbnail shows. */
const PREVIEW_DELAY = 300;
/** The thumbnail on hover. */
const PREVIEW_SIZE = 248;

const openLabel = (picture: ShownPicture) =>
  uiText("openPictureNamed", { name: picture.caption });

/** Compact: the picture's name in its place; resting on it shows it, a press opens it. */
export function PictureChip(props: {
  picture: ShownPicture;
  detail?: string;
  /** What screen readers say (default: "View picture <caption>"). */
  label?: string;
  onOpen: () => void;
}) {
  effect(() => props.picture.load());
  return (
    <Chip
      label={props.picture.name}
      thumbnail={props.picture.src()}
      icon="file"
      detail={props.detail}
      cursor="zoom-in"
      tooltip={picturePreview(props.picture, PREVIEW_SIZE, PREVIEW_DELAY)}
      accessibilityLabel={props.label ?? openLabel(props.picture)}
      onPress={props.onOpen}
    />
  );
}

function LegacyCardImage(props: {
  picture: ShownPicture;
  height: number;
  contain?: boolean;
}) {
  const c = colors();
  return (
    <View
      style={{
        width: "100%",
        height: props.height,
        backgroundColor: c().surface,
        overflow: "hidden",
      }}
    >
      <If
        when={props.picture.src()}
        else={<SkeletonBar width="100%" height={props.height} borderless />}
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

function LegacyCardCaption(props: { picture: ShownPicture; single?: boolean }) {
  return (
    <View
      style={{
        paddingVertical: space[8],
        paddingHorizontal: space[8],
        gap: space[2],
      }}
    >
      <If when={props.picture.description}>
        {(desc) => (
          <Label
            variant="small"
            tone="ink"
            weight={weight.medium}
            lines={props.single ? 2 : 1}
          >
            {desc()}
          </Label>
        )}
      </If>
      <Label variant="caption" tone="muted" lines={1}>
        {props.picture.caption}
      </Label>
    </View>
  );
}

function LegacySinglePictureCard(props: {
  picture: ShownPicture;
  room: () => number;
  onOpen: (key: string) => void;
}) {
  const c = colors();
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
      hoverStyle={{ borderColor: c().strong, backgroundColor: c().selected }}
      style={{
        width: box().width,
        maxWidth: "100%",
        borderWidth: border.hair,
        borderColor: c().border,
        borderRadius: radius.md,
        backgroundColor: c().canvas,
        overflow: "hidden",
        cursor: "zoom-in",
      }}
    >
      <LegacyCardImage
        picture={props.picture}
        height={box().height}
        contain={!naturalSize()}
      />
      <LegacyCardCaption picture={props.picture} single />
    </View>
  );
}

/**
 * Expanded: single image preserves natural aspect ratio; multiple images render in balanced
 * equal-width rows with clean minimalist framing.
 */
export function PictureCards(props: {
  pictures: readonly ShownPicture[];
  onOpen: (key: string) => void;
  flush?: boolean;
}) {
  const c = colors();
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
            testID="legacy-picture-grid"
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
                            activeStyle={{ opacity: opacity.hover }}
                            onPress={() => props.onOpen(picture().key)}
                            focusVisibleStyle={focusRing(c())}
                            hoverStyle={{
                              borderColor: c().strong,
                              backgroundColor: c().selected,
                            }}
                            style={{
                              flexGrow: 1,
                              flexShrink: 1,
                              flexBasis: cellBasis(),
                              minWidth: 0,
                              borderWidth: border.hair,
                              borderColor: c().border,
                              borderRadius: radius.md,
                              backgroundColor: c().canvas,
                              overflow: "hidden",
                              cursor: "zoom-in",
                            }}
                          >
                            <LegacyCardImage
                              picture={picture()}
                              height={imgHeight()}
                            />
                            <LegacyCardCaption picture={picture()} />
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
          <LegacySinglePictureCard
            picture={pic()}
            room={room}
            onOpen={props.onOpen}
          />
        )}
      </If>
    </View>
  );
}
