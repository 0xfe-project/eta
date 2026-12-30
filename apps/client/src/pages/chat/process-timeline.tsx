import type { RunBlock, ToolBlock } from "@eta/client-contracts";
import type { FilePatch, PlanItem } from "@eta/client-contracts/tool-shape";
import type { JSX } from "nsh";
import type { IconName } from "../../components/icons";
import type {
  StepGroup,
  StepKind,
  StepTitle,
  TimelineItem,
} from "../../shared/process-timeline";
import { shapeOf, withoutAnsi } from "@eta/client-contracts/tool-shape";
import { cleanup, computed, effect, signal, View } from "nsh";
import { createParts } from "nsh-ui-sdk";
import { disclosure } from "nsh-ui-sdk/primitives";
import {
  colors,
  focusRing,
  Icon,
  Label,
  Markdown,
  row,
} from "../../components";
import { Spinner } from "../../components/spinner";
import { control, icon, opacity, space } from "../../components/tokens";
import { uiText } from "../../i18n";
import { ProcessDetails } from "../../services/process-detail";
import { foldSteps, titleOf } from "../../shared/process-timeline";

const DisclosureParts = createParts(disclosure);

/** The column the steps' icons and the line between them stand in. */
const railWidth = icon.md;
/** More steps than this start with the earlier ones behind one row. */
const shownSteps = 12;
/** A long body shows this much before it is opened whole. */
const foldLines = 12;
const foldChars = 1200;
/** A call that is over sooner than this never opens, so nothing flashes. */
const openDelay = 400;
/** A thought open by itself keeps to its newest lines, this tall. */
const glimpseHeight = 96;

const stepIcons: Record<StepKind, IconName> = {
  read: "book",
  search: "search",
  edit: "pencil",
  write: "pencil",
  command: "terminal",
  plan: "tasks",
  script: "terminal",
  tool: "plug",
};

/**
 * What the reader opened or folded, by reply and step. The transcript recycles
 * its rows, so a choice kept in a row's own view would not outlive scrolling.
 */
const choices = signal<Record<string, boolean>>({});

export const stepOpen = (key: string, otherwise: boolean) =>
  choices()[key] ?? otherwise;

/** Fold what the reader has not opened or folded themselves. */
export const foldUnlessChosen = (key: string) =>
  choices.update((now) => (key in now ? now : { ...now, [key]: false }));

export const setStepOpen = (key: string, open: boolean) =>
  choices.update((now) => ({ ...now, [key]: open }));

/**
 * A reply's steps in order on one line: what it said as plain words, what it
 * thought and did as one row each that opens to the details. The step being
 * worked on is open; once it is over it folds, unless the reader chose.
 */
export function ProcessTimeline(props: {
  /** The reply the steps are of. */
  id: string;
  steps: RunBlock[];
  live: boolean;
}) {
  const c = colors();
  const items = computed(() => foldSteps(props.steps));
  const key = () => `${props.id}:earlier`;
  const hidden = () =>
    stepOpen(key(), false) ? 0 : Math.max(0, items().length - shownSteps);
  const shown = computed(() => items().slice(hidden()));
  const onRail = (item: TimelineItem | undefined) =>
    item !== undefined && item.type !== "text" && item.type !== "steer";
  return (
    <View>
      <If when={hidden()}>
        <View
          role="button"
          onPress={() => setStepOpen(key(), true)}
          hoverStyle={{ opacity: opacity.muted }}
          focusVisibleStyle={focusRing(c())}
          style={{
            alignSelf: "flex-start",
            paddingLeft: railWidth + space[8],
            paddingBottom: space[8],
            cursor: "pointer",
          }}
        >
          <Label variant="small" tone="muted">
            {uiText("processEarlier", { count: hidden() })}
          </Label>
        </View>
      </If>
      <Each of={shown()} key={(item) => item.id}>
        {(item, index) => (
          <TimelineStep
            value={item()}
            reply={props.id}
            current={props.live && index() === shown().length - 1}
            joined={onRail(shown()[index() + 1])}
          />
        )}
      </Each>
    </View>
  );
}

function TimelineStep(props: {
  value: TimelineItem;
  reply: string;
  /** The newest step of a reply at work. */
  current: boolean;
  /** Another step follows on the line. */
  joined: boolean;
}) {
  const call = () =>
    props.value.type === "tool" || props.value.type === "group"
      ? props.value
      : undefined;
  const thought = () =>
    props.value.type === "thinking" ? props.value : undefined;
  const words = () => (props.value.type === "text" ? props.value : undefined);
  return (
    <>
      <If when={call()}>
        {(step) => (
          <CallStep value={step()} reply={props.reply} joined={props.joined} />
        )}
      </If>
      <If when={thought()}>
        {(step) => (
          <ThinkingStep
            reply={props.reply}
            id={step().id}
            text={step().text}
            current={props.current}
            joined={props.joined}
          />
        )}
      </If>
      <If when={words()}>
        {(step) => (
          // Inset as the answer is, which the last words become.
          <View
            style={{
              paddingTop: space[2],
              paddingBottom: space[8],
              paddingHorizontal: space[2],
            }}
          >
            <Markdown value={step().text} streaming={props.current} />
          </View>
        )}
      </If>
      <If when={props.value.type === "steer"}>
        {/* Where the run took words inserted into it: a trace, not the words again. */}
        <View style={{ paddingVertical: space[4], alignItems: "center" }}>
          <Label variant="caption" tone="faint" mono>
            {uiText("insertReceived")}
          </Label>
        </View>
      </If>
    </>
  );
}

/** A step on the line: its icon, its one-line title, and what it opens to. */
function StepRow(props: {
  icon: IconName;
  failed?: boolean;
  label: string;
  open: boolean;
  onOpen?: (open: boolean) => void;
  joined: boolean;
  title: JSX.Element;
  children?: JSX.Element;
}) {
  const c = colors();
  return (
    <View style={{ flexDirection: "row", gap: space[8] }}>
      <View style={{ width: railWidth, alignItems: "center" }}>
        <View style={{ height: control.sm, justifyContent: "center" }}>
          <Icon
            name={props.icon}
            size={icon.md}
            tone={props.failed ? "red" : "muted"}
          />
        </View>
        <If when={props.joined}>
          <View
            style={{ width: space[1], flex: 1, backgroundColor: c().border }}
          />
        </If>
      </View>
      <DisclosureParts.Root
        open={props.open}
        onOpenChange={(open: boolean) => props.onOpen?.(open)}
        disabled={!props.onOpen}
        style={{ flex: 1, minWidth: 0, paddingBottom: space[4] }}
      >
        <DisclosureParts.Trigger
          // On the trigger, not the root: the root says a new label only once it opens or folds.
          accessibilityLabel={props.label}
          hoverStyle={props.onOpen ? { opacity: opacity.muted } : undefined}
          focusVisibleStyle={focusRing(c())}
          style={{
            ...row,
            minHeight: control.sm,
            gap: space[8],
            alignSelf: "flex-start",
            maxWidth: "100%",
            cursor: props.onOpen ? "pointer" : undefined,
          }}
        >
          {props.title}
          <If when={props.onOpen}>
            <Icon
              name={props.open ? "down" : "right"}
              size={icon.sm}
              tone="faint"
            />
          </If>
        </DisclosureParts.Trigger>
        <DisclosureParts.Content
          style={{
            paddingTop: space[4],
            paddingBottom: space[8],
            gap: space[8],
          }}
        >
          {props.children}
        </DisclosureParts.Content>
      </DisclosureParts.Root>
    </View>
  );
}

function ThinkingStep(props: {
  reply: string;
  id: string;
  text: string;
  current: boolean;
  joined: boolean;
}) {
  const key = () => `${props.reply}:${props.id}`;
  const detail = ProcessDetails();
  const detailed = () => detail.detail() === "detailed";
  const open = () => stepOpen(key(), props.current || detailed());
  /** Open by itself, it keeps to its newest lines; opened by the reader, it is whole. */
  const glimpse = () => choices()[key()] === undefined && !detailed();
  return (
    <StepRow
      icon="captain"
      label={uiText("runThinking")}
      open={open()}
      onOpen={(next) => setStepOpen(key(), next)}
      joined={props.joined}
      title={
        <Label variant="small" tone="muted">
          {uiText("runThinking")}
        </Label>
      }
    >
      <View
        style={{
          maxHeight: glimpse() ? glimpseHeight : undefined,
          overflow: "hidden",
          justifyContent: "flex-end",
        }}
      >
        <View style={{ flexShrink: 0 }}>
          <Label variant="small" tone="muted">
            {props.text.trim()}
          </Label>
        </View>
      </View>
    </StepRow>
  );
}

/** A call in words: what was done, to what, and how it went. */
function StepTitleLine(props: { title: StepTitle; running: boolean }) {
  return (
    <>
      <Label
        variant="small"
        tone={props.running ? "ink" : "muted"}
        lines={1}
        style={{ flexShrink: 0 }}
      >
        {props.title.verb}
      </Label>
      <If when={props.title.target}>
        <Label variant="small" lines={1} style={{ flexShrink: 1, minWidth: 0 }}>
          {props.title.target}
        </Label>
      </If>
      <If when={props.title.added}>
        <Label variant="small" tone="green">{`+${props.title.added}`}</Label>
      </If>
      <If when={props.title.removed}>
        <Label variant="small" tone="red">{`−${props.title.removed}`}</Label>
      </If>
      <If when={props.title.note}>
        <Label variant="small" tone="red" style={{ flexShrink: 0 }}>
          {props.title.note}
        </Label>
      </If>
    </>
  );
}

/**
 * The newest step of a reply at work as one line of one height, for a reply
 * whose steps are folded: what the agent is doing now.
 */
export function CurrentStep(props: { steps: RunBlock[] }) {
  const newest = computed(() =>
    foldSteps(props.steps)
      .filter((step) => step.type !== "steer")
      .at(-1),
  );
  const call = () => {
    const step = newest();
    return step?.type === "tool" || step?.type === "group" ? step : undefined;
  };
  const words = () => {
    const step = newest();
    if (step?.type === "thinking") return uiText("runThinking");
    return step?.type === "text"
      ? (step.text.trim().split("\n").at(-1) ?? "")
      : "";
  };
  return (
    <If
      when={call()}
      else={
        <Label variant="small" lines={1} style={{ flexShrink: 1, minWidth: 0 }}>
          {words()}
        </Label>
      }
    >
      {(step) => (
        <StepTitleLine
          title={titleOf(step())}
          running={
            step().type === "tool" && (step() as ToolBlock).status === "running"
          }
        />
      )}
    </If>
  );
}

function CallStep(props: {
  value: ToolBlock | StepGroup;
  reply: string;
  joined: boolean;
}) {
  const c = colors();
  const title = computed(() => titleOf(props.value));
  const tool = () => (props.value.type === "tool" ? props.value : undefined);
  const group = () => (props.value.type === "group" ? props.value : undefined);
  const running = () => tool()?.status === "running";
  const key = () => `${props.reply}:${props.value.id}`;
  // A command, or a file being written, is worth watching while it runs.
  const lasting = signal(false);
  effect(() => {
    lasting.set(false);
    if (!running() || !["command", "edit", "write"].includes(title().kind))
      return;
    const timer = setTimeout(() => lasting.set(true), openDelay);
    cleanup(() => clearTimeout(timer));
  });
  const opens = () => {
    const step = tool();
    return (
      !step || step.output || shapeOf(step).kind !== "other" || hasInput(step)
    );
  };
  const open = () => Boolean(opens()) && stepOpen(key(), lasting());
  const label = () =>
    [title().verb, title().target, title().note].filter(Boolean).join(" ");
  return (
    <StepRow
      icon={stepIcons[title().kind]}
      failed={title().failed}
      label={label()}
      open={open()}
      onOpen={opens() ? (next) => setStepOpen(key(), next) : undefined}
      joined={props.joined}
      title={
        <>
          <StepTitleLine title={title()} running={running()} />
          <If when={running()}>
            <Spinner size={icon.sm} tone="muted" />
          </If>
        </>
      }
    >
      <If
        when={group()}
        else={<If when={tool()}>{(step) => <CallBody value={step()} />}</If>}
      >
        {(items) => (
          <View
            style={{
              borderLeftWidth: 1,
              borderColor: c().border,
              paddingLeft: space[8],
            }}
          >
            <Each of={items().tools} key={(step) => step.id}>
              {(step) => (
                <CallStep value={step()} reply={props.reply} joined={false} />
              )}
            </Each>
          </View>
        )}
      </If>
    </StepRow>
  );
}

function hasInput(step: ToolBlock) {
  return (
    step.input !== undefined &&
    step.input !== null &&
    step.input !== "" &&
    JSON.stringify(step.input) !== "{}"
  );
}

/** What a call was, drawn for what it did: a terminal, a diff, a plan. */
function CallBody(props: { value: ToolBlock }) {
  const shape = computed(() => shapeOf(props.value));
  const command = () => {
    const value = shape();
    return value.kind === "command" ? value.command : undefined;
  };
  const files = (): FilePatch[] => {
    const value = shape();
    return value.kind === "patch" ? value.files : [];
  };
  const written = () => {
    const value = shape();
    return value.kind === "write" ? value : undefined;
  };
  const plan = (): PlanItem[] => {
    const value = shape();
    return value.kind === "plan" ? value.items : [];
  };
  const input = () => {
    const { input, name } = props.value;
    if (shape().kind !== "other" || !hasInput(props.value)) return "";
    if (typeof input === "string") return input;
    if (
      name.startsWith("esmrun") &&
      typeof input === "object" &&
      input !== null &&
      "script" in input &&
      typeof input.script === "string"
    )
      return input.script;
    return JSON.stringify(input, null, 2);
  };
  /** An edit that went through only repeats itself in its result. */
  const output = () =>
    ["patch", "write", "plan"].includes(shape().kind) &&
    props.value.status !== "failed"
      ? ""
      : withoutAnsi(props.value.output ?? "").trimEnd();
  return (
    <>
      <If when={command()}>{(text) => <TextBlock text={`$ ${text()}`} />}</If>
      <Each of={files()} key={(file) => file.path}>
        {(file) => <PatchBlock file={file()} />}
      </Each>
      <If when={written()}>
        {(file) => <TextBlock title={file().path} text={file().content} />}
      </If>
      <Each of={plan()} key={(item) => item.content}>
        {(item) => (
          <View style={{ flexDirection: "row", gap: space[8] }}>
            <Label variant="small" tone="muted">
              {item().status === "completed"
                ? "■"
                : item().status === "in_progress"
                  ? "▣"
                  : "□"}
            </Label>
            <Label
              variant="small"
              tone={item().status === "completed" ? "muted" : "ink"}
              style={{ flex: 1 }}
            >
              {item().content}
            </Label>
          </View>
        )}
      </Each>
      <If when={input()}>{(text) => <TextBlock text={text()} />}</If>
      <If when={output()}>{(text) => <TextBlock text={text()} muted />}</If>
    </>
  );
}

function BlockFrame(props: {
  title?: string;
  long: boolean;
  whole: boolean;
  onToggle: () => void;
  children: JSX.Element;
}) {
  const c = colors();
  return (
    <View
      style={{
        borderWidth: 1,
        borderColor: c().border,
        backgroundColor: c().surface,
      }}
    >
      <If when={props.title}>
        <View
          style={{
            paddingVertical: space[4],
            paddingHorizontal: space[8],
            borderBottomWidth: 1,
            borderColor: c().border,
          }}
        >
          <Label variant="caption" tone="muted" lines={1}>
            {props.title}
          </Label>
        </View>
      </If>
      <View selectable style={{ paddingVertical: space[8] }}>
        {props.children}
      </View>
      <If when={props.long}>
        <View
          role="button"
          onPress={props.onToggle}
          hoverStyle={{ backgroundColor: c().selected }}
          focusVisibleStyle={focusRing(c())}
          style={{
            paddingVertical: space[4],
            paddingHorizontal: space[8],
            borderTopWidth: 1,
            borderColor: c().border,
            cursor: "pointer",
          }}
        >
          <Label variant="caption" tone="muted">
            {uiText(props.whole ? "collapseDetails" : "stepShowAll")}
          </Label>
        </View>
      </If>
    </View>
  );
}

function TextBlock(props: { text: string; title?: string; muted?: boolean }) {
  const whole = signal(false);
  const cut = computed(() =>
    props.text.split("\n").slice(0, foldLines).join("\n").slice(0, foldChars),
  );
  return (
    <BlockFrame
      title={props.title}
      long={cut().length < props.text.length}
      whole={whole()}
      onToggle={() => whole.set(!whole())}
    >
      <Label
        variant="small"
        mono
        tone={props.muted ? "muted" : "ink"}
        style={{
          paddingHorizontal: space[8],
        }}
      >
        {whole() ? props.text : cut()}
      </Label>
    </BlockFrame>
  );
}

function PatchBlock(props: { file: FilePatch }) {
  const c = colors();
  const whole = signal(false);
  const lines = computed(() =>
    props.file.patch
      .trimEnd()
      .split("\n")
      .filter((line) => !/^(?:\+\+\+|---|Index:|===|\\|@@)/.test(line)),
  );
  return (
    <BlockFrame
      title={props.file.path}
      long={lines().length > foldLines}
      whole={whole()}
      onToggle={() => whole.set(!whole())}
    >
      <Each of={whole() ? lines() : lines().slice(0, foldLines)}>
        {(line) => (
          <View
            style={{
              paddingHorizontal: space[8],
              backgroundColor: line().startsWith("+")
                ? c().greenFill
                : line().startsWith("-")
                  ? c().redFill
                  : undefined,
            }}
          >
            <Label
              variant="small"
              tone={
                line().startsWith("+")
                  ? "green"
                  : line().startsWith("-")
                    ? "red"
                    : "muted"
              }
              mono
            >
              {line() || " "}
            </Label>
          </View>
        )}
      </Each>
    </BlockFrame>
  );
}
