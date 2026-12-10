import { Image } from "nsh";
import { colors } from "../../shared/theme";

export type TaskGlyphStatus =
  | "todo"
  | "in_progress"
  | "in_review"
  | "blocked"
  | "done";

// design-value: TaskGlyph is a 14×14 Swiss status glyph in concept v73 (.tg-svg)
const glyphSize = 14;

/**
 * 14×14 Swiss task status glyph matching concept v73 (`todo`, `in_progress`,
 * `in_review`, `blocked`, `done`).
 */
export function TaskGlyph(props: {
  status: TaskGlyphStatus | string;
  size?: number;
  testID?: string;
}) {
  const c = colors();
  const size = () => props.size ?? glyphSize;
  const src = () => {
    const pal = c();
    let body: string;
    switch (props.status) {
      case "in_progress":
        body = `<circle cx="8" cy="8" r="6" stroke="${pal.green}" stroke-width="1.5"/><path d="M8 2 A6 6 0 0 1 14 8 L8 8 Z" fill="${pal.green}"/>`;
        break;
      case "in_review":
        body = `<circle cx="8" cy="8" r="6" stroke="${pal.blue}" stroke-width="1.5"/><path d="M8 2 A6 6 0 1 1 2 8 L8 8 Z" fill="${pal.blue}"/>`;
        break;
      case "blocked":
        body = `<circle cx="8" cy="8" r="6" stroke="${pal.red}" stroke-width="1.5"/><path d="M8 5v3.5" stroke="${pal.red}" stroke-width="1.5" stroke-linecap="round"/><circle cx="8" cy="11" r="0.9" fill="${pal.red}"/>`;
        break;
      case "done":
        body = `<circle cx="8" cy="8" r="6.2" fill="${pal.mutedInk}"/><path d="M5.2 8.2l1.9 1.9 3.7-4" stroke="${pal.canvas}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>`;
        break;
      default:
        body = `<circle cx="8" cy="8" r="6" stroke="${pal.muted}" stroke-width="1.5" stroke-dasharray="2.4 2"/>`;
        break;
    }
    return `data:image/svg+xml,${encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none">${body}</svg>`,
    )}`;
  };
  return (
    <Image
      testID={props.testID}
      src={src()}
      fadeDuration={0}
      accessibilityElementsHidden
      style={{
        width: size(),
        height: size(),
        flexShrink: 0,
      }}
    />
  );
}
