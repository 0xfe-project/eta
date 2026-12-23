import type { ToolBlock } from "@eta/client-contracts";
import type {
  FilePatch,
  PlanItem,
  ToolShape,
} from "@eta/client-contracts/tool-shape";
import type { Locale } from "../../../config/types";
import type { Paint } from "../../../ui/styles";
import type { ToolItem } from "../contract";
import type { DrawContext, DrawnItem } from "./context";
import type { Lines } from "./lines";
import type { ScriptAction, ScriptRun } from "./script";
import { visibleWidth } from "@earendil-works/pi-tui";
import {
  exitCodeOf,
  fullOutputOf,
  patchCounts,
  shapeOf,
  summarizeArgs,
} from "@eta/client-contracts/tool-shape";
import { terminalOutput } from "../../../connection/clean";
import { translatorFor } from "../../../i18n/messages";
import { toolPhrase } from "../model/tool-words";
import { drawDiff } from "./diff";
import {
  concat,
  indented,
  linesOf,
  NO_LINES,
  prefixed,
  slice,
  trimBlank,
  wrapped,
} from "./lines";
import { renderMessages } from "./messages";
import { scriptRunOf, scriptSaid } from "./script";
import { countLines, expandTabs, imageLabel, linesLabel } from "./text";

interface Printed {
  kind: "printed";
  lines: string[];
  rows: number[];
  paint: Paint;
  width: number;
}

interface ToolDrawing {
  title: string;
  body: Lines | Printed;
  after: Lines;
}

const PLAN_BOXES: Readonly<Record<string, string>> = {
  completed: "[x]",
  in_progress: "[~]",
};

export function drawTool(item: ToolItem, context: DrawContext): DrawnItem {
  const { tool } = item;
  const shape = shapeOf(tool);
  const liveTail = shape.kind === "command" && tool.status === "running";
  let foldable = false;
  const under = indented(context.width, (width) => {
    const drawing = drawShape(shape, item, context, width);
    foldable = bodyRows(drawing.body) > context.previewLines;
    const body =
      "kind" in drawing.body
        ? foldPrinted(drawing.body, context, liveTail)
        : foldBody(drawing.body, context, width, liveTail);
    return concat(
      body,
      drawing.after,
      fullOutputNote(tool, context, width),
      imageNotes(tool, context, width),
    );
  });
  const [mark, paintMark] = statusMark(tool, context);
  const title = prefixed(paintMark(mark), context.width, (width) =>
    wrapped(titleFor(shape, item, context), width),
  );
  return {
    lines: concat(title, under),
    source: sourceOf(shape, item),
    foldable,
  };
}

function titleFor(
  shape: ToolShape,
  item: ToolItem,
  context: DrawContext,
): string {
  const { styles } = context;
  const title = styles.text(titleOf(shape, item, context.locale));
  if (shape.kind !== "command") return title;
  const exitCode = exitCodeOf(item.tool);
  return typeof exitCode === "number" && exitCode !== 0
    ? title + styles.error(` (exit ${exitCode})`)
    : title;
}

export function toolTitle(item: ToolItem, locale: Locale): string {
  return titleOf(shapeOf(item.tool), item, locale);
}

function titleOf(shape: ToolShape, item: ToolItem, locale: Locale): string {
  const { tool } = item;
  const t = translatorFor(renderMessages, locale);
  switch (shape.kind) {
    case "command": {
      const [firstLine = ""] = shape.command.split("\n");
      const cut = shape.command.includes("\n") ? " …" : "";
      return `$ ${firstLine}${cut}`;
    }
    case "patch":
      return patchHeader(shape.files[0]);
    case "write":
      return `✎ ${shape.path} · ${linesLabel(countLines(shape.content), t)}`;
    case "plan":
      return t("plan");
    case "other": {
      const run = scriptRunOf(tool);
      const told = run === undefined ? undefined : scriptTitle(run);
      if (told !== undefined) return told;
      const phrase = toolPhrase(tool, item.agents ?? [], locale);
      if (phrase !== undefined) return phrase;
      const summary = summarizeArgs(tool.input);
      return summary === "" ? tool.name : `${tool.name} ${summary}`;
    }
  }
}

const TITLED_ACTIONS = 2;

function scriptTitle(run: ScriptRun): string | undefined {
  const { actions, settled } = run;
  if (!settled || actions.length === 0 || actions.length > TITLED_ACTIONS)
    return undefined;
  return actions.map(actionTitle).join(" · ");
}

function actionTitle(action: ScriptAction): string {
  switch (action.kind) {
    case "unseen":
      return `${action.mark} ${action.path}`;
    case "call":
      return action.line;
  }
}

export function toolSource(item: ToolItem): string {
  return sourceOf(shapeOf(item.tool), item);
}

function sourceOf(shape: ToolShape, item: ToolItem): string {
  const { tool } = item;
  switch (shape.kind) {
    case "command":
      return `${shape.command}\n${commandOutput(item)}`;
    case "patch":
      return shape.files.map((file) => file.patch).join("\n");
    case "write":
      return shape.content;
    case "plan":
      return shape.items.map((step) => step.content).join("\n");
    case "other":
      return `${tool.name}\n${JSON.stringify(tool.input ?? null, null, 2)}\n${expandTabs(terminalOutput(tool.output ?? ""))}`;
  }
}

function commandOutput(item: ToolItem): string {
  const { tool } = item;
  return expandTabs(
    terminalOutput(
      tool.status === "running" ? (item.progress ?? "") : (tool.output ?? ""),
    ),
  );
}

function patchHeader(file: FilePatch | undefined): string {
  const { added, removed } = patchCounts(file === undefined ? [] : [file]);
  return `± ${file?.path ?? ""} +${added} −${removed}`;
}

function statusMark(tool: ToolBlock, context: DrawContext): [string, Paint] {
  if (tool.status === "running") return ["…", context.styles.muted];
  if (tool.status === "failed") return ["✗", context.styles.error];
  return ["✓", context.styles.success];
}

function drawShape(
  shape: ToolShape,
  item: ToolItem,
  context: DrawContext,
  width: number,
): Omit<ToolDrawing, "title"> {
  switch (shape.kind) {
    case "command":
      return {
        body: printedOutput(commandOutput(item), context.styles.text, width),
        after: NO_LINES,
      };
    case "patch":
      return drawPatch(shape, item.tool, context, width);
    case "write":
      return drawWrite(shape, context, width);
    case "plan":
      return drawPlan(shape.items, context, width);
    case "other": {
      const run = scriptRunOf(item.tool);
      if (run !== undefined) return drawScript(run, item.tool, context, width);
      return {
        body: printedOutput(
          expandTabs(terminalOutput(item.tool.output ?? "")),
          context.styles.text,
          width,
        ),
        after: NO_LINES,
      };
    }
  }
}

function drawScript(
  run: ScriptRun,
  tool: ToolBlock,
  context: DrawContext,
  width: number,
): Omit<ToolDrawing, "title"> {
  const { styles, t } = context;
  const { actions, omitted } = run;
  const titled = scriptTitle(run) !== undefined && actions.length === 1;
  const said = scriptSaid(expandTabs(terminalOutput(tool.output ?? "")));
  const body = concat(
    ...actions.map((action) => drawAction(action, titled, context, width)),
    trimBlank(
      wrapped(
        said,
        width,
        tool.status === "failed" ? styles.error : styles.text,
      ),
    ),
    omitted > 0
      ? wrapped(t("scriptOmitted", { count: omitted }), width, styles.muted)
      : NO_LINES,
  );
  return { body, after: NO_LINES };
}

function drawAction(
  action: ScriptAction,
  titled: boolean,
  context: DrawContext,
  width: number,
): Lines {
  const { styles, t } = context;
  const header = titled
    ? NO_LINES
    : wrapped(actionTitle(action), width, styles.text);
  return action.kind === "call"
    ? header
    : concat(header, wrapped(t("noChangeContent"), width, styles.muted));
}

function drawPatch(
  shape: Extract<ToolShape, { kind: "patch" }>,
  tool: ToolBlock,
  context: DrawContext,
  width: number,
): Omit<ToolDrawing, "title"> {
  const { styles } = context;
  const [first, ...others] = shape.files;
  const diff = (file: FilePatch) =>
    drawDiff(expandTabs(file.patch), width, styles);
  const body = concat(
    ...(first === undefined ? [] : [diff(first)]),
    ...others.flatMap((file) => [
      wrapped(patchHeader(file), width, styles.text),
      diff(file),
    ]),
  );
  const output = terminalOutput(tool.output ?? "");
  const after =
    tool.status === "failed" && output.trim() !== ""
      ? trimBlank(wrapped(output, width, styles.error))
      : NO_LINES;
  return { body, after };
}

function drawWrite(
  shape: Extract<ToolShape, { kind: "write" }>,
  context: DrawContext,
  width: number,
): Omit<ToolDrawing, "title"> {
  const { path, content } = shape;
  const code = expandTabs(content.replace(/\n$/, ""));
  const highlighted =
    content === ""
      ? []
      : (context.styles.markdown.highlightCode?.(code, languageOf(path)) ?? []);
  return { body: trimBlank(linesOf(highlighted, width)), after: NO_LINES };
}

function languageOf(path: string): string | undefined {
  const name = path.split(/[\\/]/).at(-1) ?? "";
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : undefined;
}

function drawPlan(
  items: PlanItem[],
  context: DrawContext,
  width: number,
): Omit<ToolDrawing, "title"> {
  const body = concat(
    ...items.map((step) =>
      wrapped(
        `${PLAN_BOXES[step.status] ?? "[ ]"} ${step.content}`,
        width,
        context.styles.text,
      ),
    ),
  );
  return { body, after: NO_LINES };
}

function printedOutput(output: string, paint: Paint, width: number): Printed {
  const lines = output.split("\n");
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start]!.trim() === "") start++;
  while (end > start && lines[end - 1]!.trim() === "") end--;
  const kept = lines.slice(start, end);
  return {
    kind: "printed",
    lines: kept,
    rows: kept.map((line) =>
      Math.max(1, Math.ceil(visibleWidth(line) / Math.max(1, width))),
    ),
    paint,
    width,
  };
}

function drawPrinted(printed: Printed, from: number, to: number): Lines {
  return concat(
    ...printed.lines
      .slice(from, to)
      .map((line) =>
        line === ""
          ? { styled: [""], plain: [""] }
          : wrapped(line, printed.width, printed.paint),
      ),
  );
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function bodyRows(body: Lines | Printed): number {
  return "kind" in body ? sum(body.rows) : body.plain.length;
}

function foldPrinted(
  printed: Printed,
  context: DrawContext,
  liveTail: boolean,
): Lines {
  const { previewLines } = context;
  const count = printed.lines.length;
  if (context.expanded || sum(printed.rows) <= previewLines)
    return drawPrinted(printed, 0, count);
  if (liveTail) {
    let from = count;
    let rows = 0;
    while (from > 0 && rows < previewLines) rows += printed.rows[--from]!;
    const drawn = drawPrinted(printed, from, count);
    const cut = Math.max(0, drawn.plain.length - previewLines);
    const hidden = sum(printed.rows.slice(0, from)) + cut;
    return concat(moreLine(hidden, context, printed.width), slice(drawn, cut));
  }
  let to = 0;
  let rows = 0;
  while (to < count && rows < previewLines) rows += printed.rows[to++]!;
  const drawn = drawPrinted(printed, 0, to);
  const shown = Math.min(previewLines, drawn.plain.length);
  const hidden = drawn.plain.length - shown + sum(printed.rows.slice(to));
  return concat(
    slice(drawn, 0, shown),
    moreLine(hidden, context, printed.width),
  );
}

function moreLine(hidden: number, context: DrawContext, width: number): Lines {
  if (hidden <= 0) return NO_LINES;
  const { t } = context;
  return wrapped(
    hidden === 1 ? t("moreLine") : t("moreLines", { count: hidden }),
    width,
    context.styles.muted,
  );
}

function foldBody(
  body: Lines,
  context: DrawContext,
  width: number,
  liveTail: boolean,
): Lines {
  const { previewLines } = context;
  const hidden = body.plain.length - previewLines;
  if (context.expanded || hidden <= 0) return body;
  const more = moreLine(hidden, context, width);
  return liveTail
    ? concat(more, slice(body, hidden))
    : concat(slice(body, 0, previewLines), more);
}

function fullOutputNote(
  tool: ToolBlock,
  context: DrawContext,
  width: number,
): Lines {
  const path = fullOutputOf(tool);
  if (path === undefined || path === "") return NO_LINES;
  return wrapped(
    context.t("fullOutput", { path }),
    width,
    context.styles.muted,
  );
}

function imageNotes(
  tool: ToolBlock,
  context: DrawContext,
  width: number,
): Lines {
  const path = pathArgument(tool.input);
  const suffix = path === undefined ? "" : ` · ${path}`;
  return concat(
    ...(tool.images ?? []).map((image) =>
      wrapped(
        `${imageLabel(image, context.t)}${suffix}`,
        width,
        context.styles.muted,
      ),
    ),
  );
}

function pathArgument(input: unknown): string | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const { file_path: filePath, path } = input as Record<string, unknown>;
  if (typeof filePath === "string" && filePath !== "") return filePath;
  return typeof path === "string" && path !== "" ? path : undefined;
}
