import type {
  BoardTaskView,
  CaptainOperationView,
  InboxResponse,
  InteractionView,
  RoutineSchedule,
  RoutineTrigger,
} from "@eta/client-contracts";
import type { JSX } from "nsh";
import { keymap, reduceMotion, signal, View } from "nsh";
import { inboxApi } from "../../api/domains/inbox";
import { useSubmit } from "../../api/use-submit";
import {
  Button,
  Caption,
  ChromeText,
  colors,
  Field,
  focusRing,
  grow,
  Icon,
  Label,
  row,
  SmoothScroll,
  textFaces,
  textStyle,
} from "../../components";
import { sendShortcut } from "../../components/eta-editor";
import { shownWhile } from "../../components/pending";
import { Spinner } from "../../components/spinner";
import { StatusDot } from "../../components/status-dot";
import { control, icon, opacity, space, weight } from "../../components/tokens";
import { uiText } from "../../i18n";
import { relativeTime, useHost } from "../../services/host";
import {
  useAnswerQuestion,
  useOperationDecision,
} from "../../shared/decision-submits";
import {
  extractProposalFields,
  proposalCreates,
  proposalDisplayTitle,
  proposalKindName,
} from "../../shared/inbox-items";
import {
  formatTriggerConfigSummary,
  scheduleFor,
  scheduleLabel,
  triggerModeLabel,
  triggerTargetLabel,
} from "../routines/schedule";

/** A free answer's field; a proposal card's header and its fields' label column. */
const answerWidth = 400;
const cardHeaderHeight = 32;
const fieldLabelWidth = 72;

/** The widest a question or proposal reads in the Pending page's detail column. */
const pendingDetailWidth = 720;

/** The keyboard hint at the start of the Pending detail column's action bar. */
export function PendingKeyHint(props: { text: string }) {
  return (
    <Label variant="caption" tone="muted" lines={1} style={{ flex: 1 }}>
      {props.text}
    </Label>
  );
}

/** The body insets of a sheet, or of the Pending page's detail column (`wide`). */
export function pendingSheetBody(wide?: boolean) {
  return wide
    ? {
        paddingTop: space[20],
        paddingBottom: space[24],
        paddingHorizontal: space[24],
        gap: space[16],
        maxWidth: pendingDetailWidth,
      }
    : { paddingTop: space[4], paddingHorizontal: space[16], gap: space[12] };
}

/** The action bar under a sheet, or under the Pending page's detail column (`wide`). */
export function pendingSheetBar(wide?: boolean) {
  return {
    ...row,
    height: space[64],
    flexShrink: 0,
    gap: space[8],
    paddingHorizontal: wide ? space[24] : space[16],
    borderTopWidth: 1,
  };
}

/** "Open conversation" under a link's underline, as the Pending detail's meta line has it. */
export function MetaLink(props: { label: string; onPress: () => void }) {
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      activeStyle={{ opacity: opacity.hover }}
      onPress={props.onPress}
      style={{ cursor: "pointer", flexShrink: 0 }}
    >
      <ChromeText>
        <Label
          variant="caption"
          tone="mutedInk"
          style={{
            textDecorationLine: "underline",
            textDecorationThickness: 1,
          }}
        >
          {props.label}
        </Label>
      </ChromeText>
    </View>
  );
}

/** The strip above the transcript naming a question waiting off screen. */
export const pendingStripHeight = 32;

function SheetQuestion(props: {
  item: InteractionView;
  onDone?: () => void;
  onTask?: () => void;
  onConversation?: () => void;
  /** Takes the user to where the question came from; absent when there is no such place. */
  onSource?: () => void;
  sheet?: boolean;
  /** The Pending page's detail column: its insets, who asked in the meta line, Skip in the bar. */
  wide?: boolean;
  /** Number keys pick an option and mod+enter sends, while it is shown. */
  keys?: boolean;
  /** Where it was asked, under the agent's own reason: the Pending page's detail column. */
  source?: JSX.Element;
}) {
  const host = useHost();
  const c = colors();
  const selected = signal<string[]>([]);
  const reply = signal("");
  const sender = useAnswerQuestion();
  /** Which answer is on its way: skipping, or the answer. */
  const busy = sender.busy;
  const conversation = () => host.conversation(props.item.conversationId);
  const taskLabel = () => {
    const taskId = props.item.taskId;
    if (!taskId) return undefined;
    const found =
      host.tasks().find((t) => t.id === taskId) ??
      host
        .list<BoardTaskView>("tasks", "archived")
        .find((t) => t.id === taskId);
    return found ? uiText("task", { number: found.number }) : undefined;
  };
  async function answer(response: InboxResponse) {
    await sender.run(
      { id: props.item.id, response },
      { onSuccess: () => props.onDone?.() },
    );
  }
  function toggle(option: string) {
    selected.update((items) =>
      items.includes(option)
        ? items.filter((item) => item !== option)
        : props.item.multi
          ? [...items, option]
          : [option],
    );
  }
  const canSubmit = () =>
    !busy() && (selected().length > 0 || !!reply().trim());
  if (props.keys) {
    // A number typed into the answer box is text; mod+enter sends from the box too.
    keymap.bind(
      Object.fromEntries(
        props.item.options
          .slice(0, 9)
          .map((option, index) => [String(index + 1), () => toggle(option)]),
      ),
    );
    keymap.bind(
      "mod+enter",
      () => {
        if (canSubmit()) void submit();
      },
      { when: "always" },
    );
  }
  function submit() {
    return answer(
      selected().length
        ? {
            kind: "selection",
            selections: selected(),
            comment: reply().trim() || undefined,
          }
        : { kind: "freeform", text: reply().trim() },
    );
  }
  return (
    <View
      style={{
        ...(props.sheet ? grow : {}),
        borderWidth: props.sheet ? 0 : 1,
        borderColor: c().border,
        backgroundColor: c().canvas,
      }}
    >
      <SmoothScroll style={props.sheet ? grow : undefined} scrollbar={false}>
        <View
          style={
            props.sheet
              ? pendingSheetBody(props.wide)
              : { padding: space[12], gap: space[8] }
          }
        >
          <If when={props.sheet} else={<Caption text={uiText("question")} />}>
            <View style={{ ...row, gap: space[8] }}>
              <Label variant="caption" tone="muted" lines={1}>
                {[
                  props.wide
                    ? (host.agent(props.item.agentId)?.name ?? uiText("agent"))
                    : undefined,
                  taskLabel(),
                  conversation()?.name,
                  relativeTime(props.item.createdAt),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Label>
              <If when={props.wide && props.onConversation}>
                <MetaLink
                  label={uiText("openConversation")}
                  onPress={() => props.onConversation?.()}
                />
              </If>
            </View>
          </If>
          <Label variant={props.wide ? "subtitle" : undefined}>
            {props.item.prompt}
          </Label>
          <If when={props.item.context}>
            {(text) => (
              <Label variant="small" tone="muted">
                {text()}
              </Label>
            )}
          </If>
          {props.source}
          <View
            style={
              props.sheet
                ? { gap: space[8] }
                : { ...row, flexWrap: "wrap", gap: space[4] }
            }
          >
            <Each of={props.item.options}>
              {(option, index) => (
                <Button
                  label={option()}
                  shortcut={
                    props.keys && index() < 9 ? String(index() + 1) : undefined
                  }
                  selected={selected().includes(option())}
                  tone={
                    props.sheet && selected().includes(option())
                      ? "primary"
                      : "plain"
                  }
                  end={
                    props.sheet && selected().includes(option())
                      ? "check"
                      : undefined
                  }
                  size={
                    props.wide
                      ? control.lg
                      : props.sheet
                        ? control.touch
                        : undefined
                  }
                  style={
                    props.sheet
                      ? {
                          width: "100%",
                          justifyContent: "space-between",
                          paddingHorizontal: space[12],
                        }
                      : undefined
                  }
                  onPress={() => toggle(option())}
                />
              )}
            </Each>
          </View>
          <Field
            label={uiText("yourAnswer")}
            value={reply()}
            placeholder={
              props.sheet
                ? uiText("orWriteYourOwnAnswer")
                : uiText("yourAnswerProgress")
            }
            onChange={reply.set}
            style={
              props.sheet
                ? {
                    height: props.wide ? control.lg : control.touch,
                    paddingHorizontal: space[12],
                  }
                : undefined
            }
          />
        </View>
      </SmoothScroll>
      <View
        style={{
          ...row,
          justifyContent: "flex-end",
          gap: space[8],
          ...(props.sheet
            ? pendingSheetBar(props.wide)
            : { padding: space[12] }),
          borderTopWidth: props.sheet ? 1 : 0,
          borderColor: c().border,
        }}
      >
        <If when={props.wide}>
          <PendingKeyHint
            text={uiText("pendingKeysQuestion", { send: sendShortcut })}
          />
        </If>
        <If when={props.sheet && !props.wide}>
          <View style={{ ...row, flex: 1, gap: space[16] }}>
            <If when={props.onTask}>
              <View
                role="button"
                accessibilityLabel={uiText("pendingOpenTask")}
                onPress={() => props.onTask?.()}
                style={{ cursor: "pointer" }}
              >
                <ChromeText>
                  <Label variant="small" tone="muted">
                    {uiText("pendingOpenTask")}
                  </Label>
                </ChromeText>
              </View>
            </If>
            <If when={props.onConversation}>
              <View
                role="button"
                accessibilityLabel={uiText("openConversation")}
                onPress={() => props.onConversation?.()}
                style={{ cursor: "pointer" }}
              >
                <ChromeText>
                  <Label variant="small" tone="muted">
                    {uiText("openConversation")}
                  </Label>
                </ChromeText>
              </View>
            </If>
            <If when={props.onSource}>
              <View
                role="button"
                accessibilityLabel={uiText("jumpToSource")}
                onPress={() => props.onSource?.()}
                style={{ cursor: "pointer" }}
              >
                <ChromeText>
                  <Label variant="small" tone="muted">
                    {uiText("jumpToSource")}
                  </Label>
                </ChromeText>
              </View>
            </If>
          </View>
        </If>
        <If when={!props.sheet || props.wide}>
          <Button
            label={uiText("skip")}
            size={props.wide ? control.lg : undefined}
            disabled={busy() === "answer"}
            busy={busy() === "skip"}
            onPress={() => void answer({ kind: "none" })}
          />
        </If>
        <Button
          label={props.sheet ? uiText("sendAnswer") : uiText("answer")}
          tone="primary"
          size={
            props.wide ? control.lg : props.sheet ? control.touch : undefined
          }
          shortcut={props.keys ? sendShortcut : undefined}
          labelWeight={props.sheet ? weight.strong : undefined}
          style={props.sheet ? { paddingHorizontal: space[16] } : undefined}
          disabled={
            busy() === "skip" || (!selected().length && !reply().trim())
          }
          busy={busy() === "answer"}
          onPress={() => void submit()}
        />
      </View>
    </View>
  );
}

function SheetProposal(props: {
  operation: CaptainOperationView;
  sheet?: boolean;
  onConversation?: () => void;
  /** The Pending page's detail column: its insets, the link in the meta line. */
  wide?: boolean;
  /** mod+enter approves, while it is shown. */
  keys?: boolean;
  onDone?: () => void;
}) {
  const host = useHost();
  const c = colors();
  const decision = useOperationDecision();
  /** The decision on its way. */
  const working = decision.busy;
  const op = () => props.operation;
  const pending = () => op().requiresApproval && op().status === "pending";
  const title = () => proposalDisplayTitle(op());
  const conversation = () =>
    host.conversation(op().payload.originConversationId as string | undefined);
  async function decide(choice: "approve" | "reject") {
    await decision.run(
      { operationId: op().id, decision: choice },
      { onSuccess: () => props.onDone?.() },
    );
  }
  if (props.keys)
    keymap.bind("mod+enter", () => {
      if (pending()) void decide("approve");
    });
  return (
    <View style={grow}>
      <SmoothScroll style={grow} scrollbar={false}>
        <View style={pendingSheetBody(props.wide)}>
          <View style={{ gap: space[4] }}>
            <View style={{ ...row, gap: space[8] }}>
              <Caption
                text={[
                  proposalKindName(op().kind),
                  conversation()?.name,
                  relativeTime(op().createdAt),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              />
              <If when={props.wide && props.onConversation}>
                <MetaLink
                  label={uiText("openConversation")}
                  onPress={() => props.onConversation?.()}
                />
              </If>
            </View>
            <Label variant="subtitle">{title()}</Label>
          </View>
          <Each of={proposalFields(op(), host).filter(([, value]) => value)}>
            {(field) => (
              <View style={{ gap: space[4] }}>
                <Caption text={uiText(field()[0])} />
                <Label variant="small" style={{ minWidth: 0 }}>
                  {field()[1]}
                </Label>
              </View>
            )}
          </Each>
          <If
            when={pending()}
            else={
              <Label
                variant="small"
                tone={op().status === "failed" ? "red" : "muted"}
              >
                {op().status === "failed"
                  ? op().error?.trim() || uiText("proposalFailed")
                  : uiText(proposalStatusBadge(op())[0])}
              </Label>
            }
          >
            <If when={!props.wide && props.onConversation}>
              <View
                role="button"
                accessibilityLabel={uiText("openConversation")}
                onPress={() => props.onConversation?.()}
                style={{ cursor: "pointer" }}
              >
                <ChromeText>
                  <Label variant="small" tone="muted">
                    {uiText("proposalSeeConversation")}
                  </Label>
                </ChromeText>
              </View>
            </If>
          </If>
        </View>
      </SmoothScroll>
      <If when={pending()}>
        <View
          style={{ ...pendingSheetBar(props.wide), borderColor: c().border }}
        >
          <If when={props.wide}>
            <PendingKeyHint
              text={uiText("pendingKeysProposal", { send: sendShortcut })}
            />
          </If>
          <Button
            label={uiText("reject")}
            size={props.wide ? control.lg : control.touch}
            style={{ paddingHorizontal: space[16] }}
            disabled={working() === "approve"}
            busy={working() === "reject"}
            onPress={() => void decide("reject")}
          />
          <If when={!props.wide}>
            <View style={{ flex: 1 }} />
          </If>
          <Button
            label={uiText(
              proposalCreates(op().kind) ? "proposalCreate" : "approve",
            )}
            tone="primary"
            size={props.wide ? control.lg : control.touch}
            shortcut={props.keys ? sendShortcut : undefined}
            labelWeight={weight.strong}
            style={{ paddingHorizontal: space[20] }}
            disabled={working() === "reject"}
            busy={working() === "approve"}
            onPress={() => void decide("approve")}
          />
        </View>
      </If>
    </View>
  );
}

function proposalStatusBadge(
  op: Pick<CaptainOperationView, "status" | "kind">,
): [Parameters<typeof uiText>[0], "ink" | "green" | "muted" | "red"] {
  switch (op.status) {
    case "pending":
      return ["proposalAwaiting", "ink"];
    case "applied":
      return [
        proposalCreates(op.kind) ? "proposalCreated" : "proposalApproved",
        "green",
      ];
    case "rejected":
      return ["proposalRejected", "muted"];
    case "failed":
      return ["proposalFailed", "red"];
    case "expired":
      return ["proposalExpired", "muted"];
    default:
      return ["proposalApproved", "muted"];
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asRoutineSchedule(value: unknown): RoutineSchedule | null {
  if (!isPlainRecord(value) || typeof value.kind !== "string") return null;
  switch (value.kind) {
    case "daily":
      return typeof value.time === "string"
        ? { kind: "daily", time: value.time }
        : null;
    case "weekly":
      return typeof value.time === "string" && Array.isArray(value.days)
        ? {
            kind: "weekly",
            time: value.time,
            days: value.days.filter(
              (day): day is number => typeof day === "number",
            ),
          }
        : null;
    case "hourly":
      return typeof value.every === "number"
        ? ({
            kind: "hourly",
            every: value.every,
          } as RoutineSchedule)
        : null;
    case "cron":
      return typeof value.cron === "string"
        ? { kind: "cron", cron: value.cron }
        : null;
    default:
      return null;
  }
}

function asRoutineTrigger(value: unknown): RoutineTrigger | null {
  if (!isPlainRecord(value)) return null;
  if (
    typeof value.provider !== "string" ||
    typeof value.source !== "string" ||
    typeof value.trigger !== "string"
  ) {
    return null;
  }
  return {
    provider: value.provider,
    source: value.source,
    trigger: value.trigger,
    accountId: typeof value.accountId === "string" ? value.accountId : null,
    config: isPlainRecord(value.config) ? value.config : undefined,
    mode: value.mode === "webhook" || value.mode === "poll" ? value.mode : null,
    pollingIntervalMinutes:
      typeof value.pollingIntervalMinutes === "number"
        ? value.pollingIntervalMinutes
        : null,
  };
}

function formatProposalTrigger(trigger: RoutineTrigger): string {
  const parts = [triggerTargetLabel(trigger)];
  const mode = triggerModeLabel(trigger.mode, trigger.pollingIntervalMinutes);
  if (mode) parts.push(mode);
  if (trigger.accountId) parts.push(trigger.accountId);
  const configSummary = formatTriggerConfigSummary(trigger.config);
  if (configSummary) parts.push(configSummary);
  return parts.join(" · ");
}

/** What a proposal of each kind will make, as label and value pairs. */
function proposalFields(
  op: CaptainOperationView,
  host: ReturnType<typeof useHost>,
): [Parameters<typeof uiText>[0], string][] {
  const payload = op.payload;
  const text = (key: string) =>
    typeof payload[key] === "string" ? (payload[key] as string) : "";
  const names = (ids: unknown) =>
    Array.isArray(ids)
      ? ids
          .map((id) => host.agent(String(id))?.name)
          .filter(Boolean)
          .join(", ")
      : "";
  switch (op.kind) {
    case "create_group":
      return [
        ["proposalDirectory", text("path") || text("projectName")],
        ["proposalMembers", names(payload.memberIds)],
        ["proposalSteward", names([payload.stewardId])],
      ];
    case "create_agent":
      return [
        ["proposalPurpose", text("purpose")],
        ...(typeof payload.runtime === "string" &&
        payload.runtime !== "" &&
        payload.runtime !== "eta"
          ? []
          : ([["proposalPersona", text("persona")]] satisfies [
              Parameters<typeof uiText>[0],
              string,
            ][])),
        ["proposalModel", text("model")],
        ...(text("thinkingLevel")
          ? ([["proposalThinkingLevel", text("thinkingLevel")]] satisfies [
              Parameters<typeof uiText>[0],
              string,
            ][])
          : []),
        ["proposalRuntime", text("runtime")],
      ];
    case "create_routine": {
      const schedule = asRoutineSchedule(payload.schedule);
      const trigger = asRoutineTrigger(payload.trigger);
      const timezone = text("timezone");
      const scheduleValue = schedule
        ? timezone
          ? scheduleFor(schedule, timezone)
          : scheduleLabel(schedule)
        : "";
      const triggerValue = trigger ? formatProposalTrigger(trigger) : "";
      const whenText =
        text("scheduleText") ||
        [scheduleValue, triggerValue].filter(Boolean).join(" + ");
      return [
        ["proposalWhen", whenText],
        ["proposalSchedule", scheduleValue],
        ["proposalTrigger", triggerValue],
        ["proposalTimezone", timezone],
        ["proposalBrief", text("brief")],
      ];
    }
    default:
      return extractProposalFields(op, (id) => host.agent(id)?.name).flatMap(
        (row) => (row.key ? [[row.key, row.value]] : []),
      );
  }
}

/** A question an agent asked: a card in the transcript, a sheet on a phone. */
export function Question(props: {
  item: InteractionView;
  onDone?: () => void;
  onTask?: () => void;
  onConversation?: () => void;
  onSource?: () => void;
  sheet?: boolean;
  wide?: boolean;
  keys?: boolean;
  source?: JSX.Element;
}) {
  return (
    <If when={props.sheet} else={<QuestionCard item={props.item} />}>
      <SheetQuestion {...props} />
    </If>
  );
}

function Choice(props: {
  label: string;
  selected?: boolean;
  quiet?: boolean;
  disabled?: boolean;
  busy?: boolean;
  onPress: () => void;
}) {
  const c = colors();
  const waiting = shownWhile(() => !!props.busy);
  const tone = () =>
    props.selected ? "buttonInk" : props.quiet ? "muted" : "ink";
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={{
        selected: props.selected,
        disabled: props.disabled ?? false,
        busy: props.busy ?? false,
      }}
      activeStyle={
        props.disabled || props.busy ? undefined : { opacity: opacity.hover }
      }
      onPress={() => {
        if (!props.disabled && !props.busy) props.onPress();
      }}
      hoverStyle={
        props.selected ? undefined : { backgroundColor: c().selected }
      }
      focusVisibleStyle={focusRing(c())}
      style={{
        ...row,
        justifyContent: "center",
        minHeight: control.md,
        maxWidth: "100%",
        minWidth: 0,
        paddingVertical: space[4],
        paddingHorizontal: space[12],
        borderWidth: 1,
        borderColor: props.selected
          ? c().button
          : props.quiet
            ? c().border
            : c().strong,
        backgroundColor: props.selected ? c().button : "transparent",
        opacity: props.disabled ? opacity.disabled : 1,
        cursor: props.disabled ? "default" : "pointer",
      }}
    >
      <ChromeText>
        <Label
          tracking="caps"
          variant="caption"
          tone={tone()}
          style={{
            textTransform: "uppercase",
            opacity: waiting() ? 0 : 1,
            flexShrink: 1,
            minWidth: 0,
          }}
        >
          {props.label}
        </Label>
        <If when={waiting()}>
          <View
            style={{
              position: "absolute",
              top: 0,
              bottom: 0,
              left: 0,
              right: 0,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Spinner size={icon.sm} tone={tone()} />
          </View>
        </If>
      </ChromeText>
    </View>
  );
}

/** The question a jump went to, its card lit up for a moment. */
const flashing = signal<{ id: string; fading: boolean }>({
  id: "",
  fading: false,
});
let flashTimer: ReturnType<typeof setTimeout> | undefined;
let flashFadeTimer: ReturnType<typeof setTimeout> | undefined;

/** Lights up the card of question `id` for a moment, after a jump to it. */
export function flashQuestion(id: string) {
  clearTimeout(flashTimer);
  clearTimeout(flashFadeTimer);
  flashing.set({ id, fading: false });
  flashTimer = setTimeout(() => {
    flashing.set({ id, fading: true });
    flashFadeTimer = setTimeout(
      () => flashing.set({ id: "", fading: false }),
      reduceMotion() ? 0 : 900,
    );
  }, 1200);
}

function QuestionCard(props: { item: InteractionView }) {
  const host = useHost();
  const c = colors();
  const type = textFaces();
  const selected = signal<string[]>([]);
  const reply = signal("");
  // Each choice spins on its own: a single choice answers at once, the rest go by Send.
  const sender = useSubmit(inboxApi.mutations.answer, {
    errorPolicy: "banner",
    key: ({ response }) => {
      if (response.kind === "none") return "none";
      if (response.kind === "selection" && !props.item.multi)
        return `opt:${response.selections[0]}`;
      return "send";
    },
  });
  const busy = () => sender.pending();
  const freeform = () => !props.item.options.length;
  const name = () => host.agent(props.item.agentId)?.name ?? uiText("agent");
  async function answer(response: InboxResponse) {
    await sender.run({ id: props.item.id, response });
  }
  function choose(option: string) {
    // One choice answers at once; several are sent together.
    if (!props.item.multi) {
      void answer({ kind: "selection", selections: [option] });
      return;
    }
    selected.update((items) =>
      items.includes(option)
        ? items.filter((item) => item !== option)
        : [...items, option],
    );
  }
  return (
    <View
      testID={`question-${props.item.id}`}
      style={{
        borderWidth: 1,
        borderColor: c().strong,
        // A jump from the strip above the transcript lights the card up for a moment.
        backgroundColor:
          flashing().id === props.item.id && !flashing().fading
            ? c().warningFill
            : c().canvas,
        transitionProperty: "backgroundColor",
        transitionDuration:
          flashing().id === props.item.id &&
          flashing().fading &&
          !reduceMotion()
            ? 900
            : 0,
        transitionTimingFunction: "ease-out",
      }}
    >
      <View
        style={{
          ...row,
          gap: space[8],
          paddingVertical: space[4],
          paddingHorizontal: space[12],
          backgroundColor: c().overlay,
          borderBottomWidth: 1,
          borderColor: c().border,
        }}
      >
        <Label
          tracking="caps"
          variant="caption"
          tone="warning"
          style={{ textTransform: "uppercase" }}
        >
          {uiText("confirmationRequestCaption")}
        </Label>
        <Label
          tracking="caps"
          variant="caption"
          lines={1}
          style={{ textTransform: "uppercase" }}
        >
          {name()}
        </Label>
      </View>
      <Label
        style={{ paddingVertical: space[8], paddingHorizontal: space[12] }}
      >
        {props.item.prompt}
      </Label>
      <If when={props.item.context}>
        {(text) => (
          <Label
            variant="small"
            tone="muted"
            style={{ paddingHorizontal: space[12], paddingBottom: space[8] }}
          >
            {text()}
          </Label>
        )}
      </If>
      <View
        style={{
          ...row,
          flexWrap: "wrap",
          gap: space[4],
          paddingHorizontal: space[12],
          paddingBottom: space[12],
        }}
      >
        <If when={freeform()}>
          <Field
            label={uiText("yourAnswer")}
            value={reply()}
            onChange={reply.set}
            onSubmit={() => {
              if (reply().trim())
                void answer({ kind: "freeform", text: reply().trim() });
            }}
            style={{
              width: answerWidth,
              maxWidth: "100%",
              height: control.md,
              ...textStyle(type("small")),
            }}
          />
        </If>
        <Each of={props.item.options}>
          {(option) => (
            <Choice
              label={option()}
              selected={selected().includes(option())}
              disabled={busy() && !sender.pending(`opt:${option()}`)}
              busy={sender.pending(`opt:${option()}`)}
              onPress={() => choose(option())}
            />
          )}
        </Each>
        <If when={props.item.multi || freeform()}>
          <Choice
            label={uiText("send")}
            disabled={
              (busy() && !sender.pending("send")) ||
              (freeform() ? !reply().trim() : !selected().length)
            }
            busy={sender.pending("send")}
            onPress={() =>
              void answer(
                freeform()
                  ? { kind: "freeform", text: reply().trim() }
                  : { kind: "selection", selections: selected() },
              )
            }
          />
        </If>
        <Choice
          label={uiText("giveUp")}
          quiet
          disabled={busy() && !sender.pending("none")}
          busy={sender.pending("none")}
          onPress={() => void answer({ kind: "none" })}
        />
      </View>
    </View>
  );
}

/** A question waiting off screen, above the transcript: pressing it goes to the question. */
export function PendingStrip(props: {
  item: InteractionView;
  /** How many other questions wait in the conversation. */
  more: number;
  onJump: (item: InteractionView) => void;
}) {
  const host = useHost();
  const c = colors();
  const text = () =>
    uiText("waitingForYourAnswer", {
      name: host.agent(props.item.agentId)?.name ?? uiText("agent"),
      prompt: props.item.prompt,
    });
  return (
    <View
      role="button"
      accessibilityLabel={uiText("jumpToQuestion")}
      accessibilityHint={text()}
      onPress={() => props.onJump(props.item)}
      hoverStyle={{ backgroundColor: c().selected }}
      focusVisibleStyle={focusRing(c())}
      style={{
        ...row,
        height: pendingStripHeight,
        gap: space[8],
        paddingHorizontal: space[12],
        borderWidth: 1,
        borderColor: c().strong,
        backgroundColor: c().canvas,
        cursor: "pointer",
      }}
    >
      <ChromeText>
        <StatusDot color={c().warning} />
        <Label variant="small" lines={1} style={{ flex: 1 }}>
          {text()}
        </Label>
        <If when={props.more > 0}>
          <Label variant="caption" tone="muted" style={{ flexShrink: 0 }}>
            {uiText("moreQuestions", { count: props.more })}
          </Label>
        </If>
        <Label variant="caption" tone="muted" style={{ flexShrink: 0 }}>
          {uiText("jumpToQuestion")}
        </Label>
      </ChromeText>
    </View>
  );
}

/** A change Captain proposed: a card in the transcript, a sheet on a phone. */
export function Proposal(props: {
  operation: CaptainOperationView;
  sheet?: boolean;
  onConversation?: () => void;
  wide?: boolean;
  keys?: boolean;
  onDone?: () => void;
}) {
  return (
    <If when={props.sheet} else={<ProposalCard operation={props.operation} />}>
      <SheetProposal {...props} />
    </If>
  );
}

function ProposalCard(props: { operation: CaptainOperationView }) {
  const host = useHost();
  const c = colors();
  const decision = useOperationDecision();
  const working = decision.busy;
  const op = () => props.operation;
  const pending = () => op().requiresApproval && op().status === "pending";
  const failed = () => op().status === "failed";
  const open = signal<boolean | undefined>(undefined);
  const expanded = () => open() ?? (pending() || failed());
  const title = () => proposalDisplayTitle(op());
  const fields = () => proposalFields(op(), host);
  const shownFields = () => fields().filter(([, value]) => value);
  const badge = () => proposalStatusBadge(op());
  const result = () =>
    failed()
      ? (op().error?.trim() ?? "")
      : op().status === "applied" && op().kind === "create_agent"
        ? uiText("proposalAgentReady", { name: title() })
        : "";
  const hasBody = () =>
    shownFields().length > 0 || pending() || Boolean(result());
  async function decide(choice: "approve" | "reject") {
    await decision.run({ operationId: op().id, decision: choice });
  }
  return (
    <View style={{ borderWidth: 1, borderColor: c().border }}>
      <View
        role="button"
        accessibilityLabel={title()}
        accessibilityState={{ expanded: expanded() }}
        onPress={() => open.set(!expanded())}
        style={{
          ...row,
          height: cardHeaderHeight,
          gap: space[4],
          paddingHorizontal: space[8],
          cursor: "pointer",
        }}
      >
        <ChromeText>
          <Icon
            name={expanded() ? "down" : "right"}
            size={icon.sm}
            tone="muted"
          />
          <Label
            tracking="caps"
            variant="caption"
            tone="muted"
            style={{ textTransform: "uppercase" }}
          >
            {proposalKindName(op().kind)}
          </Label>
          <Label
            variant="small"
            weight={weight.strong}
            lines={1}
            style={{ flex: 1, minWidth: 0 }}
          >
            {title()}
          </Label>
          <View
            style={{
              paddingHorizontal: space[4],
              borderWidth: 1,
              borderColor: pending() ? c().strong : "transparent",
              flexShrink: 0,
            }}
          >
            <Label variant="caption" tone={badge()[1]}>
              {`■ ${uiText(badge()[0])}`}
            </Label>
          </View>
        </ChromeText>
      </View>
      <If when={expanded() && hasBody()}>
        <View
          style={{
            padding: space[12],
            gap: space[4],
            borderTopWidth: 1,
            borderColor: c().border,
          }}
        >
          <Each of={shownFields()}>
            {(field) => (
              <View style={{ ...row, alignItems: "flex-start", gap: space[8] }}>
                <Label
                  tracking="caps"
                  variant="caption"
                  tone="muted"
                  style={{
                    width: fieldLabelWidth,
                    flexShrink: 0,
                    textTransform: "uppercase",
                  }}
                >
                  {uiText(field()[0])}
                </Label>
                <Label variant="small" style={{ flex: 1, minWidth: 0 }}>
                  {field()[1]}
                </Label>
              </View>
            )}
          </Each>
          <If when={pending()}>
            <View style={{ ...row, gap: space[8], paddingTop: space[4] }}>
              <Button
                label={uiText(
                  proposalCreates(op().kind) ? "proposalCreate" : "approve",
                )}
                tone="primary"
                size={control.sm}
                labelVariant="caption"
                style={{ paddingHorizontal: space[12] }}
                disabled={working() === "reject"}
                busy={working() === "approve"}
                onPress={() => void decide("approve")}
              />
              <View
                role="button"
                accessibilityLabel={uiText("reject")}
                onPress={() => {
                  if (!working()) void decide("reject");
                }}
                hoverStyle={{ backgroundColor: c().selected }}
                style={{
                  ...row,
                  height: control.sm,
                  paddingHorizontal: space[12],
                  cursor: "pointer",
                }}
              >
                <ChromeText>
                  <Label variant="caption" tone="muted">
                    {uiText("reject")}
                  </Label>
                </ChromeText>
              </View>
            </View>
          </If>
          <If when={!pending() && result()}>
            <View
              role={failed() ? "alert" : undefined}
              style={
                shownFields().length
                  ? {
                      paddingTop: space[8],
                      borderTopWidth: 1,
                      borderColor: c().border,
                    }
                  : undefined
              }
            >
              <Label variant="small" tone={failed() ? "red" : "ink"}>
                {result()}
              </Label>
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}
