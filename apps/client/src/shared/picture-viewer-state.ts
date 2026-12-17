/** One picture as the preview and the lightbox show it: where it is, and its caption. */
export interface ViewedPicture {
  key: string;
  /** "image.png · 24.6 KB", or "PNG · 84 KB" for a picture with no name. */
  caption: string;
  /** Optional message caption from `send_file` (distinct from file metadata `caption`). */
  description?: string;
  /** What `<Image>` shows, once it has it. */
  src: () => string | undefined;
  failed: () => boolean;
}

/** A picture of shown text: what the chip and the card say, and how to ask for its bytes. */
export interface ShownPicture extends ViewedPicture {
  /** "after.png": what the chip says. */
  name: string;
  /** Asks for the bytes (once it is drawn). */
  load: () => void;
}

export interface PixelSize {
  width: number;
  height: number;
}

const naturalSizes = new Map<string, PixelSize>();

/** Returns the cached intrinsic dimensions of a loaded picture, if known. */
export function getKnownPictureSize(key: string): PixelSize | undefined {
  return naturalSizes.get(key);
}

/** Records a loaded picture's natural dimensions for zero-jump reopens. */
export function setKnownPictureSize(key: string, size: PixelSize): void {
  if (size.width <= 0 || size.height <= 0) return;
  naturalSizes.set(key, size);
}

/** `size` scaled down, never up, to fit within `maxWidth` × `maxHeight`. */
export function fitPictureBox(
  size: PixelSize,
  maxWidth: number,
  maxHeight: number,
): PixelSize {
  const scale = Math.min(
    1,
    Math.max(0, maxWidth) / size.width,
    Math.max(0, maxHeight) / size.height,
  );
  return {
    width: Math.max(1, Math.round(size.width * scale)),
    height: Math.max(1, Math.round(size.height * scale)),
  };
}
