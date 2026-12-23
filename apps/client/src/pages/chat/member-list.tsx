import type {
  CompactResult,
  ConversationInfo,
  ConversationResults,
  GenerationRate,
  MemberSpend,
  MemberView,
  SessionCompaction,
} from "@eta/client-contracts";
import type { LifecycleStateId } from "../../shared/etavatar";
import { displaySpend, isExternalRuntime } from "@eta/client-contracts";
import { signal, untracked, View } from "nsh";
import {
  ActionItem,
  ActionMenu,
  Button,
  colors,
  Label,
  row,
} from "../../components";
import { AgentFace } from "../../components/agent-face";
import {
  ContextRing,
  useCompaction,
  useContextUsage,
} from "../../components/context-ring";
import { hint } from "../../components/controls";
import { EmptyState } from "../../components/empty-state";
import { StatusDot } from "../../components/status-dot";
import { showToast } from "../../components/toast";
import { avatar, icon, sizes, space } from "../../components/tokens";
import { formatLocale, uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { problemText } from "../../services/problem-text";
import { memberFaceState } from "../../shared/avatar-state";
import { Badge } from "../../ui";
import {
  activeReply,
  filterRegularMembers,
  memberStatus,
} from "./member-status";
import { MemberStepsLedger, MemberStepsToggle } from "./member-steps";
import { SocialAccounts } from "./social-accounts";

/**
 * How long a compaction someone asked for is waited for: a summary takes a model call, and an
 * external runtime is given nine minutes (the host's own wait) to say it is done.
 */
const COMPACT_TIMEOUT_MS = 10 * 60 * 1000;

/** The bar atop the member list. */

export function ConversationMembers(props: {
  members: MemberView[];
  group: boolean;
  info?: ConversationInfo;
  expandedSession: string;
  onToggleSteps: (session: string) => void;
  onInspect: (member: { id: string; session: string }) => void;
  onInvite: () => void;
  onRemove: (agentId: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const regularMembers = () =>
    filterRegularMembers(props.members, {
      captainAgentId: host.captain()?.id,
      agents: host.agents(),
    });
  /** Sessions asked to compact whose host has not said so yet: one press, one compaction. */
  const asked = signal<Record<string, boolean>>({});
  /** Sessions whose external runtime process is being released right now. */
  const releasing = signal<Record<string, boolean>>({});
  function compact(session: string, name: string) {
    if (untracked(asked)[session] || untracked(releasing)[session]) return;
    asked.update((all) => ({ ...all, [session]: true }));
    void host
      .call<CompactResult>(
        "sessions",
        "compact",
        { session },
        { timeoutMs: COMPACT_TIMEOUT_MS },
      )
      .then((result) => showToast(compactNote(result, name, session)))
      .catch((problem: unknown) =>
        showToast({
          title: uiText("compactFailed", { name }),
          body: problemText(problem),
          tone: "red",
        }),
      )
      .finally(() => asked.update(({ [session]: _done, ...rest }) => rest));
  }
  async function release(agentId: string, sessionId: string, name: string) {
    const conversationId = props.info?.id;
    if (!conversationId || untracked(releasing)[sessionId]) return;
    releasing.update((all) => ({ ...all, [sessionId]: true }));
    try {
      const result = await host.action(() =>
        host.call<ConversationResults["releaseSession"]>(
          "conversations",
          "releaseSession",
          { conversationId, agentId, sessionId },
        ),
      );
      if (result) {
        showToast({
          title: uiText(
            result.released ? "agentProcessReleased" : "agentProcessNotRunning",
            { name },
          ),
          tone: result.released ? "green" : "blue",
        });
      }
    } finally {
      releasing.update(({ [sessionId]: _done, ...rest }) => rest);
    }
  }
  /** What became of a compaction someone asked for, as a toast. */
  function compactNote(result: CompactResult, name: string, session: string) {
    if (result.compacted)
      return { title: uiText("compactDone", { name }), tone: "green" as const };
    const runtime = result.runtime;
    const failed = (reason?: string) => ({
      title: uiText("compactFailed", { name }),
      ...(reason ? { body: reason } : {}),
      tone: "red" as const,
    });
    switch (runtime?.outcome) {
      case "busy":
        return {
          title: uiText("compactBusy", { name }),
          tone: "warning" as const,
        };
      case "unsupported":
        return {
          title: uiText("compactUnsupportedBody", { runtime: runtime.runtime }),
          tone: "warning" as const,
        };
      case "aborted":
        return { title: uiText("compactStopped"), tone: "warning" as const };
      case "unconfirmed":
        return {
          title: uiText("compactUnconfirmed", { runtime: runtime.runtime }),
          tone: "warning" as const,
        };
      case "failed":
        return failed(runtime.reason);
      case "empty":
        return { title: uiText("compactNothing"), tone: "blue" as const };
    }
    // eta's own: the session says whether the summary failed or there was nothing to fold.
    const last = host.section<SessionCompaction>(
      `sessions.${session}`,
      "compaction",
    )?.last;
    return last?.status === "failed"
      ? failed(last.error)
      : { title: uiText("compactNothing"), tone: "blue" as const };
  }
  return (
    <>
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          height: sizes.sectionHeader,
          paddingHorizontal: space[12],
          borderBottomWidth: 1,
          borderColor: c().border,
        }}
      >
        <Label variant="small" tone="muted">
          {uiText(
            regularMembers().length === 1
              ? "oneConversationMember"
              : "conversationMembers",
            {
              count: regularMembers().length,
            },
          )}
        </Label>
        <If when={props.group}>
          <Button
            label={uiText("invite2")}
            tone="ghost"
            labelTone="muted"
            disabled={props.info?.archived}
            onPress={props.onInvite}
          />
        </If>
      </View>
      <If when={!regularMembers().length}>
        <EmptyState
          size="row"
          status="empty"
          loading={null}
          error={null}
          empty={{
            title: uiText("noMembersYet"),
            actions:
              props.group && !props.info?.archived
                ? [{ label: uiText("invite2"), onPress: props.onInvite }]
                : undefined,
          }}
          style={{
            paddingHorizontal: space[12],
            borderBottomWidth: 1,
            borderColor: c().border,
          }}
        />
      </If>
      <Each of={regularMembers()} key={(entry) => entry.agentId}>
        {(entry) => {
          const compaction = useCompaction(() => entry().sessionId);
          const compacting = () =>
            Boolean(compaction()?.active) ||
            asked()[entry().sessionId ?? ""] === true;
          const isReleasing = () =>
            releasing()[entry().sessionId ?? ""] === true;
          const canRelease = () => {
            const rt = host.agent(entry().agentId)?.runtime;
            return (
              Boolean(props.info?.id) &&
              rt !== undefined &&
              isExternalRuntime(rt) &&
              host.can("conversations.releaseSession")
            );
          };
          const name = () =>
            host.agent(entry().agentId)?.name ?? uiText("agent");
          return (
            <View style={{ borderBottomWidth: 1, borderColor: c().border }}>
              <View
                style={{
                  ...row,
                  paddingVertical: space[8],
                  paddingHorizontal: space[12],
                  gap: space[8],
                }}
              >
                <MemberFace
                  agentId={entry().agentId}
                  session={entry().sessionId}
                  compacting={compacting()}
                  state={memberFaceState(entry().status, compacting())}
                />
                <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                  <View style={{ ...row, gap: space[4], minWidth: 0 }}>
                    <Label lines={1} style={{ flexShrink: 1, minWidth: 0 }}>
                      {host.agent(entry().agentId)?.name ?? uiText("agent")}
                    </Label>
                    <StatusDot
                      color={
                        activeReply(entry().status) || compacting()
                          ? c().blue
                          : c().muted
                      }
                      opacity={
                        activeReply(entry().status) || compacting() ? 1 : 0.4
                      }
                    />
                    <Label
                      variant="caption"
                      tone="muted"
                      lines={1}
                      style={{ flexShrink: 1, minWidth: 0 }}
                    >
                      {memberStatus(entry().status, compacting())}
                    </Label>
                    <If when={entry().pending}>
                      {(pending) => (
                        <Badge
                          label={uiText("memberBackground", {
                            count: pending().background,
                          })}
                          tone="blue"
                          variant="outline"
                          size="caption"
                        />
                      )}
                    </If>
                    <If
                      when={
                        entry().status === "working" && !compacting()
                          ? entry().sessionId
                          : null
                      }
                    >
                      {(session) => <MemberRate session={session()} />}
                    </If>
                  </View>
                  <If
                    when={entry().sessionId}
                    else={
                      <Label variant="caption" tone="muted" lines={1}>
                        {uiText("memberNoConversation")}
                      </Label>
                    }
                  >
                    {(session) => (
                      <MemberStats
                        session={session()}
                        model={host.agent(entry().agentId)?.model}
                        compacting={compacting()}
                      />
                    )}
                  </If>
                </View>
                <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
                  <If when={entry().sessionId}>
                    {(session) => (
                      <>
                        <MemberStepsToggle
                          session={session()}
                          open={props.expandedSession === session()}
                          onToggle={() => props.onToggleSteps(session())}
                        />
                        <Button
                          label={uiText("inspectRun")}
                          onPress={() =>
                            props.onInspect({
                              id: entry().agentId,
                              session: session(),
                            })
                          }
                        />
                      </>
                    )}
                  </If>
                  <ActionMenu
                    label={uiText("memberActions", {
                      name:
                        host.agent(entry().agentId)?.name ?? uiText("agent"),
                    })}
                    triggerStyle={{
                      minWidth: icon.md,
                      width: icon.md,
                      height: space[24],
                      paddingHorizontal: 0,
                    }}
                  >
                    <If when={props.group && props.info}>
                      <ActionItem
                        label={uiText("makeSteward")}
                        disabled={
                          props.info?.stewardId === entry().agentId ||
                          props.info?.archived
                        }
                        onSelect={() =>
                          void host.action(() =>
                            host.call("conversations", "setSteward", {
                              conversationId: props.info!.id,
                              agentId: entry().agentId,
                            }),
                          )
                        }
                      />
                      <ActionItem
                        label={uiText("removeMember")}
                        disabled={
                          props.members.length <= 1 || props.info?.archived
                        }
                        onSelect={() => props.onRemove(entry().agentId)}
                      />
                    </If>
                    <If when={entry().sessionId}>
                      {(session) => (
                        <>
                          <ActionItem
                            label={uiText("inspectRun")}
                            onSelect={() =>
                              props.onInspect({
                                id: entry().agentId,
                                session: session(),
                              })
                            }
                          />
                          <ActionItem
                            label={
                              compacting()
                                ? uiText("compactingContext")
                                : uiText("compactContext")
                            }
                            detail={
                              compacting()
                                ? undefined
                                : compaction()?.manual.supported === false
                                  ? uiText("compactUnsupported")
                                  : activeReply(entry().status)
                                    ? uiText("compactWhenIdle")
                                    : undefined
                            }
                            disabled={
                              compacting() ||
                              isReleasing() ||
                              compaction()?.manual.supported === false ||
                              activeReply(entry().status)
                            }
                            onSelect={() => compact(session(), name())}
                          />
                          <If when={canRelease()}>
                            <ActionItem
                              label={uiText("restartAgentProcess")}
                              detail={
                                !isReleasing() && activeReply(entry().status)
                                  ? uiText("compactWhenIdle")
                                  : undefined
                              }
                              disabled={
                                isReleasing() ||
                                compacting() ||
                                activeReply(entry().status)
                              }
                              onSelect={() =>
                                void release(entry().agentId, session(), name())
                              }
                            />
                          </If>
                        </>
                      )}
                    </If>
                  </ActionMenu>
                </View>
              </View>
              <If
                when={
                  entry().sessionId &&
                  props.expandedSession === entry().sessionId
                }
              >
                <MemberStepsLedger session={entry().sessionId!} />
              </If>
            </View>
          );
        }}
      </Each>
      <If when={props.info?.id}>
        {(id) => (
          <SocialAccounts
            conversationId={id()}
            captain={props.info?.kind === "captain"}
          />
        )}
      </If>
    </>
  );
}

/**
 * A member's face in a fixed slot, the ring's size, ringed by how full its context is. A member with no
 * session yet has nothing to measure, so it is the face alone, in the same slot.
 */
function MemberFace(props: {
  agentId: string;
  session: string | null;
  compacting: boolean;
  state: LifecycleStateId;
}) {
  const usage = useContextUsage(() => props.session ?? undefined);
  return (
    <If
      when={props.session}
      else={
        <View
          style={{
            width: avatar.xl,
            height: avatar.xl,
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          <AgentFace id={props.agentId} size={avatar.md} state={props.state} />
        </View>
      }
    >
      <ContextRing usage={usage} size={avatar.xl} compacting={props.compacting}>
        <AgentFace id={props.agentId} size={avatar.md} state={props.state} />
      </ContextRing>
    </If>
  );
}

/**
 * How fast a working member's model writes: the estimate of the generation in flight, else the
 * last generation's measured rate. Rendered in tabular monospace so live streaming updates stay
 * legible without lagging behind or causing layout churn.
 */
function MemberRate(props: { session: string }) {
  const host = useHost();
  const c = colors();
  const rate = () =>
    host.section<GenerationRate | null>(`sessions.${props.session}`, "rate");
  return (
    <If when={rate()}>
      {(current) => {
        const estimate = () => current().basis === "estimate";
        const value = () => Math.round(current().tokensPerSec);
        // The unit around the number, as the message places it.
        const [before, after] = uiText("memberRate", { rate: "\u0000" }).split(
          "\u0000",
        );
        return (
          <View
            testID={`rate:${props.session}`}
            accessibilityLabel={uiText(
              estimate() ? "memberRateAbout" : "memberRate",
              { rate: String(value()) },
            )}
            tooltip={hint(
              uiText(estimate() ? "memberRateEstimate" : "memberRateMeasured"),
              c,
            )}
            style={{ ...row, gap: space[4], flexShrink: 0 }}
          >
            <Label variant="caption" tone="muted">
              ·
            </Label>
            <View accessibilityElementsHidden style={{ ...row, flexShrink: 0 }}>
              <If when={estimate()}>
                <Label variant="caption" tone="muted" mono>
                  ≈
                </Label>
              </If>
              <If when={before}>
                <Label variant="caption" tone="muted" mono>
                  {before}
                </Label>
              </If>
              <Label variant="caption" tone="muted" mono>
                {String(value())}
              </Label>
              <Label variant="caption" tone="muted" mono>
                {after}
              </Label>
            </View>
          </View>
        );
      }}
    </If>
  );
}

/**
 * What one member's session holds and has spent, on one line: how full the context is, then the
 * tokens and the tool count. The model is a name, not a count, and the one field that can run
 * longer than the row, so it is the line's tooltip (as in the web sidebar's inline stats).
 */
function MemberStats(props: {
  session: string;
  model?: string | null;
  /** While it compacts the host has no reading to give: the status says why, not "N/A". */
  compacting?: boolean;
}) {
  const host = useHost();
  const c = colors();
  const target = () => `sessions.${props.session}`;
  const reading = useContextUsage(() => props.session);
  const context = () => (props.compacting ? undefined : reading());
  const spend = (key: keyof MemberSpend) =>
    displaySpend(
      host.section<MemberSpend>(target(), "spend")?.[key],
      formatLocale(),
    );
  const tools = () => host.section<unknown[]>(target(), "tools");
  const model = () =>
    host.section<{ id: string }>(target(), "model")?.id ??
    props.model ??
    uiText("defaultModel");
  const spent = () =>
    `${uiText("memberUsage", {
      input: spend("input"),
      output: spend("output"),
      cache: spend("cache"),
    })} · ${uiText("memberTools", {
      count: tools() ? String(tools()!.length) : "—",
    })}`;
  return (
    <View tooltip={hint(model(), c)} style={{ ...row, minWidth: 0 }}>
      <If when={context()}>
        {(current) => (
          <Label variant="caption" style={{ flexShrink: 0 }}>
            {current().label}
          </Label>
        )}
      </If>
      <Label variant="caption" tone="muted" lines={1} style={{ flex: 1 }}>
        {context() ? ` · ${spent()}` : spent()}
      </Label>
    </View>
  );
}
