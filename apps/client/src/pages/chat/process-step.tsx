import type { RunBlock } from "@eta/client-contracts";
import type { JSX } from "nsh";
import { signal, View } from "nsh";
import { Caption, colors, Icon, Label, Markdown, row } from "../../components";
import { Spinner } from "../../components/spinner";
import { icon, layer, space, weight } from "../../components/tokens";
import { uiText } from "../../i18n";
import { ProcessDetails } from "../../services/process-detail";
import {
  formatProcessTally,
  toolTally,
  toolTitle,
} from "../../shared/process-helpers";
import { ToolOutput } from "./run/tool-code";

/** A step's row in a reply's process. */
const stepRowHeight = 32;

/** A step's title row while its content is open: it stays at the top of the window until the step ends. */
const stuck = (borderColor: string) =>
  ({
    position: "sticky",
    top: 0,
    zIndex: layer.sticky,
    borderBottomWidth: 1,
    borderColor,
  }) as const;

export function ProcessStep(props: { value: RunBlock }) {
  const c = colors();
  const tool = () => (props.value.type === "tool" ? props.value : undefined);
  // A list recycles a step's view for another step: what was opened is kept
  // for the step it was opened on.
  const opened = signal<string | undefined>(undefined);
  const expanded = () => opened() === props.value.id;
  const toggle = () => {
    opened.set(expanded() ? undefined : props.value.id);
  };
  const title = () => {
    const step = tool();
    if (!step) return "";
    const { name, detail } = toolTitle(step);
    return name + (detail ? ` · ${detail}` : "");
  };
  return (
    <If
      when={tool()}
      else={
        <If
          when={props.value.type === "steer"}
          else={
            <TextStep
              id={props.value.id}
              kind={props.value.type === "thinking" ? "thinking" : "note"}
              text={
                props.value.type === "thinking" || props.value.type === "text"
                  ? props.value.text
                  : ""
              }
            />
          }
        >
          {/* Where the run took words inserted into it: a trace, not the words again. */}
          <View
            style={{
              paddingVertical: space[4],
              paddingHorizontal: space[12],
              borderBottomWidth: 1,
              borderColor: c().border,
              alignItems: "center",
            }}
          >
            <Label variant="caption" tone="faint" mono>
              {uiText("insertReceived")}
            </Label>
          </View>
        </If>
      }
    >
      {(step) => (
        <View>
          <View
            role={step().output ? "button" : undefined}
            onPress={step().output ? toggle : undefined}
            style={{
              ...row,
              minHeight: stepRowHeight,
              paddingHorizontal: space[12],
              gap: space[8],
              borderBottomWidth: 1,
              borderColor: c().border,
              ...(expanded() && step().output
                ? { ...stuck(c().border), backgroundColor: c().canvas }
                : {}),
            }}
          >
            <Label variant="small" mono lines={1} style={{ flex: 1 }}>
              {title()}
            </Label>
            <If
              when={step().status === "running"}
              else={
                <If
                  when={step().status === "completed"}
                  else={
                    <View
                      testID="step-failed"
                      accessibilityLabel={uiText("failed")}
                    >
                      <Icon name="warning" size={icon.md} tone="red" />
                    </View>
                  }
                >
                  <View testID="step-check" accessibilityLabel={uiText("done")}>
                    <Icon name="check" size={icon.md} tone="green" />
                  </View>
                </If>
              }
            >
              <View
                testID="step-spinner"
                accessibilityLabel={uiText("inProgress")}
              >
                <Spinner size={icon.md} tone="ink" />
              </View>
            </If>
          </View>
          <If when={expanded() && step().output}>
            <View style={{ padding: space[8], backgroundColor: c().surface }}>
              <ToolOutput text={step().output ?? ""} tone="muted" />
            </View>
          </If>
        </View>
      )}
    </If>
  );
}

/**
 * A thought or something the agent said on the way: a small title that opens
 * to it. Words start open, in small type; a thought starts folded, or open
 * when the process shows in detail. Once toggled, the reader's choice holds.
 */
function TextStep(props: {
  id: string;
  kind: "thinking" | "note";
  text: string;
}) {
  const c = colors();
  const processDetail = ProcessDetails();
  const opensAtFirst = () =>
    props.kind === "note" || processDetail.detail() === "detailed";
  // What the reader set it to, for the step they set.
  const chosen = signal<{ id: string; open: boolean } | undefined>(undefined);
  const open = () => {
    const choice = chosen();
    return choice?.id === props.id ? choice.open : opensAtFirst();
  };
  const label = () =>
    uiText(props.kind === "thinking" ? "runThinking" : "processNote");
  return (
    <View style={{ borderBottomWidth: 1, borderColor: c().border }}>
      <View
        role="button"
        accessibilityLabel={label()}
        accessibilityState={{ expanded: open() }}
        onPress={() => {
          chosen.set({ id: props.id, open: !open() });
        }}
        style={{
          ...row,
          gap: space[4],
          paddingVertical: space[4],
          paddingHorizontal: space[12],
          cursor: "pointer",
          ...(open() && props.kind === "thinking"
            ? { ...stuck(c().border), backgroundColor: c().canvas }
            : {}),
        }}
      >
        <Icon name={open() ? "down" : "right"} size={icon.sm} tone="faint" />
        <Caption mono text={label()} style={{ color: c().faint }} />
      </View>
      <If when={open()}>
        <View
          style={{
            paddingHorizontal: space[12],
            paddingBottom: space[8],
            // A thought's open title has a line under it: keep the text off it.
            ...(props.kind === "thinking" ? { paddingTop: space[8] } : {}),
          }}
        >
          <If
            when={props.kind === "note"}
            else={
              <Label variant="small" tone="muted" mono>
                {props.text}
              </Label>
            }
          >
            <Markdown
              value={props.text}
              mono
              dense
              heading={{
                variant: "small",
                weight: weight.strong,
                space: 4,
                after: 2,
              }}
              streaming
            />
          </If>
        </View>
      </If>
    </View>
  );
}

/** The most kinds a tally line names before the rest becomes "+N more". */
const tallyKinds = 3;
/** Wide enough for any tally line, so an unseen one lays out at its own width. */
const unboundedWidth = 10000; // design-value: a measuring width, never drawn

export function ProcessTally(props: {
  count: string;
  steps: readonly RunBlock[];
  line: (text: string) => JSX.Element;
  align?: "flex-start" | "flex-end";
}) {
  const tally = () => toolTally(props.steps);
  const text = (kinds: number) =>
    formatProcessTally(
      props.count,
      tally(),
      kinds,
      (kind) => uiText("processToolCount", kind),
      (count) => uiText("processToolMore", { count }),
    );
  const choices = () =>
    Array.from(
      { length: Math.min(tallyKinds, tally().length) },
      (_, index) => index + 1,
    );
  const room = signal(0);
  const widths = signal<Record<number, number>>({});
  const kinds = () =>
    choices()
      .filter((kinds) => (widths()[kinds] ?? Infinity) <= room())
      .at(-1) ?? 0;
  return (
    <View
      style={{ flex: 1, minWidth: 0, alignItems: props.align }}
      onLayout={(event) => room.set(event.bounds.size.width)}
    >
      {props.line(text(kinds()))}
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{
          position: "absolute",
          width: 0,
          height: 0,
          overflow: "hidden",
        }}
      >
        <View style={{ width: unboundedWidth, alignItems: "flex-start" }}>
          <Each of={choices()} key={(kinds) => String(kinds)}>
            {(kinds) => (
              <View
                onLayout={(event) =>
                  widths.update((known) => ({
                    ...known,
                    [kinds()]: event.bounds.size.width,
                  }))
                }
              >
                {props.line(text(kinds()))}
              </View>
            )}
          </Each>
        </View>
      </View>
    </View>
  );
}
