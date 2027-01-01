export type WhiteboardGuardrailTone = "ok" | "no" | "warn";
export type WhiteboardStepTone = "blue" | "green" | "amber" | "violet";

interface WhiteboardGuardrail {
  text: string;
  tone: WhiteboardGuardrailTone;
}

interface WhiteboardCheck {
  text: string;
  done: boolean;
}

export interface WhiteboardStep {
  id: string;
  title: string;
  caption: string;
  tone: WhiteboardStepTone;
  files: string[];
  checks: WhiteboardCheck[];
  flowNodes: string[];
}

interface WhiteboardExplicitNode {
  id: string;
  label: string;
  tone?: WhiteboardStepTone;
  x?: number;
  y?: number;
}

interface WhiteboardExplicitEdge {
  from: string;
  to: string;
  label?: string;
}

interface WhiteboardExplicitStep {
  id?: string;
  title?: string;
  caption: string;
  tone?: WhiteboardStepTone;
  nodes?: Array<string | WhiteboardExplicitNode>;
  edges?: WhiteboardExplicitEdge[];
  files?: string[];
  checks?: WhiteboardCheck[];
}

interface WhiteboardExplicitSpec {
  guardrails?: Array<string | WhiteboardGuardrail>;
  steps: WhiteboardExplicitStep[];
}

export interface TaskWhiteboardInput {
  title: string;
  description: string;
  status?: string;
}

/**
 * Surface-agnostic input for any host (task panel, chat message stream,
 * artifact preview) that wants to render Markdown or a fenced `whiteboard`
 * block with the shared whiteboard renderer.
 */
export interface WhiteboardContentInput {
  markdown: string;
  title?: string;
  status?: string;
}

interface WhiteboardSceneElement {
  id: string;
  type?: "rectangle" | "ellipse" | "diamond" | "arrow" | "text" | "emoji";
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  label?: string;
  text?: string;
  emoji?: string;
  from?: string;
  to?: string;
  color?: string;
  strokeColor?: string;
  backgroundColor?: string;
  strokeWidth?: number;
  fontSize?: number;
  dashed?: boolean;
}

interface WhiteboardSceneUpdate {
  id: string;
  x?: number;
  y?: number;
  dx?: number;
  dy?: number;
  width?: number;
  height?: number;
  label?: string;
  text?: string;
  color?: string;
  strokeColor?: string;
  backgroundColor?: string;
}

interface WhiteboardSceneAction {
  at?: string;
  add?: WhiteboardSceneElement | WhiteboardSceneElement[];
  update?: WhiteboardSceneUpdate | WhiteboardSceneUpdate[];
  remove?: string | string[];
  point?: string;
  pulse?: string;
  send?: string;
}

interface WhiteboardSceneStep {
  scene?: string;
  title?: string;
  say: string;
  do?: WhiteboardSceneAction[];
}

export interface WhiteboardSceneScript {
  title?: string;
  steps: WhiteboardSceneStep[];
}

export interface TaskWhiteboardModel {
  title: string;
  status?: string;
  guardrails: WhiteboardGuardrail[];
  steps: WhiteboardStep[];
  explicitEdges?: WhiteboardExplicitEdge[][];
  sceneScript?: WhiteboardSceneScript;
  hasStructuredContent: boolean;
}

const STEP_TONES: readonly WhiteboardStepTone[] = [
  "blue",
  "violet",
  "amber",
  "green",
];

type SectionKind = "intro" | "goal" | "decided" | "acceptance" | "other";

interface ParsedSection {
  kind: SectionKind;
  heading: string;
  lines: string[];
}

const GOAL_HEADING_RE =
  /^(?:goals?|objectives?|plan|steps?|scope|tasks?|implementation|what\s+to\s+build|requirements?|deliverables?|changes?|modified\s+files?|files?\s+changed|what\s+changed|summary|目标|背景与目标|实现步骤|步骤|计划|范围|需求|任务|交付物|改动文件|交付物与改动文件|变更|改动|修复内容|修改内容)(?:[\s/·\-:：].*)?$/i;

const DECIDED_HEADING_RE =
  /^(?:decided|decisions?|constraints?|guardrails?|boundaries|rules?|non[- ]?goals?|out\s+of\s+scope|已决定|决定|约束|边界|限制|规则|注意事项|禁止)(?:[\s/·\-:：].*)?$/i;

const ACCEPTANCE_HEADING_RE =
  /^(?:acceptance(?:\s+criteria)?|verification|verify|checklist|done\s+when|definition\s+of\s+done|testing|tests?|results?|validation|验收标准|验收|检查清单|完成标准|测试|验证结果|测试结果)(?:[\s/·\-:：].*)?$/i;

const NEGATIVE_GUARDRAIL_RE =
  /\b(?:do\s+not|don't|never|no\s+(?:push|audio|tts|external|breaking|direct|auto|network|changes?|edits?|voice|play)|forbid(?:den)?|prohibit(?:ed)?|avoid|must\s+not|cannot|can't|out\s+of\s+scope|exclude[ds]?|skip|not\s+pushed)\b|不要|不得|禁止|不可|不能|严禁|勿|不推|不改|不触碰|不引入|不做|无需|不包含|排除|未执行\s*git\s*push|未推送|未改动?/i;

const WARN_GUARDRAIL_RE =
  /\b(?:careful|caution|warn(?:ing)?|watch\s+out|caveat|only\s+if|unless|fallback|limit(?:ed)?|at\s+least|at\s+most|compatib(?:le|ility)|preserve|keep|must)\b|注意|谨慎|小心|兼容|保持|至少|最多|限制|前提|回退|降级|风险/i;

const FILE_PATH_RE =
  /(?:^|[\s(`"'（【,;])((?:[\w@.-]+\/)*[\w.-]+\.(?:tsx?|jsx?|mjs|cjs|rs|json|md|html|css|scss|ya?ml|toml|sql|sh|py|go|swift|kt))(?=$|[\s)`"',.;:!?）】])/g;

const ARROW_SPLIT_RE = /\s*(?:->|=>|[→➔➜⟶])\s*/;

const CHECKLIST_RE = /^[-*+]\s+\[([ x])\]\s+(\S.*)$/i;
const NUMBERED_CHECKLIST_RE = /^\d+[.)]\s+\[([ x])\]\s+(\S.*)$/i;
const NUMBERED_ITEM_RE = /^\d+[.)]\s+(\S.*)$/;
const BULLET_ITEM_RE = /^[-*+]\s+(\S.*)$/;

const WHITEBOARD_FENCE_RE = /```whiteboard[^\n]*\n([\s\S]*?)```/i;

function isValidStepTone(value: unknown): value is WhiteboardStepTone {
  return (
    value === "blue" ||
    value === "green" ||
    value === "amber" ||
    value === "violet"
  );
}

function isValidGuardrailTone(
  value: unknown,
): value is WhiteboardGuardrailTone {
  return value === "ok" || value === "no" || value === "warn";
}

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function classifyHeading(rawHeading: string): SectionKind {
  const cleaned = stripInlineMarkdown(rawHeading)
    .replace(/[:：]+$/, "")
    .trim();
  if (DECIDED_HEADING_RE.test(cleaned)) return "decided";
  if (ACCEPTANCE_HEADING_RE.test(cleaned)) return "acceptance";
  if (GOAL_HEADING_RE.test(cleaned)) return "goal";
  return "other";
}

function detectGuardrailTone(text: string): WhiteboardGuardrailTone {
  if (NEGATIVE_GUARDRAIL_RE.test(text)) return "no";
  if (WARN_GUARDRAIL_RE.test(text)) return "warn";
  return "ok";
}

function extractFiles(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  FILE_PATH_RE.lastIndex = 0;
  let match = FILE_PATH_RE.exec(text);
  while (match) {
    const candidate = match[1]?.trim() ?? "";
    const prefixStart = Math.max(0, match.index - 8);
    const prefix = text.slice(prefixStart, match.index + 1);
    const isUrl =
      /https?:\/\/$/i.test(prefix) || /^https?:\/\//i.test(candidate);
    if (candidate && !isUrl && !seen.has(candidate)) {
      seen.add(candidate);
      out.push(candidate);
    }
    match = FILE_PATH_RE.exec(text);
  }
  return out;
}

function extractFlowNodes(text: string): string[] {
  const results: string[] = [];
  const seen = new Set<string>();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!ARROW_SPLIT_RE.test(line)) continue;
    const strippedLine = line
      .replace(/^[-*+]\s+(?:\[[ x]\]\s+)?/i, "")
      .replace(/^\d+[.)]\s+(?:\[[ x]\]\s+)?/i, "");
    const parts = strippedLine
      .split(ARROW_SPLIT_RE)
      .map((part, index, arr) => {
        let cleaned = stripInlineMarkdown(part)
          .replace(/[.,;。；]+$/, "")
          .trim();
        if (index === 0) {
          const colonIdx = Math.max(
            cleaned.lastIndexOf(": "),
            cleaned.lastIndexOf("："),
          );
          if (colonIdx !== -1) {
            const after = cleaned
              .slice(colonIdx + (cleaned[colonIdx] === "：" ? 1 : 2))
              .trim();
            if (after.length > 0 && after.length <= 44) {
              cleaned = after;
            }
          }
        }
        if (index === arr.length - 1 && cleaned.length > 48) {
          const inIdx = cleaned.search(/\s+(?:in|on|for|at|via|with)\s+/i);
          if (inIdx >= 6 && inIdx <= 44) {
            cleaned = cleaned.slice(0, inIdx).trim();
          } else {
            cleaned = `${cleaned.slice(0, 44).trimEnd()}…`;
          }
        }
        return cleaned;
      })
      .filter((part) => part.length > 0 && part.length <= 48);

    if (parts.length >= 2) {
      for (const node of parts) {
        if (!seen.has(node)) {
          seen.add(node);
          results.push(node);
        }
      }
    }
  }
  return results;
}

function summarizeStepTitle(text: string, fallback: string): string {
  const cleaned = stripInlineMarkdown(text);
  if (!cleaned) return fallback;
  const colonSplit = cleaned.match(/^([^:：]{2,42})[:：]\s+\S/);
  if (colonSplit?.[1]) {
    return colonSplit[1].trim();
  }
  if (cleaned.length <= 56) return cleaned;
  const sentenceEnd = cleaned.search(/[。.!?；;]/);
  if (sentenceEnd >= 8 && sentenceEnd <= 56) {
    return cleaned.slice(0, sentenceEnd).trim();
  }
  return `${cleaned.slice(0, 53).trimEnd()}…`;
}

function parseMarkdownHeadingLine(line: string): string | null {
  const hashMatch = line.match(/^#{1,6}\s+(\S[^\n]*)$/);
  if (hashMatch?.[1]) {
    const cleaned = hashMatch[1].replace(/\s*#+$/, "").trim();
    if (cleaned) return cleaned;
  }

  const boldColonMatch = line.match(/^\*\*([^*]{1,40})\*\*\s*[:：]?$/);
  if (boldColonMatch?.[1]) {
    const candidate = boldColonMatch[1].trim();
    if (classifyHeading(candidate) !== "other") return candidate;
  }

  const plainColonMatch = line.match(
    /^([a-z\u4E00-\u9FFF][a-z0-9\u4E00-\u9FFF\s/·-]{0,32})[:：]$/i,
  );
  if (plainColonMatch?.[1]) {
    const candidate = plainColonMatch[1].trim();
    if (classifyHeading(candidate) !== "other") return candidate;
  }

  return null;
}

function splitIntoSections(markdown: string): ParsedSection[] {
  const sections: ParsedSection[] = [];
  let current: ParsedSection = { kind: "intro", heading: "", lines: [] };
  let inFence = false;

  for (const rawLine of markdown.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith("```")) {
      inFence = !inFence;
      current.lines.push(rawLine);
      continue;
    }
    if (!inFence) {
      const heading = parseMarkdownHeadingLine(trimmed);
      if (heading !== null) {
        if (current.heading || current.lines.some((l) => l.trim().length > 0)) {
          sections.push(current);
        }
        current = {
          kind: classifyHeading(heading),
          heading: stripInlineMarkdown(heading)
            .replace(/[:：]+$/, "")
            .trim(),
          lines: [],
        };
        continue;
      }
    }
    current.lines.push(rawLine);
  }

  if (current.heading || current.lines.some((l) => l.trim().length > 0)) {
    sections.push(current);
  }

  return sections;
}

function parseListItem(line: string): {
  indent: number;
  kind: "numbered" | "bullet" | "check";
  text: string;
  done?: boolean;
} | null {
  const indentMatch = line.match(/^(\s*)/);
  const indent = indentMatch?.[1]?.replace(/\t/g, "  ").length ?? 0;
  const trimmed = line.trim();

  const checkMatch =
    trimmed.match(CHECKLIST_RE) ?? trimmed.match(NUMBERED_CHECKLIST_RE);
  if (checkMatch?.[2]) {
    return {
      indent,
      kind: "check",
      text: checkMatch[2].trim(),
      done: checkMatch[1]?.toLowerCase() === "x",
    };
  }

  const numberedMatch = trimmed.match(NUMBERED_ITEM_RE);
  if (numberedMatch?.[1]) {
    return { indent, kind: "numbered", text: numberedMatch[1].trim() };
  }

  const bulletMatch = trimmed.match(BULLET_ITEM_RE);
  if (bulletMatch?.[1]) {
    return { indent, kind: "bullet", text: bulletMatch[1].trim() };
  }

  return null;
}

function parseGuardrailsFromLines(lines: string[]): WhiteboardGuardrail[] {
  const guardrails: WhiteboardGuardrail[] = [];
  const seen = new Set<string>();
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const item = parseListItem(rawLine);
    const text = stripInlineMarkdown(item ? item.text : trimmed);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    guardrails.push({
      text,
      tone: detectGuardrailTone(text),
    });
  }
  return guardrails;
}

function mergeUniqueStrings(base: string[], extra: string[]): string[] {
  const seen = new Set(base);
  const out = [...base];
  for (const item of extra) {
    if (!seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

function parseExplicitWhiteboardBlock(description: string): {
  spec: WhiteboardExplicitSpec;
  sceneScript?: WhiteboardSceneScript;
  remainingMarkdown: string;
} | null {
  const match = description.match(WHITEBOARD_FENCE_RE);
  if (!match?.[1]) return null;
  try {
    const parsed: unknown = JSON.parse(match[1].trim());
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !Array.isArray((parsed as { steps?: unknown }).steps)
    ) {
      return null;
    }
    const rawSteps = (parsed as { steps: unknown[] }).steps;
    const validSteps: WhiteboardExplicitStep[] = [];
    const sceneSteps: WhiteboardSceneStep[] = [];
    let hasSceneActions = false;

    for (const entry of rawSteps) {
      if (!entry || typeof entry !== "object") continue;
      const candidate = entry as Record<string, unknown>;
      const caption =
        typeof candidate.caption === "string"
          ? candidate.caption.trim()
          : typeof candidate.say === "string"
            ? candidate.say.trim()
            : "";
      const title =
        typeof candidate.title === "string"
          ? candidate.title.trim()
          : undefined;
      const actions = Array.isArray(candidate.do)
        ? (candidate.do as WhiteboardSceneAction[])
        : undefined;
      if (actions && actions.length > 0) hasSceneActions = true;
      if (!caption && !title && !actions?.length) continue;

      if (actions || typeof candidate.say === "string") {
        sceneSteps.push({
          scene:
            typeof candidate.scene === "string" ? candidate.scene : undefined,
          title,
          say: caption || title || "",
          do: actions,
        });
      }

      const nodes = Array.isArray(candidate.nodes)
        ? (candidate.nodes as Array<string | WhiteboardExplicitNode>)
        : undefined;
      const edges = Array.isArray(candidate.edges)
        ? (candidate.edges as WhiteboardExplicitEdge[]).filter(
            (e) =>
              e &&
              typeof e === "object" &&
              typeof e.from === "string" &&
              typeof e.to === "string",
          )
        : undefined;
      const files = Array.isArray(candidate.files)
        ? candidate.files.filter((f): f is string => typeof f === "string")
        : undefined;
      const checks = Array.isArray(candidate.checks)
        ? (candidate.checks as WhiteboardCheck[]).filter(
            (c) =>
              c &&
              typeof c === "object" &&
              typeof c.text === "string" &&
              typeof c.done === "boolean",
          )
        : undefined;
      validSteps.push({
        id: typeof candidate.id === "string" ? candidate.id : undefined,
        title,
        caption: caption || title || "",
        tone: isValidStepTone(candidate.tone) ? candidate.tone : undefined,
        nodes,
        edges,
        files,
        checks,
      });
    }
    if (validSteps.length === 0) return null;

    const rawGuardrails = (parsed as { guardrails?: unknown }).guardrails;
    const guardrails = Array.isArray(rawGuardrails)
      ? (rawGuardrails as Array<string | WhiteboardGuardrail>)
      : undefined;

    const remainingMarkdown = description
      .replace(WHITEBOARD_FENCE_RE, "")
      .trim();
    const scriptTitle =
      typeof (parsed as { title?: unknown }).title === "string"
        ? ((parsed as { title: string }).title || "").trim() || undefined
        : undefined;
    return {
      spec: { guardrails, steps: validSteps },
      sceneScript:
        hasSceneActions && sceneSteps.length > 0
          ? { title: scriptTitle, steps: sceneSteps }
          : undefined,
      remainingMarkdown,
    };
  } catch {
    return null;
  }
}

function buildStepsFromSection(
  section: ParsedSection,
  startIndex: number,
): WhiteboardStep[] {
  const steps: WhiteboardStep[] = [];
  const items: Array<{
    indent: number;
    kind: "numbered" | "bullet" | "check";
    text: string;
    done?: boolean;
  }> = [];
  const plainLines: string[] = [];

  for (const line of section.lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("```")) continue;
    const parsed = parseListItem(line);
    if (parsed) {
      items.push(parsed);
    } else {
      plainLines.push(trimmed);
    }
  }

  if (items.length === 0) {
    const joined = plainLines.join(" ").trim();
    if (!joined) return [];
    const caption = stripInlineMarkdown(joined);
    const title =
      section.heading || summarizeStepTitle(caption, `Step ${startIndex + 1}`);
    return [
      {
        id: `step-${startIndex + 1}`,
        title,
        caption,
        tone: STEP_TONES[startIndex % STEP_TONES.length]!,
        files: extractFiles(joined),
        checks: [],
        flowNodes: extractFlowNodes(plainLines.join("\n")),
      },
    ];
  }

  const minIndent = Math.min(...items.map((item) => item.indent));
  const topLevelItems = items.filter((item) => item.indent <= minIndent);
  const allChecksOnly = topLevelItems.every((item) => item.kind === "check");

  if (allChecksOnly) {
    const checks: WhiteboardCheck[] = items.map((item) => ({
      text: stripInlineMarkdown(item.text),
      done: Boolean(item.done),
    }));
    const rawCombined = items.map((item) => item.text).join("\n");
    const doneCount = checks.filter((c) => c.done).length;
    const title = section.heading || "Checklist";
    const caption =
      plainLines.length > 0
        ? stripInlineMarkdown(plainLines[0]!)
        : `${doneCount}/${checks.length} completed`;
    return [
      {
        id: `step-${startIndex + 1}`,
        title,
        caption,
        tone:
          section.kind === "acceptance"
            ? "green"
            : STEP_TONES[startIndex % STEP_TONES.length]!,
        files: extractFiles(rawCombined),
        checks,
        flowNodes: extractFlowNodes(rawCombined),
      },
    ];
  }

  let currentStep: WhiteboardStep | null = null;
  let stepCounter = startIndex;

  for (const item of items) {
    const isTopLevel = item.indent <= minIndent && item.kind !== "check";
    if (isTopLevel || !currentStep) {
      stepCounter += 1;
      const caption = stripInlineMarkdown(item.text);
      currentStep = {
        id: `step-${stepCounter}`,
        title: summarizeStepTitle(item.text, `Step ${stepCounter}`),
        caption,
        tone: STEP_TONES[(stepCounter - 1) % STEP_TONES.length]!,
        files: extractFiles(item.text),
        checks:
          item.kind === "check"
            ? [{ text: caption, done: Boolean(item.done) }]
            : [],
        flowNodes: extractFlowNodes(item.text),
      };
      steps.push(currentStep);
    } else {
      const subText = stripInlineMarkdown(item.text);
      currentStep.files = mergeUniqueStrings(
        currentStep.files,
        extractFiles(item.text),
      );
      currentStep.flowNodes = mergeUniqueStrings(
        currentStep.flowNodes,
        extractFlowNodes(item.text),
      );
      if (item.kind === "check") {
        currentStep.checks.push({
          text: subText,
          done: Boolean(item.done),
        });
      } else {
        currentStep.checks.push({
          text: subText,
          done: false,
        });
      }
    }
  }

  if (plainLines.length > 0 && steps.length > 0) {
    const extraFlow = extractFlowNodes(plainLines.join("\n"));
    const extraFiles = extractFiles(plainLines.join(" "));
    steps[0]!.flowNodes = mergeUniqueStrings(steps[0]!.flowNodes, extraFlow);
    steps[0]!.files = mergeUniqueStrings(steps[0]!.files, extraFiles);
  }

  return steps;
}

/**
 * Parses a standard Markdown task description (English or Chinese) or an explicit
 * fenced ```whiteboard JSON block into a structured whiteboard model.
 */
export function parseTaskWhiteboard(
  input: TaskWhiteboardInput,
): TaskWhiteboardModel {
  const title = input.title.trim();
  const description = input.description ?? "";
  const trimmedDesc = description.trim();

  const explicit = parseExplicitWhiteboardBlock(description);
  if (explicit) {
    const { spec, sceneScript, remainingMarkdown } = explicit;
    const remainingSections = remainingMarkdown
      ? splitIntoSections(remainingMarkdown)
      : [];

    const guardrails: WhiteboardGuardrail[] = [];
    if (spec.guardrails) {
      for (const g of spec.guardrails) {
        if (typeof g === "string") {
          const text = stripInlineMarkdown(g);
          if (text) guardrails.push({ text, tone: detectGuardrailTone(text) });
        } else if (g && typeof g === "object" && typeof g.text === "string") {
          const text = stripInlineMarkdown(g.text);
          if (text) {
            guardrails.push({
              text,
              tone: isValidGuardrailTone(g.tone)
                ? g.tone
                : detectGuardrailTone(text),
            });
          }
        }
      }
    } else {
      for (const sec of remainingSections) {
        if (sec.kind === "decided") {
          guardrails.push(...parseGuardrailsFromLines(sec.lines));
        }
      }
    }

    const explicitEdges: WhiteboardExplicitEdge[][] = [];
    const steps: WhiteboardStep[] = spec.steps.map((raw, idx) => {
      const nodeLabels: string[] = [];
      const seenNodes = new Set<string>();
      const idToLabel = new Map<string, string>();

      for (const node of raw.nodes ?? []) {
        if (typeof node === "string") {
          const label = node.trim();
          if (label && !seenNodes.has(label)) {
            seenNodes.add(label);
            nodeLabels.push(label);
            idToLabel.set(label, label);
          }
        } else if (node && typeof node === "object") {
          const label = (node.label || node.id || "").trim();
          if (label && !seenNodes.has(label)) {
            seenNodes.add(label);
            nodeLabels.push(label);
          }
          if (node.id && label) idToLabel.set(node.id, label);
        }
      }

      const stepEdges = raw.edges ?? [];
      explicitEdges.push(stepEdges);

      if (nodeLabels.length === 0 && stepEdges.length > 0) {
        for (const edge of stepEdges) {
          const fromLabel = idToLabel.get(edge.from) ?? edge.from.trim();
          const toLabel = idToLabel.get(edge.to) ?? edge.to.trim();
          for (const lbl of [fromLabel, toLabel]) {
            if (lbl && !seenNodes.has(lbl)) {
              seenNodes.add(lbl);
              nodeLabels.push(lbl);
            }
          }
        }
      }

      const caption = stripInlineMarkdown(raw.caption);
      const stepTitle =
        raw.title?.trim() ||
        nodeLabels[0] ||
        summarizeStepTitle(caption, `Step ${idx + 1}`);
      const flowNodes =
        nodeLabels.length > 0 ? nodeLabels : extractFlowNodes(raw.caption);
      const files = mergeUniqueStrings(
        raw.files ?? [],
        extractFiles(`${raw.caption} ${nodeLabels.join(" ")}`),
      );
      const checks = (raw.checks ?? []).map((c) => ({
        text: stripInlineMarkdown(c.text),
        done: Boolean(c.done),
      }));

      return {
        id: raw.id?.trim() || `step-${idx + 1}`,
        title: stepTitle,
        caption,
        tone: raw.tone ?? STEP_TONES[idx % STEP_TONES.length]!,
        files,
        checks,
        flowNodes,
      };
    });

    return {
      title,
      status: input.status,
      guardrails,
      steps,
      explicitEdges,
      sceneScript,
      hasStructuredContent: true,
    };
  }

  if (!trimmedDesc) {
    return {
      title,
      status: input.status,
      guardrails: [],
      steps: title
        ? [
            {
              id: "step-1",
              title,
              caption: title,
              tone: "blue",
              files: extractFiles(title),
              checks: [],
              flowNodes: extractFlowNodes(title),
            },
          ]
        : [],
      hasStructuredContent: false,
    };
  }

  const sections = splitIntoSections(trimmedDesc);
  const guardrails: WhiteboardGuardrail[] = [];
  const steps: WhiteboardStep[] = [];
  const acceptanceChecks: WhiteboardCheck[] = [];
  const acceptanceFiles: string[] = [];
  const acceptanceFlow: string[] = [];
  let acceptanceHeading = "";

  const hasExplicitHeadings = sections.some((s) => s.heading.length > 0);
  const hasAnyList = trimmedDesc
    .split(/\r?\n/)
    .some((line) => parseListItem(line) !== null);
  const hasAnyFlow = extractFlowNodes(trimmedDesc).length >= 2;

  for (const section of sections) {
    if (section.kind === "decided") {
      guardrails.push(...parseGuardrailsFromLines(section.lines));
      continue;
    }

    if (section.kind === "acceptance") {
      if (!acceptanceHeading && section.heading) {
        acceptanceHeading = section.heading;
      }
      const rawText = section.lines.join("\n");
      for (const file of extractFiles(rawText)) {
        if (!acceptanceFiles.includes(file)) acceptanceFiles.push(file);
      }
      for (const node of extractFlowNodes(rawText)) {
        if (!acceptanceFlow.includes(node)) acceptanceFlow.push(node);
      }
      for (const line of section.lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("```")) continue;
        const parsed = parseListItem(line);
        if (parsed) {
          acceptanceChecks.push({
            text: stripInlineMarkdown(parsed.text),
            done:
              parsed.kind === "check"
                ? Boolean(parsed.done)
                : input.status === "done",
          });
        } else {
          acceptanceChecks.push({
            text: stripInlineMarkdown(trimmed),
            done: input.status === "done",
          });
        }
      }
      continue;
    }

    if (section.kind === "goal") {
      steps.push(...buildStepsFromSection(section, steps.length));
      continue;
    }

    if (section.kind === "other") {
      steps.push(...buildStepsFromSection(section, steps.length));
      continue;
    }

    // Intro section (before any heading)
    if (hasAnyList || hasAnyFlow) {
      steps.push(...buildStepsFromSection(section, steps.length));
    }
  }

  if (acceptanceChecks.length > 0) {
    const doneCount = acceptanceChecks.filter((c) => c.done).length;
    const stepIndex = steps.length + 1;
    steps.push({
      id: `step-${stepIndex}`,
      title: acceptanceHeading || "Acceptance criteria",
      caption: `${doneCount}/${acceptanceChecks.length} checks complete`,
      tone: "green",
      files: acceptanceFiles,
      checks: acceptanceChecks,
      flowNodes: acceptanceFlow,
    });
  }

  const hasStructuredContent =
    hasExplicitHeadings || hasAnyList || hasAnyFlow || guardrails.length > 0;

  if (!hasStructuredContent) {
    const cleaned = stripInlineMarkdown(trimmedDesc);
    return {
      title,
      status: input.status,
      guardrails: [],
      steps: [
        {
          id: "step-1",
          title: title || summarizeStepTitle(cleaned, "Overview"),
          caption: cleaned,
          tone: "blue",
          files: extractFiles(trimmedDesc),
          checks: [],
          flowNodes: [],
        },
      ],
      hasStructuredContent: false,
    };
  }

  return {
    title,
    status: input.status,
    guardrails,
    steps,
    hasStructuredContent: true,
  };
}

// ---------------------------------------------------------------------------
// Deterministic hand-drawn SVG path helpers (zero external dependencies)
// ---------------------------------------------------------------------------

function createSeededRng(seed: number): () => number {
  let state = (Math.floor(seed) ^ 0x9e3779b9) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function round1(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

/**
 * Generates a deterministic, slightly organic hand-drawn closed rectangle SVG path.
 */
export function sketchBoxPath(
  x: number,
  y: number,
  w: number,
  h: number,
  seed = 1,
): string {
  const rand = createSeededRng(
    seed * 37 + Math.round(x) * 7 + Math.round(y) * 13 + Math.round(w) * 3,
  );
  const jitter = (scale: number) => (rand() - 0.5) * 2 * scale;

  const maxAmp = Math.min(2.2, Math.max(0.4, Math.min(w, h) * 0.04));
  const cornerAmp = maxAmp * 0.65;
  const bowAmp = maxAmp * 1.1;

  const tlx = x + jitter(cornerAmp);
  const tly = y + jitter(cornerAmp);
  const trx = x + w + jitter(cornerAmp);
  const try_ = y + jitter(cornerAmp);
  const brx = x + w + jitter(cornerAmp);
  const bry = y + h + jitter(cornerAmp);
  const blx = x + jitter(cornerAmp);
  const bly = y + h + jitter(cornerAmp);

  const topCx = (tlx + trx) / 2 + jitter(bowAmp);
  const topCy = (tly + try_) / 2 + jitter(bowAmp);
  const rightCx = (trx + brx) / 2 + jitter(bowAmp);
  const rightCy = (try_ + bry) / 2 + jitter(bowAmp);
  const bottomCx = (brx + blx) / 2 + jitter(bowAmp);
  const bottomCy = (bry + bly) / 2 + jitter(bowAmp);
  const leftCx = (blx + tlx) / 2 + jitter(bowAmp);
  const leftCy = (bly + tly) / 2 + jitter(bowAmp);

  return [
    `M ${round1(tlx)} ${round1(tly)}`,
    `Q ${round1(topCx)} ${round1(topCy)} ${round1(trx)} ${round1(try_)}`,
    `Q ${round1(rightCx)} ${round1(rightCy)} ${round1(brx)} ${round1(bry)}`,
    `Q ${round1(bottomCx)} ${round1(bottomCy)} ${round1(blx)} ${round1(bly)}`,
    `Q ${round1(leftCx)} ${round1(leftCy)} ${round1(tlx)} ${round1(tly)}`,
    "Z",
  ].join(" ");
}

/**
 * Generates a deterministic curved hand-drawn arrow line and arrowhead SVG path pair.
 */
export function sketchArrowPath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  seed = 1,
): { line: string; head: string } {
  const rand = createSeededRng(
    seed * 53 + Math.round(x1) * 11 + Math.round(y1) * 17 + Math.round(x2) * 5,
  );
  const jitter = (scale: number) => (rand() - 0.5) * 2 * scale;

  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy) || 1;
  const nx = -dy / dist;
  const ny = dx / dist;

  const bowDirection = rand() >= 0.5 ? 1 : -1;
  const bowMagnitude =
    Math.min(14, Math.max(2, dist * 0.09)) * (0.6 + rand() * 0.4);
  const cx = (x1 + x2) / 2 + nx * bowDirection * bowMagnitude + jitter(1.2);
  const cy = (y1 + y2) / 2 + ny * bowDirection * bowMagnitude + jitter(1.2);

  const line = `M ${round1(x1)} ${round1(y1)} Q ${round1(cx)} ${round1(cy)} ${round1(x2)} ${round1(y2)}`;

  const angle = Math.atan2(y2 - cy, x2 - cx);
  const headLen = Math.min(10, Math.max(5.5, dist * 0.14));
  const spread = 0.48;

  const leftAngle = angle + Math.PI - spread + jitter(0.06);
  const rightAngle = angle + Math.PI + spread + jitter(0.06);

  const ax = x2 + Math.cos(leftAngle) * headLen;
  const ay = y2 + Math.sin(leftAngle) * headLen;
  const bx = x2 + Math.cos(rightAngle) * headLen;
  const by = y2 + Math.sin(rightAngle) * headLen;

  const head = `M ${round1(ax)} ${round1(ay)} L ${round1(x2)} ${round1(y2)} L ${round1(bx)} ${round1(by)}`;

  return { line, head };
}

// ---------------------------------------------------------------------------
// SVG Data-URI Builder (matches `buildPlanEdgesSvgUri` for nsh `<Image>`)
// ---------------------------------------------------------------------------

export interface WhiteboardSvgBox {
  x: number;
  y: number;
  w: number;
  h: number;
  fill?: string;
  fillOpacity?: number;
  stroke: string;
  strokeWidth?: number;
  opacity?: number;
  dashed?: boolean;
  seed?: number;
}

export interface WhiteboardSvgArrow {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  stroke: string;
  strokeWidth?: number;
  opacity?: number;
  dashed?: boolean;
  seed?: number;
}

export interface WhiteboardSvgText {
  x: number;
  y: number;
  text: string;
  fill: string;
  fontSize?: number;
  fontWeight?: number | string;
  fontFamily?: string;
  anchor?: "start" | "middle" | "end";
  opacity?: number;
}

interface WhiteboardSvgPath {
  d: string;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  opacity?: number;
  dashed?: boolean;
}

export interface WhiteboardSvgSpec {
  width: number;
  height: number;
  background?: string;
  grid?: {
    color: string;
    spacing?: number;
    opacity?: number;
  };
  boxes?: readonly WhiteboardSvgBox[];
  arrows?: readonly WhiteboardSvgArrow[];
  paths?: readonly WhiteboardSvgPath[];
  texts?: readonly WhiteboardSvgText[];
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Encodes a crisp hand-drawn whiteboard SVG as a `data:image/svg+xml;utf8,...` URI
 * compatible with `nsh` `<Image>` rendering.
 */
export function buildWhiteboardSvgUri(spec: WhiteboardSvgSpec): string {
  const w = Math.max(1, Math.round(spec.width));
  const h = Math.max(1, Math.round(spec.height));
  const parts: string[] = [];

  if (spec.background) {
    parts.push(
      `<rect x="0" y="0" width="${w}" height="${h}" fill="${escapeXml(spec.background)}"/>`,
    );
  }

  if (spec.grid) {
    const spacing = Math.max(8, Math.round(spec.grid.spacing ?? 18));
    const opacity = spec.grid.opacity ?? 0.25;
    const color = escapeXml(spec.grid.color);
    parts.push(
      `<defs><pattern id="wb-dots" width="${spacing}" height="${spacing}" patternUnits="userSpaceOnUse"><circle cx="1.5" cy="1.5" r="1" fill="${color}" fill-opacity="${opacity}"/></pattern></defs>`,
    );
    parts.push(
      `<rect x="0" y="0" width="${w}" height="${h}" fill="url(#wb-dots)"/>`,
    );
  }

  for (let i = 0; i < (spec.boxes?.length ?? 0); i++) {
    const box = spec.boxes![i]!;
    const d = sketchBoxPath(box.x, box.y, box.w, box.h, box.seed ?? i + 1);
    const fill = box.fill ? escapeXml(box.fill) : "none";
    const fillOpacity =
      box.fillOpacity !== undefined ? ` fill-opacity="${box.fillOpacity}"` : "";
    // design-value: 1.5px hand-drawn SVG sketch stroke matches task-plan connector line weight
    const strokeWidth = box.strokeWidth ?? 1.5;
    const opacity =
      box.opacity !== undefined ? ` stroke-opacity="${box.opacity}"` : "";
    const dash = box.dashed ? ' stroke-dasharray="5 4"' : "";
    parts.push(
      `<path d="${d}" fill="${fill}"${fillOpacity} stroke="${escapeXml(box.stroke)}" stroke-width="${strokeWidth}"${opacity} stroke-linecap="round" stroke-linejoin="round"${dash}/>`,
    );
  }

  for (let i = 0; i < (spec.arrows?.length ?? 0); i++) {
    const arrow = spec.arrows![i]!;
    const { line, head } = sketchArrowPath(
      arrow.x1,
      arrow.y1,
      arrow.x2,
      arrow.y2,
      arrow.seed ?? i + 1,
    );
    const stroke = escapeXml(arrow.stroke);
    // design-value: 1.5px hand-drawn SVG sketch arrow stroke matches task-plan connector line weight
    const strokeWidth = arrow.strokeWidth ?? 1.5;
    const opacity =
      arrow.opacity !== undefined ? ` stroke-opacity="${arrow.opacity}"` : "";
    const dash = arrow.dashed ? ' stroke-dasharray="4 4"' : "";
    parts.push(
      `<path d="${line}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}"${opacity} stroke-linecap="round"${dash}/>`,
    );
    parts.push(
      `<path d="${head}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}"${opacity} stroke-linecap="round" stroke-linejoin="round"/>`,
    );
  }

  for (const rawPath of spec.paths ?? []) {
    const fill = rawPath.fill ? escapeXml(rawPath.fill) : "none";
    const strokeAttr = rawPath.stroke
      ? ` stroke="${escapeXml(rawPath.stroke)}"`
      : "";
    const strokeWidth =
      rawPath.strokeWidth !== undefined
        ? ` stroke-width="${rawPath.strokeWidth}"`
        : "";
    const opacity =
      rawPath.opacity !== undefined ? ` opacity="${rawPath.opacity}"` : "";
    const dash = rawPath.dashed ? ' stroke-dasharray="4 4"' : "";
    parts.push(
      `<path d="${escapeXml(rawPath.d)}" fill="${fill}"${strokeAttr}${strokeWidth}${opacity} stroke-linecap="round" stroke-linejoin="round"${dash}/>`,
    );
  }

  for (const label of spec.texts ?? []) {
    const fontSize = label.fontSize ?? 12;
    const fontWeight = label.fontWeight
      ? ` font-weight="${escapeXml(String(label.fontWeight))}"`
      : "";
    const fontFamily = label.fontFamily
      ? ` font-family="${escapeXml(label.fontFamily)}"`
      : ' font-family="ui-sans-serif, system-ui, -apple-system, sans-serif"';
    const anchor = label.anchor ? ` text-anchor="${label.anchor}"` : "";
    const opacity =
      label.opacity !== undefined ? ` fill-opacity="${label.opacity}"` : "";
    parts.push(
      `<text x="${round1(label.x)}" y="${round1(label.y)}" fill="${escapeXml(label.fill)}" font-size="${fontSize}"${fontWeight}${fontFamily}${anchor}${opacity}>${escapeXml(label.text)}</text>`,
    );
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${parts.join("")}</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/**
 * Returns true if the given Markdown contains an explicit fenced `whiteboard`
 * JSON block. Useful for chat message streams or artifact renderers that want
 * to opt into inline whiteboard rendering without coupling to task models.
 */
export function hasWhiteboardFence(markdown: string): boolean {
  return WHITEBOARD_FENCE_RE.test(markdown);
}

/**
 * Surface-agnostic entry point for parsing either an explicit fenced
 * `whiteboard` block or structured Markdown into a `TaskWhiteboardModel`.
 */
export function parseWhiteboardContent(
  input: WhiteboardContentInput,
): TaskWhiteboardModel {
  return parseTaskWhiteboard({
    title: input.title ?? "",
    description: input.markdown,
    status: input.status,
  });
}

// Minimum character length before a plain structured comment (without a fenced
// `whiteboard` block) automatically offers an inline whiteboard summary.
const INLINE_WHITEBOARD_MIN_CHARS = 220;

/**
 * Parses an agent comment or chat message into a whiteboard model when it
 * either contains an explicit fenced `whiteboard` block or is a long structured
 * delivery/summary message (e.g. deliverables, file changes, verification).
 * Returns `null` for short or casual messages so they stay plain Markdown.
 */
export function parseInlineWhiteboard(
  markdown: string,
): TaskWhiteboardModel | null {
  const trimmed = markdown.trim();
  if (!trimmed) return null;

  if (hasWhiteboardFence(trimmed)) {
    return parseWhiteboardContent({ markdown: trimmed });
  }

  if (trimmed.length < INLINE_WHITEBOARD_MIN_CHARS) return null;

  const model = parseWhiteboardContent({ markdown: trimmed });
  if (!model.hasStructuredContent) return null;

  // Lift explicit negative/safety notes from the opening summary line (e.g. "未执行 git push")
  // into guardrails when no explicit Decided section exists.
  if (model.guardrails.length === 0) {
    const firstLine = stripInlineMarkdown(trimmed.split(/\r?\n/)[0] ?? "");
    const clauses = firstLine
      .split(/[，,；;（）()]/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 3 && s.length <= 40);
    for (const clause of clauses) {
      if (NEGATIVE_GUARDRAIL_RE.test(clause)) {
        model.guardrails.push({ text: clause, tone: "no" });
      }
    }
  }

  const totalFiles = model.steps.reduce((acc, s) => acc + s.files.length, 0);
  if (model.steps.length < 2 && totalFiles < 2) return null;

  // Derive a clean short title from the opening line when none was provided
  if (!model.title) {
    const firstLine = stripInlineMarkdown(trimmed.split(/\r?\n/)[0] ?? "");
    model.title = summarizeStepTitle(firstLine, model.steps[0]?.title ?? "");
  }

  return model;
}

function resolveNamedColor(
  raw: string | undefined,
  palette: {
    ink: string;
    blue: string;
    green: string;
    amber: string;
    red: string;
    violet: string;
    muted: string;
  },
): string | undefined {
  if (!raw) return undefined;
  switch (raw.toLowerCase()) {
    case "blue":
    case "teal":
      return palette.blue;
    case "green":
      return palette.green;
    case "amber":
    case "yellow":
    case "orange":
      return palette.amber;
    case "red":
    case "pink":
      return palette.red;
    case "violet":
    case "purple":
      return palette.violet;
    case "gray":
    case "grey":
      return palette.muted;
    case "black":
    case "white":
      return palette.ink;
    default:
      return raw;
  }
}

/**
 * Replays a declarative scene-step script (`steps[0..stepIndex]`) in a 1280×720
 * virtual canvas and renders the accumulated hand-drawn SVG data URI.
 * Supports `scene` reset, `add` (`rectangle`, `ellipse`, `diamond`, `arrow`,
 * `text`, `emoji`), `update`, `remove`, `point`/`pulse` highlight, and `send`
 * signal dots along arrows.
 */
export function renderWhiteboardSceneSvgUri(
  script: WhiteboardSceneScript,
  stepIndex: number,
  theme: {
    background: string;
    gridColor: string;
    ink: string;
    muted: string;
    cardBg: string;
    blue: string;
    green: string;
    amber: string;
    red: string;
    violet: string;
    isDark: boolean;
  },
): string {
  const virtualW = 1280;
  const virtualH = 720;
  const clampedIdx = Math.max(
    0,
    Math.min(script.steps.length - 1, Math.floor(stepIndex)),
  );

  const elements = new Map<string, WhiteboardSceneElement>();
  const order: string[] = [];
  let activeTitle = script.title ?? "";
  let pointedIds = new Set<string>();
  let sentIds = new Set<string>();

  for (let i = 0; i <= clampedIdx; i++) {
    const step = script.steps[i]!;
    if (step.scene) {
      elements.clear();
      order.length = 0;
    }
    if (step.title) activeTitle = step.title;
    pointedIds = new Set<string>();
    sentIds = new Set<string>();

    for (const action of step.do ?? []) {
      if (action.add) {
        const list = Array.isArray(action.add) ? action.add : [action.add];
        for (const el of list) {
          if (!el || typeof el.id !== "string") continue;
          if (!elements.has(el.id)) order.push(el.id);
          elements.set(el.id, { ...el });
        }
      }
      if (action.update) {
        const list = Array.isArray(action.update)
          ? action.update
          : [action.update];
        for (const patch of list) {
          if (!patch || typeof patch.id !== "string") continue;
          const prev = elements.get(patch.id);
          if (!prev) continue;
          elements.set(patch.id, {
            ...prev,
            ...patch,
            x:
              patch.x !== undefined ? patch.x : (prev.x ?? 0) + (patch.dx ?? 0),
            y:
              patch.y !== undefined ? patch.y : (prev.y ?? 0) + (patch.dy ?? 0),
          });
        }
      }
      if (action.remove) {
        const list = Array.isArray(action.remove)
          ? action.remove
          : [action.remove];
        for (const id of list) {
          elements.delete(id);
        }
      }
      if (action.point) pointedIds.add(action.point);
      if (action.pulse) pointedIds.add(action.pulse);
      if (action.send) sentIds.add(action.send);
    }
  }

  const parts: string[] = [];
  parts.push(
    `<rect x="0" y="0" width="${virtualW}" height="${virtualH}" fill="${escapeXml(theme.background)}"/>`,
  );
  // design-value: subtle 0.16 micro-dot grid in 1280x720 virtual whiteboard space
  const dotGridSpacing = 32;
  const dotGridOpacity = 0.16;
  parts.push(
    `<defs><pattern id="sc-dots" width="${dotGridSpacing}" height="${dotGridSpacing}" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="2" fill="${escapeXml(theme.gridColor)}" opacity="${dotGridOpacity}"/></pattern></defs>`,
  );
  parts.push(
    `<rect x="0" y="0" width="${virtualW}" height="${virtualH}" fill="url(#sc-dots)"/>`,
  );

  if (activeTitle) {
    parts.push(
      `<text x="${virtualW / 2}" y="58" fill="${escapeXml(theme.ink)}" font-size="32" font-weight="700" font-family="ui-sans-serif, system-ui, -apple-system, sans-serif" text-anchor="middle">${escapeXml(activeTitle)}</text>`,
    );
  }

  const centerOf = (el: WhiteboardSceneElement) => ({
    cx: (el.x ?? 0) + (el.width ?? 220) / 2,
    cy: (el.y ?? 0) + (el.height ?? 110) / 2,
    w: el.width ?? 220,
    h: el.height ?? 110,
  });

  // First pass: non-arrow shapes & text
  let seedCounter = 1;
  for (const id of order) {
    const el = elements.get(id);
    if (!el) continue;
    const kind =
      el.type ??
      (el.from && el.to
        ? "arrow"
        : el.emoji
          ? "emoji"
          : el.text && el.width === undefined
            ? "text"
            : "rectangle");
    if (kind === "arrow") continue;

    const x = el.x ?? 80;
    const y = el.y ?? 140;
    const w = el.width ?? 220;
    const h = el.height ?? 110;
    const stroke =
      resolveNamedColor(el.strokeColor ?? el.color, theme) ?? theme.blue;
    const fill =
      resolveNamedColor(el.backgroundColor, theme) ??
      (el.color ? resolveNamedColor(el.color, theme) : undefined) ??
      theme.cardBg;
    const sw = el.strokeWidth ?? 3;
    const dash = el.dashed ? ' stroke-dasharray="10 8"' : "";
    const pointed = pointedIds.has(id);

    if (kind === "rectangle") {
      const d = sketchBoxPath(x, y, w, h, seedCounter * 13);
      parts.push(
        `<path d="${d}" fill="${escapeXml(fill)}" fill-opacity="${theme.isDark ? 0.24 : 0.85}" stroke="${escapeXml(stroke)}" stroke-width="${pointed ? sw + 1.5 : sw}" stroke-linecap="round" stroke-linejoin="round"${dash}/>`,
      );
    } else if (kind === "ellipse") {
      parts.push(
        `<ellipse cx="${round1(x + w / 2)}" cy="${round1(y + h / 2)}" rx="${round1(w / 2)}" ry="${round1(h / 2)}" fill="${escapeXml(fill)}" fill-opacity="${theme.isDark ? 0.24 : 0.85}" stroke="${escapeXml(stroke)}" stroke-width="${pointed ? sw + 1.5 : sw}"${dash}/>`,
      );
    } else if (kind === "diamond") {
      const cx = round1(x + w / 2);
      const cy = round1(y + h / 2);
      const d = `M ${cx} ${round1(y)} L ${round1(x + w)} ${cy} L ${cx} ${round1(y + h)} L ${round1(x)} ${cy} Z`;
      parts.push(
        `<path d="${d}" fill="${escapeXml(fill)}" fill-opacity="${theme.isDark ? 0.24 : 0.85}" stroke="${escapeXml(stroke)}" stroke-width="${pointed ? sw + 1.5 : sw}" stroke-linejoin="round"${dash}/>`,
      );
    } else if (kind === "text") {
      const fs = el.fontSize ?? 32;
      const color = resolveNamedColor(el.color, theme) ?? theme.ink;
      parts.push(
        `<text x="${round1(x)}" y="${round1(y + fs)}" fill="${escapeXml(color)}" font-size="${fs}" font-weight="600" font-family="ui-sans-serif, system-ui, -apple-system, sans-serif">${escapeXml(el.text ?? el.label ?? "")}</text>`,
      );
    } else if (kind === "emoji") {
      const fs = Math.round((el.width ?? 72) * 0.75);
      parts.push(
        `<text x="${round1(x + (el.width ?? 72) / 2)}" y="${round1(y + fs)}" font-size="${fs}" text-anchor="middle">${escapeXml(el.emoji ?? "")}</text>`,
      );
    }

    if (kind !== "text" && kind !== "emoji" && (el.label || el.text)) {
      const lines = (el.label ?? el.text ?? "").split("\n").slice(0, 3);
      const fs = el.fontSize ?? 24;
      const startY =
        y + h / 2 - ((lines.length - 1) * (fs + 6)) / 2 + fs * 0.35;
      for (let li = 0; li < lines.length; li++) {
        parts.push(
          `<text x="${round1(x + w / 2)}" y="${round1(startY + li * (fs + 6))}" fill="${escapeXml(theme.ink)}" font-size="${fs}" font-weight="600" font-family="ui-sans-serif, system-ui, -apple-system, sans-serif" text-anchor="middle">${escapeXml(lines[li]!)}</text>`,
        );
      }
    }

    if (pointed) {
      parts.push(
        `<circle cx="${round1(x + w - 10)}" cy="${round1(y + 10)}" r="14" fill="${escapeXml(theme.red)}" fill-opacity="0.28"/>`,
      );
      parts.push(
        `<circle cx="${round1(x + w - 10)}" cy="${round1(y + 10)}" r="6" fill="${escapeXml(theme.red)}"/>`,
      );
    }
    seedCounter += 1;
  }

  // Second pass: arrows connecting `from` -> `to`
  for (const id of order) {
    const el = elements.get(id);
    if (!el) continue;
    const isArrow = el.type === "arrow" || (Boolean(el.from) && Boolean(el.to));
    if (!isArrow || !el.from || !el.to) continue;
    const src = elements.get(el.from);
    const dst = elements.get(el.to);
    if (!src || !dst) continue;

    const a = centerOf(src);
    const b = centerOf(dst);
    const dx = b.cx - a.cx;
    const dy = b.cy - a.cy;
    const x1 =
      Math.abs(dx) >= Math.abs(dy)
        ? a.cx + Math.sign(dx) * (a.w / 2 + 6)
        : a.cx;
    const y1 =
      Math.abs(dx) >= Math.abs(dy)
        ? a.cy
        : a.cy + Math.sign(dy) * (a.h / 2 + 6);
    const x2 =
      Math.abs(dx) >= Math.abs(dy)
        ? b.cx - Math.sign(dx) * (b.w / 2 + 8)
        : b.cx;
    const y2 =
      Math.abs(dx) >= Math.abs(dy)
        ? b.cy
        : b.cy - Math.sign(dy) * (b.h / 2 + 8);

    const stroke =
      resolveNamedColor(el.strokeColor ?? el.color, theme) ?? theme.amber;
    const sw = el.strokeWidth ?? 3.2;
    const { line, head } = sketchArrowPath(x1, y1, x2, y2, seedCounter * 19);
    const dash = el.dashed ? ' stroke-dasharray="10 8"' : "";
    parts.push(
      `<path d="${line}" fill="none" stroke="${escapeXml(stroke)}" stroke-width="${sw}" stroke-linecap="round"${dash}/>`,
    );
    parts.push(
      `<path d="${head}" fill="none" stroke="${escapeXml(stroke)}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/>`,
    );

    const midX = (x1 + x2) / 2;
    const midY = (y1 + y2) / 2;
    if (sentIds.has(id)) {
      parts.push(
        `<circle cx="${round1(midX)}" cy="${round1(midY)}" r="13" fill="${escapeXml(stroke)}" fill-opacity="0.32"/>`,
      );
      parts.push(
        `<circle cx="${round1(midX)}" cy="${round1(midY)}" r="6" fill="${escapeXml(stroke)}"/>`,
      );
    }
    if (el.label) {
      parts.push(
        `<text x="${round1(midX)}" y="${round1(midY - 14)}" fill="${escapeXml(stroke)}" font-size="22" font-weight="600" font-family="ui-sans-serif, system-ui, -apple-system, sans-serif" text-anchor="middle">${escapeXml(el.label)}</text>`,
      );
    }
    seedCounter += 1;
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${virtualW}" height="${virtualH}" viewBox="0 0 ${virtualW} ${virtualH}">${parts.join("")}</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
