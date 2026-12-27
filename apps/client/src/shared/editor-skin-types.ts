import type { MenuItem, MenuState } from "@eta/client-contracts/composer-menu";
import type { JSX } from "nsh";
import type { light } from "./theme";
import { context, platform } from "nsh";
import { space } from "./tokens";

export type EditorStyle = "legacy" | "next";
type EditorChipIcon = "file" | "lines" | "play";

export const editorChipMaxWidth = 280;

/** Clamps an inline chip's max width to both its design cap and the available `LineRoom`. */
export function clampInlineChipMaxWidth(
  room: number,
  cap: number = editorChipMaxWidth,
): number {
  return room > 0 ? Math.max(0, Math.min(cap, room - space[16])) : cap;
}

interface MediaQueryHost {
  matchMedia?: (query: string) => { matches: boolean };
}

export const canHoverPointer =
  platform.os !== "web"
    ? platform.desktop
    : ((globalThis as MediaQueryHost).matchMedia?.("(hover: hover)")?.matches ??
      platform.desktop);

/**
 * The width a line of the editor's text has (its box less its padding), for the inline blocks
 * in it: a block never runs past the line (a phone's box beside ＋ and ↑). Provided by
 * `EtaEditor` around the editor; 0 where none is, which leaves a block its own limit.
 */
export const LineRoom = context<() => number>(() => 0);

export interface EditorPicture {
  key: string;
  caption: string;
  description?: string;
  src: () => string | undefined;
  failed: () => boolean;
}

export interface EditorChipProps {
  label: string;
  kind?: string;
  icon?: EditorChipIcon;
  thumbnail?: string;
  detail?: string;
  status?: string;
  tone?: "ink" | "warning" | "red";
  tooltip?: string | JSX.Element;
  cursor?: "pointer" | "zoom-in";
  selected?: boolean;
  dim?: boolean;
  progress?: number;
  accessibilityLabel: string;
  onPress?: () => void;
  onRemove?: () => void;
  removeLabel?: string;
  children?: JSX.Element;
}

export interface EditorMentionChipProps {
  label: string;
  variant?: "body" | "small";
  selected?: boolean;
  accessibilityLabel: string;
  onPress?: () => void;
}

export interface EditorPastePreviewProps {
  text: string;
}

export interface EditorLightboxProps {
  pictures: () => readonly EditorPicture[];
  index: () => number | undefined;
  onIndex: (index: number | undefined) => void;
}

export interface EditorSuggestionListProps {
  menu: () => (MenuState & { key: string }) | null;
  missed: () => { key: "mention" | "task" | "slash"; query: string } | null;
  selected: () => number;
  anchor: () => number;
  wide?: () => boolean;
  describe?: (item: MenuItem) => string;
  onHover: (index: number) => void;
  onPick: (item: MenuItem) => void;
  onDismiss: () => void;
}

export interface EtaEditorSkin {
  style: EditorStyle;
  Chip: (props: EditorChipProps) => JSX.Element;
  MentionChip: (props: EditorMentionChipProps) => JSX.Element;
  PastePreview: (props: EditorPastePreviewProps) => JSX.Element;
  PicturePreview: (
    picture: EditorPicture,
    size?: number,
    delay?: number,
  ) => JSX.Element;
  hint: (
    text: string | undefined,
    c: () => typeof light,
  ) => JSX.Element | undefined;
  Lightbox: (props: EditorLightboxProps) => JSX.Element;
  SuggestionList: (props: EditorSuggestionListProps) => JSX.Element;
}
