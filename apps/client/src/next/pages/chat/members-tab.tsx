import type {
  AgentView,
  BoardTaskView,
  ContextReading,
  GenerationRate,
  MachineView,
  MemberView,
  SessionCompaction,
  StoredTask,
} from "@eta/client-contracts";
import type { LifecycleStateId } from "../../../shared/etavatar";
import { isExternalRuntime } from "@eta/client-contracts";
import { Canvas, Image, signal, View } from "nsh";
import { conversationsApi } from "../../../api/domains/conversations";
import { sessionsApi } from "../../../api/domains/sessions";
import { useSubmit } from "../../../api/use-submit";
import { paneWidth } from "../../../app/pane-width";
import { uiText, useText } from "../../../i18n";
import { onlyOnMachineNote } from "../../../services/agent-machine";
import { followSession, useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import { memberFaceState } from "../../../shared/avatar-state";
import {
  channelSenderProfile,
  PLATFORM_LOGO_SOURCES,
  useChannelAccounts,
} from "../../../shared/channel-message";
import {
  contextUsagePercent,
  isActiveRun,
  taskExecutorId,
} from "../../../shared/chat-helpers";
import { compactNote } from "../../../shared/compact-note";
import {
  activeReply,
  filterRegularMembers,
  memberStatus,
} from "../../../shared/member-status";
import { useReleaseSession } from "../../../shared/session-actions";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import { showToast } from "../../../shared/toast-store";
import {
  border,
  control,
  icon,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  KubaiIcon,
  Modal,
  NextChromeText,
  NextEmptyState,
  NextListSkeleton,
  NextPopover,
  NextText,
  TonalCard,
  WinkfoldAvatar,
} from "../../ui";
import { MemberInspectModal } from "./member-inspect-modal";

// design-value: compact horizontal grid card avatar (34×34 context ring wrapping 26px avatar) & 6px status dot
const faceRingSize = 34;
const cardAvatarSize = 26;
const inviteAvatarSize = 20;
const dotSize = 6;
// design-value: concept v73 .step-track height is 3px
const stepTrackHeight = 3;
// design-value: member action menu width
const menuWidth = 176;
const modalMaxListHeight = 280;
// design-value: responsive auto-fill horizontal member card minimum width (minmax(130px, 1fr))
const memberCardMinWidth = 130;

function memberGridColumns(gridWidth: number): number {
  if (!Number.isFinite(gridWidth) || gridWidth <= 0) return 2;
  // Include 1px hairline slack so dark mode's 1px sidebar borderLeftWidth (292 - 24 - 1 = 267px)
  // still resolves to 2 equal-width columns at the default 292px sidebar width.
  return Math.max(
    1,
    Math.floor(
      (gridWidth + space[8] + border.hair) / (memberCardMinWidth + space[8]),
    ),
  );
}

function shortModelLabel(agent: AgentView | undefined): string {
  if (!agent) return "";
  if (agent.model) {
    const colon = agent.model.indexOf(":");
    const raw = colon >= 0 ? agent.model.slice(colon + 1) : agent.model;
    if (raw.trim()) return raw.trim();
  }
  if (agent.runtime && agent.runtime !== "eta") return agent.runtime;
  return "";
}

/**
 * Stable avatar wrapper: both `<Canvas>` and `<WinkfoldAvatar>` stay mounted at all
 * times so async `context` ring updates never unmount or blank out the avatar on macOS/Web.
 */
function ContextRingAvatar(props: {
  id: string;
  pct: number | null;
  working: boolean;
  state: LifecycleStateId;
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
          const ringRadius = faceRingSize / 2 - 1.5;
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
      <WinkfoldAvatar id={props.id} size={cardAvatarSize} state={props.state} />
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
      activeStyle={props.disabled ? undefined : { opacity: opacity.hover }}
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
      <NextChromeText>
        <NextText
          variant="small"
          tone={props.tone ?? "ink"}
          weight={weight.medium}
          lines={1}
        >
          {props.label}
        </NextText>
      </NextChromeText>
    </View>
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
  const invite = useSubmit(conversationsApi.mutations.invite, {
    errorPolicy: "banner",
  });
  const saving = () => invite.pending();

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

  function submit() {
    const agentIds = inviteIds();
    if (agentIds.length === 0) return;
    void invite.run(
      { conversationId: props.conversationId, agentIds },
      { onSuccess: () => props.onClose() },
    );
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
              <NextChromeText>
                <NextText variant="small" tone="mutedInk">
                  {text("nextCancel")}
                </NextText>
              </NextChromeText>
            </View>
            <View
              testID="next-invite-confirm-btn"
              role="button"
              accessibilityLabel={uiText("invite2")}
              accessibilityState={{
                disabled: saving() || inviteIds().length === 0,
              }}
              onPress={submit}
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
              <NextChromeText>
                <NextText
                  variant="small"
                  tone="buttonInk"
                  weight={weight.strong}
                >
                  {uiText("invite2")}
                </NextText>
              </NextChromeText>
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
                  <NextChromeText>
                    <View
                      style={{ ...row, gap: space[8], flex: 1, minWidth: 0 }}
                    >
                      <WinkfoldAvatar id={agent().id} size={inviteAvatarSize} />
                      <NextText
                        variant="small"
                        weight={weight.medium}
                        lines={1}
                        style={{ flexShrink: 1, minWidth: 0 }}
                      >
                        {agent().name}
                      </NextText>
                      <NextText
                        variant="caption"
                        tone="muted"
                        lines={1}
                        style={{ flexShrink: 1, minWidth: 0 }}
                      >
                        {note() ??
                          (agent().runtime === "eta"
                            ? uiText("etaBuiltIn")
                            : agent().runtime)}
                      </NextText>
                    </View>
                    <View style={{ opacity: checked() ? 1 : 0, flexShrink: 0 }}>
                      <KubaiIcon name="check" sm />
                    </View>
                  </NextChromeText>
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
  const submit = useSubmit(conversationsApi.mutations.remove, {
    errorPolicy: "banner",
  });
  const busy = () => submit.pending();

  const memberName = () => host.agent(props.agentId)?.name ?? props.agentId;

  function remove() {
    if (props.memberCount <= 1) return;
    void submit.run(
      { conversationId: props.conversationId, agentId: props.agentId },
      { onSuccess: () => props.onClose() },
    );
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
              <NextChromeText>
                <NextText variant="small" tone="mutedInk">
                  {text("nextCancel")}
                </NextText>
              </NextChromeText>
            </View>
            <View
              testID="next-remove-member-confirm-btn"
              role="button"
              accessibilityLabel={uiText("removeMember")}
              accessibilityState={{
                disabled: busy() || props.memberCount <= 1,
              }}
              onPress={remove}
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
              <NextChromeText>
                <NextText
                  variant="small"
                  tone="buttonInk"
                  weight={weight.strong}
                >
                  {uiText("removeMember")}
                </NextText>
              </NextChromeText>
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
  openTaskCount: number;
  cardWidth?: number;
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
  const stop = useSubmit(conversationsApi.mutations.stop, {
    errorPolicy: "banner",
    lock: "open",
  });
  const compact = useSubmit(sessionsApi.mutations.compactAwaited, {
    errorPolicy: "banner",
  });
  const release = useReleaseSession();
  const steward = useSubmit(conversationsApi.mutations.setSteward, {
    errorPolicy: "banner",
    lock: "open",
  });
  const compacting = () => compact.pending();
  const releasing = () => release.pending();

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

  function stopReply() {
    props.onCloseMenu();
    void stop.run({ conversationId: props.conversationId });
  }

  const canReleaseSession = () => {
    const rt = agent()?.runtime;
    return (
      Boolean(props.member.sessionId) &&
      rt !== undefined &&
      isExternalRuntime(rt) &&
      host.can("conversations.releaseSession")
    );
  };

  function releaseSession() {
    const sessionId = props.member.sessionId;
    if (!sessionId || working() || isCompacting() || releasing()) return;
    const agentName = name();
    props.onCloseMenu();
    release.release(
      {
        conversationId: props.conversationId,
        agentId: props.member.agentId,
        sessionId,
      },
      agentName,
    );
  }

  function compactContext() {
    const session = props.member.sessionId;
    if (!session || isCompacting() || working() || releasing()) return;
    props.onCloseMenu();
    void compact.run(
      { session },
      {
        onSuccess: (result) =>
          showToast(
            compactNote(
              result,
              name(),
              host.section<SessionCompaction>(
                `sessions.${session}`,
                "compaction",
              )?.last,
            ),
          ),
      },
    );
  }

  function makeSteward() {
    props.onCloseMenu();
    void steward.run({
      conversationId: props.conversationId,
      agentId: props.member.agentId,
    });
  }

  const isSteward = () =>
    props.isGroup && props.stewardId === props.member.agentId;
  const modelLabel = () => shortModelLabel(agent());
  const el = () => nextElevation(c());

  return (
    <TonalCard
      testID={`next-member-card-${props.member.agentId}`}
      style={{
        ...(props.cardWidth
          ? { width: props.cardWidth, flexShrink: 0 }
          : { flex: 1 }),
        minWidth: 0,
        paddingVertical: space[8],
        paddingHorizontal: space[8],
        gap: space[8],
      }}
    >
      <View style={{ gap: space[4], minWidth: 0 }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: space[8],
            minWidth: 0,
          }}
        >
          <View
            role="button"
            accessibilityLabel={`${name()} · ${uiText("inspectRun")}`}
            onPress={props.onInspect}
            focusVisibleStyle={focusRing(c())}
            style={{
              borderRadius: radius.pill,
              cursor: "pointer",
              flexShrink: 0,
            }}
          >
            <ContextRingAvatar
              id={props.member.agentId}
              pct={ctxPct()}
              working={working()}
              state={memberFaceState(props.member.status, isCompacting())}
            />
          </View>

          <View
            style={{
              flex: 1,
              minWidth: 0,
              gap: space[2],
            }}
          >
            <View
              style={{
                ...row,
                gap: space[2],
                minWidth: 0,
              }}
            >
              <View
                testID={`next-member-inspect-${props.member.agentId}`}
                role="button"
                accessibilityLabel={`${name()} · ${statusLabel()} · ${uiText("inspectRun")}`}
                onPress={props.onInspect}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  flex: 1,
                  minWidth: 0,
                  gap: space[4],
                  borderRadius: radius.sm,
                  cursor: "pointer",
                }}
              >
                <NextChromeText>
                  <View
                    style={{
                      width: dotSize,
                      height: dotSize,
                      borderRadius: radius.pill,
                      backgroundColor: working()
                        ? c().blue
                        : isSteward()
                          ? c().green
                          : c().faint,
                      flexShrink: 0,
                    }}
                  />
                  <NextText
                    variant="small"
                    weight={weight.strong}
                    lines={1}
                    style={{ flex: 1, minWidth: 0 }}
                  >
                    {name()}
                  </NextText>
                </NextChromeText>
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
                    accessibilityLabel={uiText("memberActions", {
                      name: name(),
                    })}
                    accessibilityState={{ expanded: props.menuOpen }}
                    hoverStyle={{ backgroundColor: c().selected }}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      width: icon.md,
                      height: icon.md,
                      borderRadius: radius.sm,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: props.menuOpen
                        ? c().selected
                        : "transparent",
                      cursor: "pointer",
                      flexShrink: 0,
                    }}
                  >
                    <KubaiIcon name="more" size={icon.sm} />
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
                      onPress={stopReply}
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
                        releasing() ||
                        compaction()?.manual.supported === false
                      }
                      onPress={compactContext}
                    />
                  </If>
                  <If when={canReleaseSession()}>
                    <MenuActionRow
                      testID={`next-member-action-release-${props.member.agentId}`}
                      label={uiText("restartAgentProcess")}
                      disabled={working() || isCompacting() || releasing()}
                      onPress={releaseSession}
                    />
                  </If>
                  <If when={props.isGroup && !props.archived}>
                    <MenuActionRow
                      testID={`next-member-action-steward-${props.member.agentId}`}
                      label={uiText("makeSteward")}
                      disabled={props.stewardId === props.member.agentId}
                      onPress={makeSteward}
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

            <View
              onPress={props.onInspect}
              style={{ minWidth: 0, cursor: "pointer" }}
            >
              <NextText
                variant="caption"
                tone="muted"
                mono
                lines={1}
                style={{ width: "100%" }}
              >
                {modelLabel() || "—"}
              </NextText>
            </View>
          </View>
        </View>

        <View
          style={{
            ...row,
            justifyContent: "space-between",
            alignItems: "center",
            gap: space[4],
            minWidth: 0,
          }}
        >
          <NextText
            variant="caption"
            tone={working() && rate() ? "blue" : "faint"}
            mono
            tabular
            lines={1}
            style={{ flexShrink: 1, minWidth: 0 }}
          >
            {working() && rate()
              ? rate()
              : ctxPct() !== null
                ? `ctx ${ctxPct()}%`
                : "ctx —"}
          </NextText>

          <If
            when={working()}
            else={
              <If
                when={props.runningTasks.length > 0}
                else={
                  <If
                    when={props.openTaskCount > 0}
                    else={
                      <If when={isSteward()}>
                        <NextText
                          variant="caption"
                          tone="green"
                          weight={weight.medium}
                          lines={1}
                          style={{ flexShrink: 0 }}
                        >
                          {uiText("steward2")}
                        </NextText>
                      </If>
                    }
                  >
                    <NextText
                      variant="caption"
                      tone="muted"
                      mono
                      tabular
                      lines={1}
                      style={{ flexShrink: 0 }}
                    >
                      {`${props.openTaskCount} ${text("tasks")}`}
                    </NextText>
                  </If>
                }
              >
                <View
                  testID={`next-member-running-tasks-${props.member.agentId}`}
                  role="button"
                  accessibilityLabel={`${props.runningTasks.length} ${text("tasks")}`}
                  onPress={() => props.onOpenTask(props.runningTasks[0]!.id)}
                  hoverStyle={{ backgroundColor: c().selected }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    paddingVertical: 0,
                    paddingHorizontal: space[2],
                    borderRadius: radius.sm,
                    cursor: "pointer",
                    flexShrink: 0,
                  }}
                >
                  <NextChromeText>
                    <NextText
                      variant="caption"
                      tone="green"
                      mono
                      tabular
                      lines={1}
                    >
                      {`${props.runningTasks.length} ${text("tasks")}`}
                    </NextText>
                  </NextChromeText>
                </View>
              </If>
            }
          >
            <View
              testID={`next-member-stop-${props.member.agentId}`}
              role="button"
              accessibilityLabel={uiText("stop")}
              onPress={stopReply}
              hoverStyle={{ backgroundColor: c().redFill }}
              focusVisibleStyle={focusRing(c())}
              style={{
                paddingVertical: 0,
                paddingHorizontal: space[2],
                borderRadius: radius.sm,
                cursor: "pointer",
                flexShrink: 0,
              }}
            >
              <NextChromeText>
                <NextText
                  variant="caption"
                  tone="red"
                  weight={weight.medium}
                  lines={1}
                >
                  {uiText("stop")}
                </NextText>
              </NextChromeText>
            </View>
          </If>
        </View>
      </View>

      <If when={steps().length > 0}>
        <View
          testID={`next-member-steps-${props.member.agentId}`}
          style={{ gap: space[4], paddingHorizontal: space[2] }}
        >
          <View
            style={{
              ...row,
              justifyContent: "space-between",
              gap: space[4],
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
                ...el().surfaceStyle,
                cursor: "pointer",
              }}
            >
              <NextChromeText>
                <NextText variant="caption" tone="mutedInk" mono tabular>
                  {`${stepsDone()}/${steps().length} ${stepsOpen() ? "▾" : "▸"}`}
                </NextText>
              </NextChromeText>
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
    </TonalCard>
  );
}

function ChannelAccountFace(props: {
  channelId: string;
  senderId: string;
  platform: string;
}) {
  const host = useHost();
  const failed = signal(false);
  const photo = () =>
    channelSenderProfile(
      host,
      props.channelId,
      props.platform,
      props.senderId,
    )()?.image;
  const logo = () => PLATFORM_LOGO_SOURCES[props.platform];
  const image = () => (failed() ? null : photo());
  return (
    <If
      when={image() || logo()}
      else={<KubaiIcon name="chat" size={cardAvatarSize} tone="muted" />}
    >
      {(src) => (
        <Image
          testID={image() ? "next-channel-photo" : "next-channel-logo"}
          src={src()}
          placeholder={image() ? logo() : undefined}
          fadeDuration={0}
          onError={() => {
            if (image()) failed.set(true);
          }}
          style={{
            width: cardAvatarSize,
            height: cardAvatarSize,
            borderRadius: radius.pill,
            flexShrink: 0,
          }}
        />
      )}
    </If>
  );
}

/**
 * Right-sidebar Members tab matching concept v73:
 * - Header bar with member count and "+ 邀请成员" button
 * - Rich agent cards with stable context ring avatar, "查看" inspect button, "⋯" action menu,
 *   step progress, and compact running task count
 * - Dedicated Captain card (status + last reply only)
 */
export function NextMembersTab(props: {
  hidden?: boolean;
  captain?: boolean;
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
  const inspectingAgentId = signal<string | undefined>(undefined);
  const inspectingMember = () =>
    props.members.find((m) => m.agentId === inspectingAgentId());
  const inviting = signal(false);
  const removingAgentId = signal<string | undefined>(undefined);
  const agentsLoad = useLoadState({ targets: () => ["agents"] });
  const measuredGridWidth = signal(0);
  const effectiveGridWidth = () =>
    measuredGridWidth() > 0
      ? measuredGridWidth()
      : Math.max(0, paneWidth("nextPanel") - space[24]);
  const gridColumns = () => memberGridColumns(effectiveGridWidth());
  const cardWidth = () => {
    const w = effectiveGridWidth();
    const cols = gridColumns();
    if (w <= 0) return undefined;
    return Math.floor((w - space[8] * (cols - 1)) / cols);
  };

  const accounts = useChannelAccounts(props);
  const regularMembers = () =>
    filterRegularMembers(props.members, {
      captainAgentId: host.captain()?.id,
      agents: host.agents(),
    });
  const memberRows = () => {
    const list = regularMembers();
    const cols = gridColumns();
    const rows: MemberView[][] = [];
    for (let i = 0; i < list.length; i += cols) {
      rows.push(list.slice(i, i + cols));
    }
    return rows;
  };

  const tasksForMember = (agentId: string) =>
    props.tasks.filter(
      (t) =>
        !t.archivedAt &&
        taskExecutorId(t) === agentId &&
        (t.status === "in_progress" || isActiveRun(t.runStatus)),
    );

  const openTaskCountForMember = (agentId: string) =>
    props.tasks.filter(
      (t) =>
        !t.archivedAt &&
        taskExecutorId(t) === agentId &&
        t.status !== "done" &&
        t.status !== "cancelled",
    ).length;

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
      <If when={!props.captain}>
        <View
          testID="next-members-tab-header"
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
              <NextChromeText>
                <KubaiIcon name="plus" sm />
                <NextText variant="caption" tone="ink" weight={weight.medium}>
                  {text("nextInviteMember")}
                </NextText>
              </NextChromeText>
            </View>
          </If>
        </View>
      </If>

      <If
        when={regularMembers().length > 0}
        else={
          <If when={!props.captain && agentsLoad.shown() !== "empty"}>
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
        <View
          testID="next-members-grid"
          onLayout={({ bounds }) => {
            if (bounds.size.width > 0) measuredGridWidth.set(bounds.size.width);
          }}
          style={{ width: "100%", gap: space[8] }}
        >
          <Each
            of={memberRows()}
            key={(rowItems) =>
              `${props.conversationId}:${gridColumns()}:${rowItems.map((m) => m.agentId).join(",")}`
            }
          >
            {(rowItems) => (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "stretch",
                  gap: space[8],
                  width: "100%",
                }}
              >
                <Each of={rowItems()} key={(member) => member.agentId}>
                  {(member) => (
                    <MemberCard
                      conversationId={props.conversationId}
                      member={member()}
                      memberCount={regularMembers().length}
                      isGroup={props.isGroup}
                      archived={props.archived}
                      stewardId={props.stewardId}
                      runningTasks={tasksForMember(member().agentId)}
                      openTaskCount={openTaskCountForMember(member().agentId)}
                      cardWidth={cardWidth()}
                      menuOpen={openMenuAgentId() === member().agentId}
                      onMenuOpenChange={(next) =>
                        openMenuAgentId.set(next ? member().agentId : undefined)
                      }
                      onCloseMenu={() => openMenuAgentId.set(undefined)}
                      onInspect={() => inspectingAgentId.set(member().agentId)}
                      onRequestRemove={() =>
                        removingAgentId.set(member().agentId)
                      }
                      onOpenTask={props.onOpenTask}
                    />
                  )}
                </Each>
              </View>
            )}
          </Each>
        </View>
      </If>

      <If when={accounts().length > 0}>
        <View
          testID="next-channel-accounts"
          style={{
            gap: space[8],
            paddingTop: space[8],
            paddingHorizontal: space[2],
          }}
        >
          <NextText variant="caption" tone="muted">
            {uiText("socialAccounts")}
          </NextText>
          <Each of={accounts()} key={(item) => item.key}>
            {(item) => (
              <View
                testID={`next-channel-account:${item().channelId}:${item().senderId}`}
                style={{ ...row, gap: space[8], paddingVertical: space[4] }}
              >
                <ChannelAccountFace
                  channelId={item().channelId}
                  senderId={item().senderId}
                  platform={item().platform}
                />
                <NextText
                  variant="small"
                  weight={weight.medium}
                  lines={1}
                  style={{ flex: 1, minWidth: 0 }}
                >
                  {item().name()}
                </NextText>
              </View>
            )}
          </Each>
        </View>
      </If>

      <If when={inspectingMember()}>
        {(member) => (
          <MemberInspectModal
            member={member()}
            onClose={() => inspectingAgentId.set(undefined)}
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
