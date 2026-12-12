import type {
  BoardTaskView,
  ContextReading,
  GenerationRate,
  MachineView,
  MemberSpend,
  MemberView,
  SessionCompaction,
  StoredTask,
  TranscriptSection,
} from "@eta/client-contracts";
import { displaySpend, logBlocks } from "@eta/client-contracts";
import { Canvas, signal, View } from "nsh";
import { formatLocale, uiText, useText } from "../../../i18n";
import { onlyOnMachineNote } from "../../../services/agent-machine";
import { clock, followSession, useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import {
  contextUsagePercent,
  formatElapsed,
  isActiveRun,
  taskExecutorId,
  taskStatusLabel,
} from "../../../shared/chat-helpers";
import {
  activeReply,
  filterRegularMembers,
  memberStatus,
} from "../../../shared/member-status";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import {
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  CaptainBloomAvatar,
  KubaiIcon,
  Modal,
  NextEmptyState,
  NextListSkeleton,
  NextMarkdown,
  NextPopover,
  NextText,
  TonalCard,
  WinkfoldAvatar,
} from "../../ui";
import { processModalHeight, processModalWidth } from "./process-modal";

// design-value: concept v73 .face-ring is 28×28 SVG ring wrapping 20px avatar, 6px status dot
const faceRingSize = 28;
const cardAvatarSize = 20;
const inspectAvatarSize = 32;
const dotSize = 6;
// design-value: concept v73 .step-track height is 3px
const stepTrackHeight = 3;
// design-value: member action menu width
const menuWidth = 176;
const modalMaxListHeight = 280;

/**
 * Stable avatar wrapper: both `<Canvas>` and `<WinkfoldAvatar>` stay mounted at all
 * times so async `context` ring updates never unmount or blank out the avatar on macOS/Web.
 */
function ContextRingAvatar(props: {
  seed: string;
  pct: number | null;
  working: boolean;
}) {
  const c = colors();

  return (
    <View
      style={{
        width: faceRingSize,
        height: faceRingSize,
        alignItems: "center",
        justifyContent: "center",
        position: "relative",
        flexShrink: 0,
      }}
    >
      <Canvas
        accessibilityElementsHidden
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width: faceRingSize,
          height: faceRingSize,
          pointerEvents: "none",
        }}
        draw={(cx) => {
          const pct = props.pct;
          if (pct === null) return;
          const pal = c();
          const centre = faceRingSize / 2;
          const ringRadius = 12.5;
          const top = -Math.PI / 2;
          const turn = 2 * Math.PI;
          cx.lineWidth = 2;
          cx.lineCap = "round";
          cx.strokeStyle = pal.selected;
          cx.beginPath();
          cx.arc(centre, centre, ringRadius, 0, turn);
          cx.stroke();
          if (pct > 0) {
            cx.strokeStyle = props.working ? pal.blue : pal.muted;
            cx.beginPath();
            cx.arc(
              centre,
              centre,
              ringRadius,
              top,
              top + (Math.min(100, Math.max(0, pct)) / 100) * turn,
            );
            cx.stroke();
          }
        }}
      />
      <WinkfoldAvatar seed={props.seed} size={cardAvatarSize} />
    </View>
  );
}

function MenuActionRow(props: {
  testID?: string;
  label: string;
  tone?: "ink" | "red" | "muted";
  disabled?: boolean;
  onPress: () => void;
}) {
  const c = colors();
  return (
    <View
      testID={props.testID}
      role="menuitem"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled }}
      onPress={props.disabled ? undefined : props.onPress}
      hoverStyle={
        props.disabled ? undefined : { backgroundColor: c().selected }
      }
      focusVisibleStyle={props.disabled ? undefined : focusRing(c(), "inset")}
      style={{
        ...row,
        height: control.md,
        paddingHorizontal: space[12],
        borderRadius: radius.sm,
        opacity: props.disabled ? opacity.disabled : 1,
        cursor: props.disabled ? "default" : "pointer",
      }}
    >
      <NextText
        variant="small"
        tone={props.tone ?? "ink"}
        weight={weight.medium}
        lines={1}
      >
        {props.label}
      </NextText>
    </View>
  );
}

function MemberInspectModal(props: {
  member: MemberView;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();

  const sessionTarget = () =>
    props.member.sessionId ? `sessions.${props.member.sessionId}` : undefined;
  followSession(() => props.member.sessionId ?? undefined);

  const agent = () => host.agent(props.member.agentId);
  const name = () => agent()?.name ?? props.member.agentId;
  const working = () => activeReply(props.member.status);
  const statusLabel = () => memberStatus(props.member.status);

  const ctxReading = () => {
    const t = sessionTarget();
    return t ? host.section<ContextReading>(t, "context") : undefined;
  };
  const ctxPct = () =>
    contextUsagePercent(ctxReading(), props.member.sessionId);

  const spend = () => {
    const t = sessionTarget();
    return t ? host.section<MemberSpend>(t, "spend") : undefined;
  };
  const model = () => {
    const t = sessionTarget();
    return (
      (t ? host.section<{ id: string }>(t, "model")?.id : undefined) ??
      agent()?.model ??
      uiText("defaultModel")
    );
  };
  const steps = () => {
    const t = sessionTarget();
    return t ? host.list<StoredTask>(t, "tasks") : [];
  };
  const blocks = () => {
    const t = sessionTarget();
    const transcript = t
      ? host.section<TranscriptSection>(t, "transcript")
      : undefined;
    return transcript ? logBlocks(transcript.messages, undefined) : [];
  };

  return (
    <Modal
      testID="next-member-inspect-modal"
      title={name()}
      subtitle={`${statusLabel()} · ${model()}`}
      width={processModalWidth()}
      panelStyle={{
        height: processModalHeight(),
        maxHeight: "100%",
      }}
      headerLeading={
        <WinkfoldAvatar seed={props.member.agentId} size={inspectAvatarSize} />
      }
      onClose={props.onClose}
    >
      <View style={{ gap: space[16] }}>
        <If
          when={props.member.sessionId}
          else={
            <View
              style={{
                padding: space[16],
                borderRadius: radius.md,
                ...nextElevation(c()).surfaceStyle,
                alignItems: "center",
              }}
            >
              <NextText variant="small" tone="muted">
                {uiText("memberNoConversation")}
              </NextText>
            </View>
          }
        >
          <View
            style={{
              ...row,
              flexWrap: "wrap",
              gap: space[12],
              padding: space[12],
              borderRadius: radius.md,
              ...nextElevation(c()).surfaceStyle,
            }}
          >
            <View style={{ gap: space[2], minWidth: 0 }}>
              <NextText variant="caption" tone="muted">
                Context
              </NextText>
              <NextText variant="small" weight={weight.strong} mono tabular>
                {ctxPct() !== null ? `${ctxPct()}%` : "—"}
              </NextText>
            </View>
            <View style={{ gap: space[2], minWidth: 0 }}>
              <NextText variant="caption" tone="muted">
                Input / Output
              </NextText>
              <NextText variant="small" weight={weight.strong} mono tabular>
                {`${displaySpend(spend()?.input, formatLocale())} / ${displaySpend(spend()?.output, formatLocale())}`}
              </NextText>
            </View>
            <View style={{ gap: space[2], minWidth: 0 }}>
              <NextText variant="caption" tone="muted">
                Cache
              </NextText>
              <NextText variant="small" weight={weight.strong} mono tabular>
                {displaySpend(spend()?.cache, formatLocale())}
              </NextText>
            </View>
          </View>

          <If when={steps().length > 0}>
            <View style={{ gap: space[8] }}>
              <NextText variant="caption" tone="muted" weight={weight.strong}>
                {`${text("nextSteps")} (${steps().filter((s) => s.status === "completed").length}/${steps().length})`}
              </NextText>
              <View style={{ gap: space[4] }}>
                <Each of={steps()} key={(s) => s.id}>
                  {(st) => (
                    <View
                      style={{
                        ...row,
                        gap: space[8],
                        paddingVertical: space[4],
                        paddingHorizontal: space[8],
                        borderRadius: radius.sm,
                        ...nextElevation(c()).surfaceStyle,
                      }}
                    >
                      <View
                        style={{
                          width: dotSize,
                          height: dotSize,
                          borderRadius: radius.pill,
                          backgroundColor:
                            st().status === "completed"
                              ? c().green
                              : st().status === "in_progress"
                                ? c().blue
                                : c().faint,
                        }}
                      />
                      <NextText
                        variant="caption"
                        tone="mutedInk"
                        style={{ flex: 1 }}
                      >
                        {st().content}
                      </NextText>
                    </View>
                  )}
                </Each>
              </View>
            </View>
          </If>

          <If when={blocks().length > 0}>
            <View style={{ gap: space[8] }}>
              <NextText variant="caption" tone="muted" weight={weight.strong}>
                {working() ? text("nextProcess") : text("nextLastReply")}
              </NextText>
              <View style={{ gap: space[8] }}>
                <Each of={blocks().slice(-12)} key={(b) => b.id}>
                  {(block) => {
                    const b = block();
                    if (b.type === "text") {
                      return (
                        <View
                          style={{
                            padding: space[12],
                            borderRadius: radius.md,
                            ...nextElevation(c()).surfaceStyle,
                          }}
                        >
                          <NextMarkdown
                            text={{ text: b.text }}
                            variant="small"
                          />
                        </View>
                      );
                    }
                    if (b.type === "tool") {
                      return (
                        <View
                          style={{
                            ...row,
                            justifyContent: "space-between",
                            gap: space[8],
                            paddingVertical: space[4],
                            paddingHorizontal: space[8],
                            borderRadius: radius.sm,
                            ...nextElevation(c()).surfaceStyle,
                          }}
                        >
                          <NextText
                            variant="caption"
                            tone="mutedInk"
                            mono
                            lines={1}
                          >
                            {b.name}
                          </NextText>
                          <NextText
                            variant="caption"
                            tone={b.status === "failed" ? "red" : "green"}
                            mono
                          >
                            {b.status}
                          </NextText>
                        </View>
                      );
                    }
                    return (
                      <NextText variant="caption" tone="muted" mono>
                        {b.type}
                      </NextText>
                    );
                  }}
                </Each>
              </View>
            </View>
          </If>
        </If>
      </View>
    </Modal>
  );
}

export function InviteAgentsModal(props: {
  conversationId: string;
  members: MemberView[];
  projectMachineId?: string;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const selected = signal<string[]>([]);
  const saving = signal(false);

  const machines = () => host.list<MachineView>("machines");
  const candidates = () =>
    host
      .people()
      .filter(
        (agent) => !props.members.some((member) => member.agentId === agent.id),
      );

  const inviteIds = () =>
    selected().filter((id) => {
      const found = candidates().find((agent) => agent.id === id);
      return (
        found !== undefined &&
        onlyOnMachineNote(found, props.projectMachineId, machines()) ===
          undefined
      );
    });

  async function submit() {
    const agentIds = inviteIds();
    if (saving() || agentIds.length === 0) return;
    saving.set(true);
    const result = await host.action(() =>
      host.call("conversations", "invite", {
        conversationId: props.conversationId,
        agentIds,
      }),
    );
    saving.set(false);
    if (result) props.onClose();
  }

  return (
    <Modal
      testID="next-invite-agents-modal"
      title={uiText("inviteAgents")}
      subtitle={uiText("membersCanReadTheGroupChat")}
      onClose={props.onClose}
      footer={
        <>
          <View />
          <View style={{ ...row, gap: space[8] }}>
            <View
              role="button"
              accessibilityLabel={text("nextCancel")}
              onPress={props.onClose}
              hoverStyle={{ backgroundColor: c().selected }}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                height: control.md,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                cursor: "pointer",
              }}
            >
              <NextText variant="small" tone="mutedInk">
                {text("nextCancel")}
              </NextText>
            </View>
            <View
              testID="next-invite-confirm-btn"
              role="button"
              accessibilityLabel={uiText("invite2")}
              accessibilityState={{
                disabled: saving() || inviteIds().length === 0,
              }}
              onPress={() => void submit()}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                height: control.md,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                backgroundColor: c().button,
                opacity:
                  saving() || inviteIds().length === 0 ? opacity.disabled : 1,
                cursor:
                  saving() || inviteIds().length === 0 ? "default" : "pointer",
              }}
            >
              <NextText variant="small" tone="buttonInk" weight={weight.strong}>
                {uiText("invite2")}
              </NextText>
            </View>
          </View>
        </>
      }
    >
      <If
        when={candidates().length > 0}
        else={
          <View style={{ paddingVertical: space[24], alignItems: "center" }}>
            <NextText variant="small" tone="muted">
              {uiText("noMembersYet")}
            </NextText>
          </View>
        }
      >
        <View style={{ gap: space[4], maxHeight: modalMaxListHeight }}>
          <Each of={candidates()} key={(agent) => agent.id}>
            {(agent) => {
              const note = () =>
                onlyOnMachineNote(agent(), props.projectMachineId, machines());
              const disabled = () => note() !== undefined;
              const checked = () =>
                !disabled() && selected().includes(agent().id);
              const toggle = () => {
                if (disabled()) return;
                selected.update((ids) =>
                  ids.includes(agent().id)
                    ? ids.filter((id) => id !== agent().id)
                    : [...ids, agent().id],
                );
              };
              return (
                <View
                  testID={`next-invite-candidate-${agent().id}`}
                  role="checkbox"
                  accessibilityLabel={agent().name}
                  accessibilityState={{
                    checked: checked(),
                    disabled: disabled(),
                  }}
                  onPress={toggle}
                  hoverStyle={
                    disabled() ? undefined : { backgroundColor: c().selected }
                  }
                  focusVisibleStyle={disabled() ? undefined : focusRing(c())}
                  style={{
                    ...row,
                    justifyContent: "space-between",
                    gap: space[8],
                    paddingVertical: space[8],
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    backgroundColor: checked()
                      ? nextElevation(c()).cardActive
                      : nextElevation(c()).recessed,
                    opacity: disabled() ? opacity.disabled : 1,
                    cursor: disabled() ? "default" : "pointer",
                  }}
                >
                  <View style={{ ...row, gap: space[8], flex: 1, minWidth: 0 }}>
                    <WinkfoldAvatar seed={agent().id} size={cardAvatarSize} />
                    <NextText
                      variant="small"
                      weight={checked() ? weight.strong : weight.medium}
                      lines={1}
                    >
                      {agent().name}
                    </NextText>
                    <NextText variant="caption" tone="muted" lines={1}>
                      {note() ??
                        (agent().runtime === "eta"
                          ? uiText("etaBuiltIn")
                          : agent().runtime)}
                    </NextText>
                  </View>
                  <If when={checked()}>
                    <KubaiIcon name="check" sm />
                  </If>
                </View>
              );
            }}
          </Each>
        </View>
      </If>
    </Modal>
  );
}

function RemoveMemberModal(props: {
  conversationId: string;
  conversationName: string;
  agentId: string;
  memberCount: number;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const busy = signal(false);

  const memberName = () => host.agent(props.agentId)?.name ?? props.agentId;

  async function remove() {
    if (busy() || props.memberCount <= 1) return;
    busy.set(true);
    const result = await host.action(() =>
      host.call("conversations", "remove", {
        conversationId: props.conversationId,
        agentId: props.agentId,
      }),
    );
    busy.set(false);
    if (result !== undefined) props.onClose();
  }

  return (
    <Modal
      testID="next-remove-member-modal"
      title={uiText("removeMember")}
      onClose={props.onClose}
      footer={
        <>
          <View />
          <View style={{ ...row, gap: space[8] }}>
            <View
              role="button"
              accessibilityLabel={text("nextCancel")}
              onPress={props.onClose}
              hoverStyle={{ backgroundColor: c().selected }}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                height: control.md,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                cursor: "pointer",
              }}
            >
              <NextText variant="small" tone="mutedInk">
                {text("nextCancel")}
              </NextText>
            </View>
            <View
              testID="next-remove-member-confirm-btn"
              role="button"
              accessibilityLabel={uiText("removeMember")}
              accessibilityState={{
                disabled: busy() || props.memberCount <= 1,
              }}
              onPress={() => void remove()}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                height: control.md,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                backgroundColor: c().red,
                opacity:
                  busy() || props.memberCount <= 1 ? opacity.disabled : 1,
                cursor:
                  busy() || props.memberCount <= 1 ? "default" : "pointer",
              }}
            >
              <NextText variant="small" tone="buttonInk" weight={weight.strong}>
                {uiText("removeMember")}
              </NextText>
            </View>
          </View>
        </>
      }
    >
      <NextText variant="body" tone="mutedInk">
        {uiText("removeFrom", {
          memberName: memberName(),
          name: props.conversationName,
        })}
      </NextText>
    </Modal>
  );
}

function MemberCard(props: {
  conversationId: string;
  member: MemberView;
  memberCount: number;
  isGroup: boolean;
  archived: boolean;
  stewardId?: string | null;
  runningTasks: BoardTaskView[];
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
  onCloseMenu: () => void;
  onInspect: () => void;
  onRequestRemove: () => void;
  onOpenTask: (taskId: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const stepsOpen = signal(false);
  const compacting = signal(false);

  const sessionTarget = () =>
    props.member.sessionId ? `sessions.${props.member.sessionId}` : undefined;
  followSession(() => props.member.sessionId ?? undefined);

  const agent = () => host.agent(props.member.agentId);
  const name = () => agent()?.name ?? props.member.agentId;
  const working = () => activeReply(props.member.status);
  const statusLabel = () => memberStatus(props.member.status, compacting());

  const ctxReading = () => {
    const t = sessionTarget();
    return t ? host.section<ContextReading>(t, "context") : undefined;
  };
  const ctxPct = () =>
    contextUsagePercent(ctxReading(), props.member.sessionId);

  const compaction = () => {
    const t = sessionTarget();
    return t ? host.section<SessionCompaction>(t, "compaction") : undefined;
  };
  const isCompacting = () => Boolean(compaction()?.active) || compacting();

  const rate = () => {
    const t = sessionTarget();
    const gen = t ? host.section<GenerationRate>(t, "rate") : undefined;
    if (!gen || !gen.tokensPerSec || !working()) return "";
    return `${Math.round(gen.tokensPerSec)} tok/s`;
  };

  const steps = () => {
    const t = sessionTarget();
    return t ? host.list<StoredTask>(t, "tasks") : [];
  };
  const stepsDone = () =>
    steps().filter((s) => s.status === "completed").length;
  const stepsInProgress = () =>
    steps().filter((s) => s.status === "in_progress").length;
  const completedPct = () => {
    const total = steps().length;
    return total > 0 ? (stepsDone() / total) * 100 : 0;
  };
  const inProgressPct = () => {
    const total = steps().length;
    if (total === 0) return 0;
    return Math.min(100 - completedPct(), (stepsInProgress() / total) * 100);
  };

  async function stopReply() {
    props.onCloseMenu();
    await host.action(() =>
      host.call("conversations", "stop", {
        conversationId: props.conversationId,
      }),
    );
  }

  async function compactContext() {
    const session = props.member.sessionId;
    if (!session || isCompacting() || working()) return;
    props.onCloseMenu();
    compacting.set(true);
    await host.action(() => host.call("sessions", "compact", { session }));
    compacting.set(false);
  }

  async function makeSteward() {
    props.onCloseMenu();
    await host.action(() =>
      host.call("conversations", "setSteward", {
        conversationId: props.conversationId,
        agentId: props.member.agentId,
      }),
    );
  }

  return (
    <TonalCard testID={`next-member-card-${props.member.agentId}`}>
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[8],
          position: "relative",
        }}
      >
        <View style={{ ...row, gap: space[8], flex: 1, minWidth: 0 }}>
          <ContextRingAvatar
            seed={props.member.agentId}
            pct={ctxPct()}
            working={working()}
          />
          <View
            style={{
              ...row,
              flexWrap: rate() ? "wrap" : "nowrap",
              columnGap: space[4],
              rowGap: space[2],
              flex: 1,
              minWidth: 0,
            }}
          >
            <NextText
              variant="small"
              weight={weight.strong}
              lines={1}
              style={{ flexShrink: 1, minWidth: 0 }}
            >
              {name()}
            </NextText>
            <View
              style={{
                ...row,
                gap: space[4],
                paddingVertical: space[1],
                paddingHorizontal: space[4],
                borderRadius: radius.sm,
                backgroundColor: working() ? c().blueFill : c().selected,
                flexShrink: 0,
              }}
            >
              <If when={working()}>
                <View
                  style={{
                    width: dotSize,
                    height: dotSize,
                    borderRadius: radius.pill,
                    backgroundColor: c().blue,
                  }}
                />
              </If>
              <NextText
                variant="caption"
                tone={working() ? "blue" : "mutedInk"}
                weight={weight.medium}
              >
                {statusLabel()}
              </NextText>
            </View>
            <If when={ctxPct() !== null}>
              <NextText
                variant="caption"
                tone="faint"
                mono
                tabular
                lines={1}
                style={{ flexShrink: 0 }}
              >
                {`ctx ${ctxPct()}%`}
              </NextText>
            </If>
            <If when={rate()}>
              {(r) => (
                <NextText
                  variant="caption"
                  tone="blue"
                  mono
                  lines={1}
                  style={{ flexShrink: 1, minWidth: 0 }}
                >
                  {r()}
                </NextText>
              )}
            </If>
          </View>
        </View>

        <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
          <View
            testID={`next-member-inspect-${props.member.agentId}`}
            role="button"
            accessibilityLabel={uiText("inspectRun")}
            onPress={props.onInspect}
            hoverStyle={{ backgroundColor: c().selected }}
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              height: control.sm,
              paddingHorizontal: space[8],
              borderRadius: radius.sm,
              cursor: "pointer",
            }}
          >
            <NextText variant="caption" tone="mutedInk" weight={weight.medium}>
              {uiText("inspectRun")}
            </NextText>
          </View>

          <NextPopover
            open={props.menuOpen}
            onOpenChange={props.onMenuOpenChange}
            align="end"
            popupStyle={{
              width: menuWidth,
              borderRadius: radius.lg,
              padding: space[4],
              gap: space[2],
            }}
            trigger={
              <View
                testID={`next-member-menu-${props.member.agentId}`}
                role="button"
                accessibilityLabel={`${name()} actions`}
                accessibilityState={{ expanded: props.menuOpen }}
                hoverStyle={{ backgroundColor: c().selected }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  width: control.sm,
                  height: control.sm,
                  borderRadius: radius.sm,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: props.menuOpen
                    ? c().selected
                    : "transparent",
                  cursor: "pointer",
                }}
              >
                <KubaiIcon name="more" sm />
              </View>
            }
          >
            <View
              testID={`next-member-popover-${props.member.agentId}`}
              style={{ gap: space[2] }}
            >
              <If when={working()}>
                <MenuActionRow
                  testID={`next-member-action-stop-${props.member.agentId}`}
                  label={uiText("stop")}
                  tone="red"
                  onPress={() => void stopReply()}
                />
              </If>
              <MenuActionRow
                testID={`next-member-action-inspect-${props.member.agentId}`}
                label={uiText("inspectRun")}
                onPress={() => {
                  props.onCloseMenu();
                  props.onInspect();
                }}
              />
              <If when={props.member.sessionId}>
                <MenuActionRow
                  testID={`next-member-action-compact-${props.member.agentId}`}
                  label={
                    isCompacting()
                      ? uiText("compactingContext")
                      : uiText("compactContext")
                  }
                  disabled={
                    isCompacting() ||
                    working() ||
                    compaction()?.manual.supported === false
                  }
                  onPress={() => void compactContext()}
                />
              </If>
              <If when={props.isGroup && !props.archived}>
                <MenuActionRow
                  testID={`next-member-action-steward-${props.member.agentId}`}
                  label={uiText("makeSteward")}
                  disabled={props.stewardId === props.member.agentId}
                  onPress={() => void makeSteward()}
                />
                <MenuActionRow
                  testID={`next-member-action-remove-${props.member.agentId}`}
                  label={uiText("removeMember")}
                  tone="red"
                  disabled={props.memberCount <= 1}
                  onPress={() => {
                    props.onCloseMenu();
                    props.onRequestRemove();
                  }}
                />
              </If>
            </View>
          </NextPopover>
        </View>
      </View>

      <If when={steps().length > 0}>
        <View
          testID={`next-member-steps-${props.member.agentId}`}
          style={{ gap: space[4] }}
        >
          <View
            style={{
              ...row,
              justifyContent: "space-between",
              gap: space[8],
            }}
          >
            <View
              role="button"
              accessibilityState={{ expanded: stepsOpen() }}
              onPress={() => stepsOpen.set(!stepsOpen())}
              hoverStyle={{ backgroundColor: c().selected }}
              focusVisibleStyle={focusRing(c())}
              style={{
                paddingVertical: space[1],
                paddingHorizontal: space[4],
                borderRadius: radius.sm,
                ...nextElevation(c()).surfaceStyle,
                cursor: "pointer",
              }}
            >
              <NextText variant="caption" tone="mutedInk" mono>
                {`${text("nextSteps")} ${stepsDone()}/${steps().length} ${stepsOpen() ? "▾" : "▸"}`}
              </NextText>
            </View>
          </View>

          <View
            testID={`next-member-step-track-${props.member.agentId}`}
            style={{
              ...row,
              width: "100%",
              height: stepTrackHeight,
              borderRadius: radius.pill,
              backgroundColor: c().selected,
              overflow: "hidden",
            }}
          >
            <If when={stepsDone() > 0}>
              <View
                testID={`next-member-step-done-${props.member.agentId}`}
                style={{
                  width: `${completedPct()}%`,
                  height: stepTrackHeight,
                  backgroundColor: c().green,
                }}
              />
            </If>
            <If when={stepsInProgress() > 0}>
              <View
                testID={`next-member-step-active-${props.member.agentId}`}
                style={{
                  width: `${inProgressPct()}%`,
                  height: stepTrackHeight,
                  backgroundColor: c().blue,
                }}
              />
            </If>
          </View>

          <If when={stepsOpen()}>
            <View
              style={{
                gap: space[4],
                paddingTop: space[4],
                borderTopWidth: 1,
                borderColor: c().border,
              }}
            >
              <Each of={steps()} key={(s) => s.id}>
                {(st) => (
                  <View style={{ ...row, gap: space[4] }}>
                    <If
                      when={st().status === "completed"}
                      else={
                        <View
                          style={{
                            width: dotSize,
                            height: dotSize,
                            borderRadius: radius.pill,
                            backgroundColor:
                              st().status === "in_progress"
                                ? c().blue
                                : c().faint,
                            marginHorizontal: space[2],
                          }}
                        />
                      }
                    >
                      <KubaiIcon name="check" sm />
                    </If>
                    <NextText
                      variant="caption"
                      tone={st().status === "completed" ? "muted" : "mutedInk"}
                      lines={1}
                      style={{ flex: 1 }}
                    >
                      {st().content}
                    </NextText>
                  </View>
                )}
              </Each>
            </View>
          </If>
        </View>
      </If>

      <If when={props.runningTasks.length > 0}>
        <View style={{ gap: space[4] }}>
          <Each of={props.runningTasks} key={(tk) => tk.id}>
            {(tk) => {
              const meta = () => {
                if (tk().runStatus === "running") {
                  return formatElapsed(tk().runStartedAt ?? tk().updatedAt);
                }
                return taskStatusLabel(tk().status);
              };
              const dotColor = () =>
                tk().status === "blocked"
                  ? c().red
                  : tk().status === "in_review"
                    ? c().blue
                    : c().green;
              return (
                <View
                  role="button"
                  accessibilityLabel={`#${tk().number} ${tk().title}`}
                  onPress={() => props.onOpenTask(tk().id)}
                  hoverStyle={{ backgroundColor: c().selected }}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    justifyContent: "space-between",
                    gap: space[8],
                    paddingVertical: space[4],
                    paddingHorizontal: space[8],
                    borderRadius: radius.sm,
                    ...nextElevation(c()).surfaceStyle,
                    cursor: "pointer",
                  }}
                >
                  <View style={{ ...row, gap: space[4], flex: 1, minWidth: 0 }}>
                    <View
                      style={{
                        width: dotSize,
                        height: dotSize,
                        borderRadius: radius.pill,
                        backgroundColor: dotColor(),
                        flexShrink: 0,
                      }}
                    />
                    <NextText variant="caption" tone="faint" mono>
                      {`#${tk().number}`}
                    </NextText>
                    <NextText variant="caption" lines={1} style={{ flex: 1 }}>
                      {tk().title}
                    </NextText>
                  </View>
                  <NextText
                    variant="caption"
                    tone={
                      tk().status === "blocked"
                        ? "red"
                        : tk().status === "in_review"
                          ? "blue"
                          : "green"
                    }
                    mono
                  >
                    {meta()}
                  </NextText>
                </View>
              );
            }}
          </Each>
        </View>
      </If>
    </TonalCard>
  );
}

/**
 * Right-sidebar Members tab matching concept v73:
 * - Header bar with member count and "+ 邀请成员" button
 * - Rich agent cards with stable context ring avatar, "查看" inspect button, "⋯" action menu,
 *   step progress, and simultaneous running tasks
 * - Dedicated Captain card (status + last reply only)
 */
export function NextMembersTab(props: {
  hidden?: boolean;
  conversationId: string;
  conversationName: string;
  isGroup: boolean;
  archived: boolean;
  stewardId?: string | null;
  projectMachineId?: string;
  members: MemberView[];
  tasks: BoardTaskView[];
  onOpenTask: (taskId: string) => void;
  onOpenCaptain: () => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const openMenuAgentId = signal<string | undefined>(undefined);
  const inspectingMember = signal<MemberView | undefined>(undefined);
  const inviting = signal(false);
  const removingAgentId = signal<string | undefined>(undefined);
  const agentsLoad = useLoadState({ targets: () => ["agents"] });

  const regularMembers = () =>
    filterRegularMembers(props.members, {
      captainAgentId: host.captain()?.id,
      agents: host.agents(),
    });
  const captainWorking = () => host.captain()?.status === "working";
  const captainConv = () => host.captainConversation();
  const captainLastReply = () => {
    const at = captainConv()?.lastMessageAt;
    return at ? `${text("nextLastReply")} ${clock(at)}` : text("idle");
  };

  const tasksForMember = (agentId: string) =>
    props.tasks.filter(
      (t) =>
        !t.archivedAt &&
        taskExecutorId(t) === agentId &&
        (t.status === "in_progress" ||
          t.status === "in_review" ||
          t.status === "blocked" ||
          isActiveRun(t.runStatus)),
    );

  return (
    <View
      testID="next-tab-members"
      style={{
        width: "100%",
        minWidth: 0,
        gap: space[8],
        ...(props.hidden ? { display: "none" } : {}),
      }}
    >
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[8],
          paddingHorizontal: space[2],
        }}
      >
        <NextText variant="caption" tone="muted">
          {uiText(
            regularMembers().length === 1
              ? "oneConversationMember"
              : "conversationMembers",
            { count: regularMembers().length },
          )}
        </NextText>
        <If when={props.isGroup && !props.archived}>
          <View
            testID="next-invite-member-btn"
            role="button"
            accessibilityLabel={text("nextInviteMember")}
            onPress={() => {
              openMenuAgentId.set(undefined);
              inviting.set(true);
            }}
            hoverStyle={{ backgroundColor: c().selected }}
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              gap: space[4],
              height: control.sm,
              paddingHorizontal: space[8],
              borderRadius: radius.md,
              cursor: "pointer",
            }}
          >
            <KubaiIcon name="plus" sm />
            <NextText variant="caption" tone="ink" weight={weight.medium}>
              {text("nextInviteMember")}
            </NextText>
          </View>
        </If>
      </View>

      <If
        when={regularMembers().length > 0}
        else={
          <If when={agentsLoad.shown() !== "empty"}>
            <NextEmptyState
              testID="next-members-tab-empty"
              size="card"
              load={agentsLoad}
              loading={
                <NextListSkeleton
                  label={uiText("loadingAgents")}
                  compact
                  rows={3}
                />
              }
              empty={{
                title: uiText("noMembersYet"),
              }}
            />
          </If>
        }
      >
        <Each
          of={regularMembers()}
          key={(m) => `${props.conversationId}:${m.agentId}`}
        >
          {(mem) => (
            <MemberCard
              conversationId={props.conversationId}
              member={mem()}
              memberCount={regularMembers().length}
              isGroup={props.isGroup}
              archived={props.archived}
              stewardId={props.stewardId}
              runningTasks={tasksForMember(mem().agentId)}
              menuOpen={openMenuAgentId() === mem().agentId}
              onMenuOpenChange={(next) =>
                openMenuAgentId.set(next ? mem().agentId : undefined)
              }
              onCloseMenu={() => openMenuAgentId.set(undefined)}
              onInspect={() => inspectingMember.set(mem())}
              onRequestRemove={() => removingAgentId.set(mem().agentId)}
              onOpenTask={props.onOpenTask}
            />
          )}
        </Each>
      </If>

      <TonalCard testID="next-member-captain-card">
        <View
          style={{ ...row, justifyContent: "space-between", gap: space[8] }}
        >
          <View style={{ ...row, gap: space[8], flex: 1, minWidth: 0 }}>
            <CaptainBloomAvatar size={cardAvatarSize} />
            <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
              <View style={{ ...row, gap: space[4] }}>
                <NextText variant="small" weight={weight.strong}>
                  {text("captain")}
                </NextText>
                <View
                  style={{
                    ...row,
                    gap: space[4],
                    paddingVertical: space[1],
                    paddingHorizontal: space[4],
                    borderRadius: radius.sm,
                    backgroundColor: captainWorking()
                      ? c().blueFill
                      : c().selected,
                  }}
                >
                  <If when={captainWorking()}>
                    <View
                      style={{
                        width: dotSize,
                        height: dotSize,
                        borderRadius: radius.pill,
                        backgroundColor: c().blue,
                      }}
                    />
                  </If>
                  <NextText
                    variant="caption"
                    tone={captainWorking() ? "blue" : "mutedInk"}
                  >
                    {text(captainWorking() ? "working" : "idle")}
                  </NextText>
                </View>
              </View>
              <NextText variant="caption" tone="muted" lines={1}>
                {captainLastReply()}
              </NextText>
            </View>
          </View>
          <View
            role="button"
            accessibilityLabel={text("nextOpen")}
            onPress={props.onOpenCaptain}
            hoverStyle={{ backgroundColor: c().selected }}
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              gap: space[2],
              paddingVertical: space[2],
              paddingHorizontal: space[8],
              borderRadius: radius.md,
              cursor: "pointer",
            }}
          >
            <NextText variant="caption" tone="mutedInk">
              {`${text("nextOpen")} ↗`}
            </NextText>
          </View>
        </View>
      </TonalCard>

      <If when={inspectingMember()}>
        {(member) => (
          <MemberInspectModal
            member={member()}
            onClose={() => inspectingMember.set(undefined)}
          />
        )}
      </If>

      <If when={inviting()}>
        <InviteAgentsModal
          conversationId={props.conversationId}
          members={props.members}
          projectMachineId={props.projectMachineId}
          onClose={() => inviting.set(false)}
        />
      </If>

      <If when={removingAgentId()}>
        {(agentId) => (
          <RemoveMemberModal
            conversationId={props.conversationId}
            conversationName={props.conversationName}
            agentId={agentId()}
            memberCount={regularMembers().length}
            onClose={() => removingAgentId.set(undefined)}
          />
        )}
      </If>
    </View>
  );
}
