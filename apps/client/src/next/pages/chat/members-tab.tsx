import type {
  BoardTaskView,
  ContextReading,
  GenerationRate,
  MemberView,
  StoredTask,
} from "@eta/client-contracts";
import { Image, signal, View } from "nsh";
import { useText } from "../../../i18n";
import { clock, followSession, useHost } from "../../../services/host";
import {
  contextUsagePercent,
  formatElapsed,
  isActiveRun,
  taskExecutorId,
  taskStatusLabel,
} from "../../../shared/chat-helpers";
import { activeReply, memberStatus } from "../../../shared/member-status";
import { colors, focusRing, row } from "../../../shared/theme";
import { radius, space, weight } from "../../../shared/tokens";
import {
  CaptainBloomAvatar,
  KubaiIcon,
  NextText,
  TonalCard,
  WinkfoldAvatar,
} from "../../ui";

// design-value: concept v73 .face-ring is 28×28 SVG ring wrapping 20px avatar, 6px status dot
const faceRingSize = 28;
const cardAvatarSize = 20;
const dotSize = 6;
// design-value: concept v73 .step-track height is 3px
const stepTrackHeight = 3;

function ContextRingAvatar(props: {
  seed: string;
  pct: number | null;
  working: boolean;
}) {
  const c = colors();
  const ringSrc = () => {
    const pct = props.pct;
    if (pct === null) return undefined;
    const pal = c();
    const circumference = 78.5;
    const offset = circumference * (1 - pct / 100);
    const stroke = props.working ? pal.blue : pal.muted;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28"><circle cx="14" cy="14" r="12.5" fill="none" stroke="${pal.selected}" stroke-width="2"/><circle cx="14" cy="14" r="12.5" fill="none" stroke="${stroke}" stroke-width="2" stroke-dasharray="${circumference}" stroke-dashoffset="${offset.toFixed(1)}" transform="rotate(-90 14 14)"/></svg>`;
    return `data:image/svg+xml,${encodeURIComponent(svg)}`;
  };

  return (
    <If
      when={ringSrc()}
      else={<WinkfoldAvatar seed={props.seed} size={cardAvatarSize} />}
    >
      {(src) => (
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
          <Image
            src={src()}
            fadeDuration={0}
            accessibilityElementsHidden
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              width: faceRingSize,
              height: faceRingSize,
            }}
          />
          <WinkfoldAvatar seed={props.seed} size={cardAvatarSize} />
        </View>
      )}
    </If>
  );
}

function MemberCard(props: {
  member: MemberView;
  runningTasks: BoardTaskView[];
  onOpenTask: (taskId: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const stepsOpen = signal(false);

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

  return (
    <TonalCard testID={`next-member-card-${props.member.agentId}`}>
      <View style={{ ...row, justifyContent: "space-between", gap: space[8] }}>
        <View style={{ ...row, gap: space[8], flex: 1, minWidth: 0 }}>
          <ContextRingAvatar
            seed={props.member.agentId}
            pct={ctxPct()}
            working={working()}
          />
          <View style={{ ...row, gap: space[4], flex: 1, minWidth: 0 }}>
            <NextText variant="small" weight={weight.strong} lines={1}>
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
            <If when={rate()}>
              {(r) => (
                <NextText variant="caption" tone="blue" mono>
                  {r()}
                </NextText>
              )}
            </If>
          </View>
        </View>
      </View>

      <If when={steps().length > 0 || ctxPct() !== null}>
        <View style={{ gap: space[4] }}>
          <View
            style={{
              ...row,
              justifyContent: "space-between",
              gap: space[8],
            }}
          >
            <If when={steps().length > 0}>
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
                  backgroundColor: c().surface,
                  cursor: "pointer",
                }}
              >
                <NextText variant="caption" tone="mutedInk" mono>
                  {`${text("nextSteps")} ${stepsDone()}/${steps().length} ${stepsOpen() ? "▾" : "▸"}`}
                </NextText>
              </View>
            </If>
            <If when={ctxPct() !== null}>
              <NextText variant="caption" tone="faint" mono tabular>
                {`ctx ${ctxPct()}%`}
              </NextText>
            </If>
          </View>

          <If when={steps().length > 0}>
            <View style={{ ...row, gap: space[2], height: stepTrackHeight }}>
              <Each of={steps()} key={(s) => s.id}>
                {(st) => (
                  <View
                    style={{
                      flex: 1,
                      height: stepTrackHeight,
                      borderRadius: radius.none,
                      backgroundColor:
                        st().status === "completed"
                          ? c().green
                          : st().status === "in_progress"
                            ? c().blue
                            : c().selected,
                    }}
                  />
                )}
              </Each>
            </View>
          </If>

          <If when={stepsOpen() && steps().length > 0}>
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
                    backgroundColor: c().surface,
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
 * - Rich agent cards with context usage ring, step progress, and simultaneous running tasks
 * - Dedicated Captain card (status + last reply only)
 */
export function NextMembersTab(props: {
  members: MemberView[];
  tasks: BoardTaskView[];
  onOpenTask: (taskId: string) => void;
  onOpenCaptain: () => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();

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
    <View testID="next-tab-members" style={{ gap: space[8] }}>
      <Each of={props.members} key={(m) => m.agentId}>
        {(mem) => (
          <MemberCard
            member={mem()}
            runningTasks={tasksForMember(mem().agentId)}
            onOpenTask={props.onOpenTask}
          />
        )}
      </Each>

      <TonalCard testID="next-member-captain-card">
        <View
          style={{ ...row, justifyContent: "space-between", gap: space[8] }}
        >
          <View style={{ ...row, gap: space[8], flex: 1, minWidth: 0 }}>
            <CaptainBloomAvatar size={cardAvatarSize} />
            <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
              <View style={{ ...row, gap: space[4] }}>
                <NextText variant="small" weight={weight.strong}>
                  Captain
                </NextText>
                <View
                  style={{
                    paddingVertical: space[1],
                    paddingHorizontal: space[4],
                    borderRadius: radius.sm,
                    backgroundColor: c().selected,
                  }}
                >
                  <NextText variant="caption" tone="mutedInk">
                    {text("idle")}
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
    </View>
  );
}
