import type {
  BriefView,
  RoutineInfo,
  RoutinesStatus,
  RoutineSummary,
  RunListing,
  RunView,
} from "@eta/client-contracts";
import type { Layout } from "../../components";
import type { StarterRecipe } from "../../shared/routines/recipes";
import type { RunDayBucketKey } from "../../shared/routines/spine";
import { effect, signal, View, windowSize } from "nsh";
import { captainApi } from "../../api/domains/captain";
import { routinesApi } from "../../api/domains/routines";
import { useSubmit } from "../../api/use-submit";
import {
  ActionItem,
  ActionMenu,
  Button,
  ChromeText,
  colors,
  DetailSkeleton,
  focusRing,
  grow,
  Icon,
  Label,
  ListSkeleton,
  row,
  sizes,
  SmoothScroll,
} from "../../components";
import { EmptyState } from "../../components/empty-state";
import { settled } from "../../components/pending";
import { dotSize } from "../../components/status-dot";
import { showToast } from "../../components/toast";
import { ToggleSwitch } from "../../components/toggle-switch";
import {
  border,
  control,
  icon,
  opacity,
  space,
  weight,
} from "../../components/tokens";
import { uiText } from "../../i18n";
import { follow, useHost } from "../../services/host";
import { useLoadState } from "../../services/load-status";
import { registerBackLayer } from "../../shared/back-layer";
import {
  formatRunDuration,
  formatRunStamp,
  routineIsRunning,
  runHeadline,
} from "../../shared/routines/automations";
import {
  dayBucketLabel,
  dayBucketOf,
  runDotToneOf,
} from "../../shared/routines/spine";
import { Segmented } from "../../ui";
import { DeleteRoutine } from "./delete-routine";
import { RoutineEditor } from "./editor";
import { RoutineRow } from "./list-row";
import { MonoKubaiIcon, RoutineStatusDot } from "./mono-kubai-icon";
import { PendingReports } from "./pending-reports";
import { RoutineDetail } from "./routine-detail";
import { StarterRecipes } from "./starter-recipes";

type ListTab = "rules" | "runs";
type DocTab = "report" | "config";
type RunsFilter = "all" | "failed" | "running" | "skipped";

// design-value: Prototype v5 hides breadcrumb title and toggle label below 768px
const compactHeaderWidth = 768;
// design-value: Prototype v5 .list-wrap max-width is 760px
const listMaxWidth = 760;
const captainChipWidth = 160;
const feedRowMinHeight = 44;
const feedRoutineNameWidth = 168;

interface FeedItem {
  routine: RoutineSummary;
  run: RunListing;
}

export function Routines(props: {
  layout: Layout;
  initialId?: string;
  /** The run of `initialId` to open on arrival. */
  initialRun?: string;
  onCaptain: () => void;
  onPlugins?: () => void;
  onPluginSettings?: () => void;
  onBack?: () => void;
}) {
  const host = useHost();
  const c = colors();

  const selected = signal(props.initialId ?? "");
  const selectedRunId = signal(props.initialRun ?? "");
  const editing = signal<"new" | "edit" | null>(null);
  const initialRecipe = signal<StarterRecipe | null>(null);
  const listTab = signal<ListTab>("rules");
  const runsFilter = signal<RunsFilter>("all");
  const drawer = signal(false);
  const deleting = signal<RoutineInfo | null>(null);
  const feedback = signal("");
  const setEnabled = useSubmit(routinesApi.mutations.setEnabled, {
    errorPolicy: "inline",
    lock: "open",
  });
  const run = useSubmit(routinesApi.mutations.run, { errorPolicy: "banner" });
  const cancelRun = useSubmit(routinesApi.mutations.cancelRun, {
    errorPolicy: "banner",
  });
  const sendNote = useSubmit(routinesApi.mutations.feedback, {
    errorPolicy: "banner",
  });
  const turnCaptainOn = useSubmit(captainApi.mutations.setSetting, {
    errorPolicy: "banner",
  });

  const list = () => host.list<RoutineSummary>("routines");
  follow(() => "routines");
  const target = () => (selected() ? `routines.${selected()}` : undefined);
  follow(target);
  const listLoad = useLoadState({ targets: () => ["routines"] });
  const detailLoad = useLoadState({ targets: () => [target()] });

  const briefs = () => host.list<BriefView>(target() ?? "", "briefs");
  const runs = () => host.list<RunView>(target() ?? "", "runs");
  const status = () => host.section<RoutinesStatus>("routines", "status");
  const listed = () => list().some((item) => item.id === selected());
  const selectedSummary = () => list().find((item) => item.id === selected());

  const seen = signal(props.initialId ?? "");
  let lastInitialId = props.initialId ?? "";
  let lastInitialRun = props.initialRun ?? "";
  effect(() => {
    const nextId = props.initialId ?? "";
    const nextRun = props.initialRun ?? "";
    if (nextId !== lastInitialId || nextRun !== lastInitialRun) {
      lastInitialId = nextId;
      lastInitialRun = nextRun;
      if (nextId) {
        selected.set(nextId);
        selectedRunId.set(nextRun);
        editing.set(null);
        listTab.set("rules");
      }
    }
  });
  effect(() => {
    if (selected() && listed()) seen.set(selected());
  });
  const gone = () =>
    Boolean(
      selected() &&
        seen() === selected() &&
        host.state().targets.routines &&
        !listed() &&
        deleting()?.id !== selected(),
    );

  const canDelete = () => host.can("routines.delete");
  const canCreate = () =>
    host.can("routines.create") || host.state().ops.length === 0;
  const info = () =>
    gone() ? undefined : host.section<RoutineInfo>(target() ?? "", "info");
  const detailSettled = settled(() => !selected() || Boolean(info()) || gone());

  const paused = () => Boolean(status() && !status()?.captainOn);
  const phone = () => props.layout === "phone";
  const tablet = () => props.layout === "tablet";
  const compactDocHeader = () =>
    phone() || windowSize().width < compactHeaderWidth;
  const attention = () =>
    list().some((item) => item.unseenReports || item.unseenFailures);

  const isRoutineRunning = () => {
    if (run.pending()) return true;
    const summary = selectedSummary();
    if (summary && routineIsRunning(summary)) return true;
    return runs().some((run) => run.status === "running");
  };

  const canRun = () => Boolean(status()?.captainOn) && !isRoutineRunning();
  const inDetail = () => Boolean(selected() && editing() !== "new");
  const docTab = (): DocTab => (editing() === "edit" ? "config" : "report");

  function applyToggle(routineId: string, enabled: boolean) {
    void setEnabled.run(
      { routineId, enabled },
      {
        onError: (problem) =>
          showToast({
            title: uiText("saveFailed"),
            body: problem instanceof Error ? problem.message : String(problem),
            tone: "red",
            action: {
              label: uiText("retry"),
              onPress: () => applyToggle(routineId, enabled),
            },
          }),
      },
    );
  }

  function toggle(item: RoutineInfo) {
    applyToggle(item.id, !item.enabled);
  }

  function select(id: string, runId = "") {
    selected.set(id);
    selectedRunId.set(runId);
    editing.set(null);
    initialRecipe.set(null);
    feedback.set("");
    if (id) {
      void host.action(() => host.call("routines", "seen", { routineId: id }));
    }
  }

  function openNew(recipe: StarterRecipe | null = null) {
    initialRecipe.set(recipe);
    editing.set("new");
  }

  registerBackLayer({
    enabled: () => Boolean(editing() || selected() || props.onBack),
    onBack: () => {
      if (editing() === "edit") editing.set(null);
      else if (editing() === "new") {
        initialRecipe.set(null);
        editing.set(null);
      } else if (selected()) select("");
      else props.onBack?.();
    },
  });

  function runNow(routineId: string) {
    if (!canRun()) return;
    void run.run(
      { routineId },
      {
        onSuccess: (result) => {
          if (!result?.run?.id) return;
          selectedRunId.set(result.run.id);
          editing.set(null);
        },
      },
    );
  }

  function cancelActiveRun(routineId: string) {
    const active =
      runs().find((item) => item.status === "running") ??
      selectedSummary()?.runs.find((item) => item.status === "running");
    void cancelRun.run({
      routineId,
      ...(active ? { runId: active.id } : {}),
    });
  }

  function sendFeedback(routineId: string, runId: string) {
    if (!feedback().trim()) return;
    void sendNote.run(
      { routineId, runId, text: feedback().trim() },
      { onSuccess: () => feedback.set("") },
    );
  }

  const runsFeedGroups = () => {
    const items: FeedItem[] = [];
    const filter = runsFilter();
    for (const routine of list()) {
      for (const run of routine.runs) {
        if (filter !== "all" && run.status !== filter) continue;
        items.push({ routine, run });
      }
    }
    items.sort((a, b) => b.run.startedAt - a.run.startedAt);
    const now = Date.now();
    const buckets: Record<RunDayBucketKey, FeedItem[]> = {
      today: [],
      yesterday: [],
      earlier: [],
    };
    for (const entry of items) {
      buckets[dayBucketOf(entry.run.startedAt, now)].push(entry);
    }
    const order: RunDayBucketKey[] = ["today", "yesterday", "earlier"];
    return order
      .filter((key) => buckets[key].length > 0)
      .map((key) => ({
        key,
        label: dayBucketLabel(key),
        items: buckets[key],
      }));
  };

  const turnOn = () =>
    status()?.reason === "supervisor_off" && host.can("captain.setSetting");

  const pauseBanner = () => (
    <If when={paused()}>
      <View
        style={{
          ...(props.layout === "desktop"
            ? { ...row, gap: space[12] }
            : { gap: space[8] }),
          paddingHorizontal: phone() ? space[12] : space[16],
          paddingVertical: space[8],
          marginHorizontal: phone() ? space[12] : space[20],
          marginTop: space[12],
          borderWidth: border.hair,
          borderColor: c().warningLine,
          backgroundColor: c().warningFill,
        }}
      >
        <View style={{ gap: space[2], flex: 1, minWidth: 0 }}>
          <Label weight={weight.strong}>
            {uiText("captainIsOffSoRoutinesAre")}
          </Label>
          <Label variant="small" tone="mutedInk">
            {status()?.reason === "no_model"
              ? uiText("captainHasNoModelChooseOne")
              : status()?.reason === "supervisor_off"
                ? uiText("captainSupervisorOff")
                : uiText("turnOnCaptainToResumeRoutines")}
          </Label>
        </View>
        <If when={turnOn()}>
          <Button
            label={uiText("turnCaptainOn")}
            size={phone() ? control.touch : control.md}
            busy={turnCaptainOn.pending()}
            onPress={() =>
              void turnCaptainOn.run({
                key: "supervisorEnabled",
                value: true,
              })
            }
          />
        </If>
      </View>
    </If>
  );

  const renderUnifiedHeader = () => (
    <View
      testID="legacy-routine-header"
      style={{
        ...row,
        flexShrink: 0,
        height: sizes.header,
        paddingHorizontal: compactDocHeader() ? space[8] : space[16],
        gap: compactDocHeader() ? space[4] : space[8],
        borderBottomWidth: border.hair,
        borderColor: c().border,
        backgroundColor: c().surface,
        justifyContent: "space-between",
      }}
    >
      <If
        when={inDetail() || editing() === "new"}
        else={
          /* List Mode Header */
          <>
            <View style={{ ...row, gap: space[12], minWidth: 0 }}>
              <If when={props.onBack}>
                <View
                  role="button"
                  accessibilityLabel={uiText("back")}
                  onPress={() => props.onBack?.()}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    width: control.md,
                    height: control.md,
                    justifyContent: "center",
                    cursor: "pointer",
                  }}
                >
                  <MonoKubaiIcon name="back" size={icon.md} tone="ink" />
                </View>
              </If>
              <Segmented<ListTab>
                value={listTab()}
                height={control.sm}
                paddingHorizontal={space[8]}
                options={[
                  { value: "rules", label: uiText("autoTabRules") },
                  { value: "runs", label: uiText("autoTabRuns") },
                ]}
                onChange={listTab.set}
              />
            </View>
            <View
              style={{
                ...row,
                gap: compactDocHeader() ? space[4] : space[8],
                flexShrink: 0,
              }}
            >
              <If when={tablet()}>
                <View
                  role="button"
                  accessibilityLabel="Captain"
                  onPress={props.onCaptain}
                  hoverStyle={{ backgroundColor: c().selected }}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    maxWidth: captainChipWidth,
                    height: control.sm,
                    gap: space[4],
                    paddingHorizontal: space[8],
                    borderWidth: border.hair,
                    borderColor: c().border,
                    cursor: "pointer",
                  }}
                >
                  <ChromeText>
                    <Icon name="folder" size={icon.sm} tone="muted" />
                    <Label variant="small" tone="muted" lines={1}>
                      Captain
                    </Label>
                  </ChromeText>
                </View>
                <View style={{ flexShrink: 0 }}>
                  <Button
                    label={uiText("panel")}
                    icon="sidebar"
                    iconSize={icon.md}
                    labelVariant="caption"
                    onPress={() => drawer.set(true)}
                  />
                  <If when={attention()}>
                    <View
                      style={{
                        position: "absolute",
                        top: -space[4],
                        right: -space[4],
                        width: dotSize,
                        height: dotSize,
                        backgroundColor: c().blue,
                      }}
                    />
                  </If>
                </View>
              </If>
              <If when={!phone() || canCreate()}>
                <Button
                  label={uiText("newRoutine")}
                  icon="plus"
                  tone="primary"
                  size={control.sm}
                  onPress={() => openNew(null)}
                />
              </If>
            </View>
          </>
        }
      >
        {/* Detail / Create Mode Header */}
        <View style={{ ...row, gap: space[4], flex: 1, minWidth: 0 }}>
          <View
            testID="legacy-routine-breadcrumb-back"
            role="button"
            accessibilityLabel={uiText("backToRoutines")}
            onPress={() => {
              if (editing() === "new") {
                initialRecipe.set(null);
                editing.set(null);
              } else {
                select("");
              }
            }}
            hoverStyle={{ backgroundColor: c().selected }}
            focusVisibleStyle={focusRing(c(), "inset")}
            style={{
              ...row,
              height: control.sm,
              ...(compactDocHeader() && inDetail()
                ? { width: control.sm, justifyContent: "center" }
                : { paddingHorizontal: space[4], gap: space[4] }),
              flexShrink: 0,
              cursor: "pointer",
            }}
          >
            <ChromeText>
              <MonoKubaiIcon name="back" size={icon.sm} tone="mutedInk" />
              <If when={!(compactDocHeader() && inDetail())}>
                <Label variant="small" tone="mutedInk">
                  {uiText("routines2")}
                </Label>
              </If>
            </ChromeText>
          </View>
          <If when={!compactDocHeader()}>
            <Label variant="small" tone="faint">
              /
            </Label>
            <Label
              variant="body"
              weight={weight.strong}
              lines={1}
              style={{ flexShrink: 1, minWidth: 0 }}
            >
              {editing() === "new"
                ? uiText("newRoutine")
                : (info()?.name ?? selectedSummary()?.name ?? "")}
            </Label>
          </If>
        </View>

        <If when={inDetail() ? info() : undefined}>
          {(currentInfo) => (
            <View
              style={{
                ...row,
                gap: compactDocHeader() ? space[4] : space[8],
                flexShrink: 0,
              }}
            >
              <View style={{ ...row, gap: space[4] }}>
                <ToggleSwitch
                  label={
                    currentInfo().enabled ? uiText("pause") : uiText("resume")
                  }
                  checked={currentInfo().enabled}
                  compact
                  onChange={() => toggle(currentInfo())}
                />
                <If when={!compactDocHeader()}>
                  <Label variant="caption" tone="muted">
                    {currentInfo().enabled
                      ? uiText("autoActiveSwitch")
                      : uiText("paused")}
                  </Label>
                </If>
              </View>

              <If
                when={isRoutineRunning()}
                else={
                  <View
                    testID="legacy-routine-run-btn"
                    role="button"
                    accessibilityLabel={uiText("autoRunNow")}
                    accessibilityState={{ disabled: !canRun() }}
                    onPress={() => {
                      if (canRun()) runNow(currentInfo().id);
                    }}
                    hoverStyle={
                      canRun() ? { backgroundColor: c().selected } : undefined
                    }
                    focusVisibleStyle={focusRing(c(), "inset")}
                    style={{
                      ...row,
                      height: control.sm,
                      paddingHorizontal: space[8],
                      gap: space[4],
                      borderWidth: border.hair,
                      borderColor: c().strong,
                      backgroundColor: c().canvas,
                      opacity: canRun() ? 1 : opacity.disabled,
                      cursor: canRun() ? "pointer" : "default",
                    }}
                  >
                    <ChromeText>
                      <MonoKubaiIcon name="play" size={icon.sm} tone="ink" />
                      <Label variant="caption" tone="ink">
                        {uiText("autoRunNow")}
                      </Label>
                    </ChromeText>
                  </View>
                }
              >
                <View
                  testID="legacy-routine-stop-btn"
                  role="button"
                  accessibilityLabel={uiText("autoStopRun")}
                  accessibilityState={{ disabled: cancelRun.pending() }}
                  onPress={() => cancelActiveRun(currentInfo().id)}
                  hoverStyle={{ backgroundColor: c().selected }}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    height: control.sm,
                    paddingHorizontal: space[8],
                    gap: space[4],
                    borderWidth: border.hair,
                    borderColor: c().strong,
                    backgroundColor: c().canvas,
                    opacity: cancelRun.pending() ? opacity.disabled : 1,
                    cursor: cancelRun.pending() ? "default" : "pointer",
                  }}
                >
                  <ChromeText>
                    <MonoKubaiIcon name="stop" size={icon.sm} tone="ink" />
                    <Label variant="caption" tone="ink">
                      {uiText("autoStopRun")}
                    </Label>
                  </ChromeText>
                </View>
              </If>

              <View
                role="tablist"
                style={{
                  ...row,
                  height: control.sm,
                  borderWidth: border.hair,
                  borderColor: c().border,
                  backgroundColor: c().canvas,
                }}
              >
                {(
                  [
                    { value: "report", label: uiText("autoTabReport") },
                    { value: "config", label: uiText("autoTabConfig") },
                  ] as const
                ).map((tab) => {
                  const active = () => docTab() === tab.value;
                  return (
                    <View
                      testID={`legacy-routine-tab-${tab.value}`}
                      role="tab"
                      accessibilityLabel={tab.label}
                      accessibilityState={{ selected: active() }}
                      onPress={() =>
                        editing.set(tab.value === "config" ? "edit" : null)
                      }
                      hoverStyle={
                        active() ? undefined : { backgroundColor: c().selected }
                      }
                      focusVisibleStyle={focusRing(c(), "inset")}
                      style={{
                        ...row,
                        paddingHorizontal: space[8],
                        backgroundColor: active() ? c().button : "transparent",
                        cursor: "pointer",
                      }}
                    >
                      <ChromeText>
                        <Label
                          variant="small"
                          tone={active() ? "buttonInk" : "muted"}
                          weight={active() ? weight.strong : weight.regular}
                        >
                          {tab.label}
                        </Label>
                      </ChromeText>
                    </View>
                  );
                })}
              </View>

              <ActionMenu
                label={uiText("routineActions")}
                iconSize={icon.md}
                triggerStyle={{
                  minWidth: control.sm,
                  width: control.sm,
                  height: control.sm,
                  paddingHorizontal: 0,
                }}
              >
                <ActionItem
                  label={
                    currentInfo().enabled ? uiText("pause") : uiText("resume")
                  }
                  onSelect={() => toggle(currentInfo())}
                />
                <ActionItem
                  label={uiText("edit")}
                  onSelect={() => editing.set("edit")}
                />
                <ActionItem
                  label={uiText("deleteRoutineMenu")}
                  tone="red"
                  disabled={!canDelete()}
                  onSelect={() => deleting.set(currentInfo())}
                />
              </ActionMenu>
            </View>
          )}
        </If>
      </If>
    </View>
  );

  const renderListBody = () => (
    <SmoothScroll style={grow} scrollbar={false}>
      <View
        style={{
          width: "100%",
          maxWidth: listMaxWidth,
          alignSelf: "center",
          paddingVertical: space[24],
          paddingHorizontal: phone() ? space[16] : space[24],
          gap: space[16],
        }}
      >
        <If
          when={listTab() === "runs"}
          else={
            <If
              when={list().length > 0}
              else={
                <If
                  when={listLoad.shown() === "empty"}
                  else={
                    <EmptyState
                      size="page"
                      status={listLoad.shown()}
                      loading={
                        <ListSkeleton label={uiText("loadingRoutines")} />
                      }
                      error={{
                        title: uiText("routinesDidNotLoad"),
                        description: listLoad.why(),
                        retry: listLoad.retry,
                        retrying: listLoad.retrying(),
                      }}
                      empty={{
                        art: "routines",
                        title: uiText("noRoutinesYet"),
                        description: uiText("emptyRoutineHelp"),
                      }}
                    />
                  }
                >
                  <StarterRecipes
                    variant="empty"
                    phone={phone()}
                    onSelectRecipe={(recipe) => openNew(recipe)}
                    onCreateCustom={
                      canCreate() ? () => openNew(null) : undefined
                    }
                  />
                </If>
              }
            >
              <View
                style={{
                  borderTopWidth: border.hair,
                  borderColor: c().border,
                }}
              >
                <Each of={list()} key={(item) => item.id}>
                  {(item) => (
                    <RoutineRow
                      item={item()}
                      paused={paused()}
                      phone={phone()}
                      onOpen={() => select(item().id)}
                    />
                  )}
                </Each>
              </View>
            </If>
          }
        >
          {/* Cross-routine Runs feed */}
          <View style={{ gap: space[16] }}>
            <View style={{ alignItems: "flex-start" }}>
              <Segmented<RunsFilter>
                value={runsFilter()}
                height={control.sm}
                paddingHorizontal={space[8]}
                options={[
                  { value: "all", label: uiText("autoRunsFilterAll") },
                  { value: "failed", label: uiText("autoRunsFilterFailed") },
                  { value: "running", label: uiText("autoRunsFilterRunning") },
                  { value: "skipped", label: uiText("autoRunsFilterSkipped") },
                ]}
                onChange={runsFilter.set}
              />
            </View>
            <If
              when={runsFeedGroups().length > 0}
              else={
                <View
                  style={{
                    paddingVertical: space[24],
                    paddingHorizontal: space[16],
                    borderWidth: border.hair,
                    borderColor: c().border,
                    backgroundColor: c().surface,
                    gap: space[4],
                  }}
                >
                  <Label variant="small" weight={weight.strong}>
                    {uiText("autoRunsEmptyTitle")}
                  </Label>
                  <Label variant="small" tone="muted">
                    {uiText("autoRunsEmptyBody")}
                  </Label>
                </View>
              }
            >
              <View style={{ gap: space[20] }}>
                <Each of={runsFeedGroups()} key={(group) => group.key}>
                  {(group) => (
                    <View style={{ gap: space[4] }}>
                      <Label
                        variant="caption"
                        tone="faint"
                        weight={weight.strong}
                      >
                        {group().label}
                      </Label>
                      <View
                        style={{
                          borderTopWidth: border.hair,
                          borderColor: c().border,
                        }}
                      >
                        <Each
                          of={group().items}
                          key={(entry) => `${entry.routine.id}:${entry.run.id}`}
                        >
                          {(entry) => {
                            const dur = () => formatRunDuration(entry().run);
                            return (
                              <View
                                role="button"
                                accessibilityLabel={`${entry().routine.name} ${runHeadline(entry().run)}`}
                                onPress={() =>
                                  select(entry().routine.id, entry().run.id)
                                }
                                hoverStyle={{
                                  backgroundColor: c().selectedSoft,
                                }}
                                focusVisibleStyle={focusRing(c(), "inset")}
                                style={{
                                  ...row,
                                  minHeight: feedRowMinHeight,
                                  paddingHorizontal: space[8],
                                  gap: space[12],
                                  borderBottomWidth: border.hair,
                                  borderColor: c().border,
                                  cursor: "pointer",
                                }}
                              >
                                <ChromeText>
                                  <RoutineStatusDot
                                    tone={runDotToneOf(entry().run)}
                                  />
                                  <If when={!phone()}>
                                    <Label
                                      variant="small"
                                      weight={weight.strong}
                                      lines={1}
                                      style={{
                                        width: feedRoutineNameWidth,
                                        flexShrink: 0,
                                      }}
                                    >
                                      {entry().routine.name}
                                    </Label>
                                  </If>
                                  <Label
                                    variant="small"
                                    tone={
                                      entry().run.status === "failed"
                                        ? "red"
                                        : entry().run.status === "running"
                                          ? "blue"
                                          : "muted"
                                    }
                                    lines={1}
                                    style={{ flex: 1, minWidth: 0 }}
                                  >
                                    {phone()
                                      ? `${entry().routine.name} · ${runHeadline(entry().run)}`
                                      : runHeadline(entry().run)}
                                  </Label>
                                  <Label
                                    variant="caption"
                                    tone="muted"
                                    mono
                                    tabular
                                    lines={1}
                                  >
                                    {[
                                      dur(),
                                      formatRunStamp(entry().run.startedAt),
                                    ]
                                      .filter(Boolean)
                                      .join(" · ")}
                                  </Label>
                                </ChromeText>
                              </View>
                            );
                          }}
                        </Each>
                      </View>
                    </View>
                  )}
                </Each>
              </View>
            </If>
          </View>
        </If>
      </View>
    </SmoothScroll>
  );

  const renderEditorInline = () => (
    <RoutineEditor
      phone={phone()}
      inline
      tablet={tablet()}
      item={editing() === "edit" ? info() : undefined}
      brief={editing() === "edit" ? briefs()[0]?.text : undefined}
      initialRecipe={editing() === "new" ? initialRecipe() : null}
      onPlugins={props.onPlugins}
      onPluginSettings={props.onPluginSettings}
      onClose={() => {
        initialRecipe.set(null);
        editing.set(null);
      }}
      onSave={(id) => {
        initialRecipe.set(null);
        editing.set(null);
        select(id);
      }}
    />
  );

  return (
    <View style={{ ...grow, backgroundColor: c().canvas }}>
      {renderUnifiedHeader()}
      {pauseBanner()}

      <If
        when={editing() === "new"}
        else={
          <If when={selected()} else={renderListBody()}>
            <If
              when={editing() === "edit"}
              else={
                <If
                  when={detailSettled() ? info() : undefined}
                  else={
                    <EmptyState
                      size="page"
                      status={
                        gone()
                          ? "error"
                          : detailLoad.status() === "error"
                            ? "error"
                            : "loading"
                      }
                      loading={
                        <DetailSkeleton label={uiText("loadingRoutine")} />
                      }
                      error={
                        gone() || detailLoad.failure() === "missing"
                          ? {
                              art: "routines",
                              tone: "quiet",
                              title: uiText("routineGoneTitle"),
                              description: uiText("routineGoneBody"),
                              actions: [
                                {
                                  label: uiText("backToRoutines"),
                                  icon: "arrowLeft",
                                  onPress: () => select(""),
                                },
                              ],
                            }
                          : {
                              title: uiText("routineDidNotLoad"),
                              description: detailLoad.why(),
                              retry: detailLoad.retry,
                              retrying: detailLoad.retrying(),
                            }
                      }
                      empty={{
                        art: "routines",
                        title: uiText("selectARoutine"),
                        description: uiText("selectOneOnTheLeftTo"),
                      }}
                    />
                  }
                >
                  {(item) => (
                    <RoutineDetail
                      layout={props.layout}
                      routine={item()}
                      brief={briefs()[0]}
                      firstBrief={briefs().at(-1)}
                      runs={runs()}
                      selectedRunId={selectedRunId()}
                      onSelectRun={(runId) => {
                        selectedRunId.set(runId);
                        feedback.set("");
                      }}
                      canRun={canRun()}
                      starting={run.pending()}
                      feedback={feedback()}
                      sendingFeedback={sendNote.pending()}
                      onFeedback={feedback.set}
                      onSendFeedback={(runId) => sendFeedback(item().id, runId)}
                      onRun={() => runNow(item().id)}
                    />
                  )}
                </If>
              }
            >
              {renderEditorInline()}
            </If>
          </If>
        }
      >
        {renderEditorInline()}
      </If>

      <If when={deleting()}>
        {(item) => (
          <DeleteRoutine
            routine={item()}
            running={isRoutineRunning()}
            phone={phone()}
            onClose={() => deleting.set(null)}
            onDeleted={(id) => {
              if (selected() === id) select("");
              deleting.set(null);
            }}
          />
        )}
      </If>

      <If when={drawer()}>
        <PendingReports
          routines={list()}
          onClose={() => drawer.set(false)}
          onOpen={(routineId, runId) => {
            select(routineId, runId);
            drawer.set(false);
          }}
        />
      </If>
    </View>
  );
}
