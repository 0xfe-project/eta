import type { Markdown } from "@earendil-works/pi-tui";
import type { Paint, Styles } from "../../../ui/styles";
import type { Lines } from "./lines";
import { linesOf, trimBlank } from "./lines";
import { partialMarkdown } from "./partial-markdown";
import { TableMarkdown } from "./table";

const STREAMS_KEPT = 8;

const streams = new WeakMap<Styles, Map<string, Markdown>>();

function component(text: string, styles: Styles, paint: Paint): Markdown {
  return new TableMarkdown(text, styles.markdown, { color: paint });
}

function streamComponent(key: string, styles: Styles): Markdown {
  let kept = streams.get(styles);
  if (kept === undefined) {
    kept = new Map();
    streams.set(styles, kept);
  }
  const markdown = kept.get(key) ?? component("", styles, styles.text);
  kept.delete(key);
  kept.set(key, markdown);
  const oldest = kept.keys().next();
  if (kept.size > STREAMS_KEPT && !oldest.done) kept.delete(oldest.value);
  return markdown;
}

function lines(markdown: Markdown, width: number): Lines {
  return trimBlank(linesOf(markdown.render(Math.max(1, width)), width));
}

export function drawMarkdown(
  text: string,
  width: number,
  styles: Styles,
  paint: Paint = styles.text,
): Lines {
  return lines(component(text, styles, paint), width);
}

export function drawStreaming(
  key: string,
  text: string,
  width: number,
  styles: Styles,
): Lines {
  const markdown = streamComponent(key, styles);
  markdown.setText(partialMarkdown(text));
  return lines(markdown, width);
}
