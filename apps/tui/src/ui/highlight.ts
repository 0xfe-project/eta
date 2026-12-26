import type { RootContent } from "hast";
import type { Paint } from "./styles";
import { common, createLowlight } from "lowlight";

export type CodeRole =
  | "keyword"
  | "string"
  | "value"
  | "comment"
  | "addition"
  | "deletion"
  | "plain";

export type CodePalette = Record<CodeRole, Paint>;

const lowlight = createLowlight(common);

const ROLES: ReadonlyMap<string, CodeRole> = new Map([
  ["keyword", "keyword"],
  ["selector-tag", "keyword"],
  ["doctag", "keyword"],
  ["string", "string"],
  ["regexp", "string"],
  ["number", "value"],
  ["literal", "value"],
  ["symbol", "value"],
  ["variable", "value"],
  ["template-variable", "value"],
  ["type", "keyword"],
  ["built_in", "keyword"],
  ["title", "value"],
  ["section", "value"],
  ["name", "value"],
  ["attr", "value"],
  ["attribute", "value"],
  ["comment", "comment"],
  ["quote", "comment"],
  ["meta", "comment"],
  ["addition", "addition"],
  ["deletion", "deletion"],
]);

interface Span {
  text: string;
  role: CodeRole;
}

function spansOf(node: RootContent, role: CodeRole, into: Span[]): void {
  if (node.type === "text") {
    into.push({ text: node.value, role });
    return;
  }
  if (node.type !== "element") return;
  const classes = node.properties.className;
  const first = Array.isArray(classes) ? String(classes[0]) : "";
  const own = ROLES.get(first.replace(/^hljs-/, "")) ?? role;
  for (const child of node.children) spansOf(child, own, into);
}

export function highlightLines(
  code: string,
  language: string | undefined,
  palette: CodePalette,
): string[] {
  if (language === undefined || !lowlight.registered(language))
    return code.split("\n").map(palette.plain);
  const spans: Span[] = [];
  for (const child of lowlight.highlight(language, code).children)
    spansOf(child, "plain", spans);
  const lines = [""];
  for (const { text, role } of spans)
    text.split("\n").forEach((part, index) => {
      if (index > 0) lines.push("");
      lines[lines.length - 1] += palette[role](part);
    });
  return lines;
}
