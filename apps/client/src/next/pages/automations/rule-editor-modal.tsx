import type {
  BriefView,
  HourlyStep,
  RoutineFields,
  RoutineResults,
  RoutineSchedule,
  RoutineSummary,
  RoutineTriggerMode,
  TriggerCatalogItem,
  TriggerProviderStatus,
} from "@eta/client-contracts";
import type { RoutineTriggerKind } from "../../../shared/routines/automations";
import type { TriggerConfigField } from "../../../shared/routines/trigger-config";
import { HOURLY_STEPS } from "@eta/client-contracts";
import { effect, signal, untracked, View } from "nsh";
import { TimeField as BaseTimeField, Input } from "nsh/base";
import { formatLocale, uiText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import {
  buildRoutineSchedule,
  buildRoutineTriggerPayload,
  composeBriefWithTarget,
  effectiveTriggerModeOf,
  extractTargetGroupFromBrief,
  parseRoutineTriggerKind,
  scheduleValidationError,
  triggerAccountOptions,
  triggerCatalogSources,
  validatePollingInterval,
  validateTriggerSelection,
} from "../../../shared/routines/automations";
import {
  providerLabel,
  timeZones,
  upcomingTimes,
} from "../../../shared/routines/schedule";
import {
  enumSelectionValue,
  initialTriggerConfigState,
  parseTriggerConfigSchema,
  validateTriggerField,
} from "../../../shared/routines/trigger-config";
import { triggerNameText } from "../../../shared/routines/trigger-text";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  isDarkCanvas,
  nextElevation,
  nextMonoFont,
  nextSansFont,
  row,
  textFaces,
  textStyle,
} from "../../../shared/theme";
import {
  avatar,
  border,
  control,
  nextShadow,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  CaptainBloomAvatar,
  KubaiIcon,
  Modal,
  NextSelect,
  NextStatusBanner,
  NextText,
  SegControl,
} from "../../ui";
import { AutoButton, TogglePill } from "./automations-controls";
import { NextWebhookPanel } from "./webhook-panel";

// design-value: concept v73 Rule Create/Edit Modal width is 600px
const ruleModalWidth = 600;
// design-value: concept v73 .form-input height is 34px, padding 0 10px
const formInputHeight = 34;
const formInputPadX = 10;
// design-value: concept v73 .form-textarea min-height for 4 rows
const formTextareaMinHeight = 100;
// design-value: concept v73 .day-pill is 30x28px
const dayPillWidth = 30;
const dayPillHeight = 28;
// design-value: concept v73 cron input width is 140px
const cronInputWidth = 140;
// design-value: timezone & polling selects inside schedule/trigger blocks
const timezoneSelectWidth = 184;
const pollingInputWidth = 96;
const multilineTriggerFieldHeight = 76;
// The segment-edited time field: wide enough for the 12-hour clock's AM/PM segment.
const timeFieldWidth = 124;
// design-value: concept v73 surface-box padding inside modal is 12px 14px
const boxPadY = 12;
const boxPadX = 14;
// design-value: concept v73 surface-box gap inside modal is 10px
const boxGap = 10;

// Monday..Sunday display order matching v73, mapped to cron weekday numbers (0=Sun..6=Sat).
const WEEKDAY_PILLS: readonly { day: number; zh: string; en: string }[] = [
  { day: 1, zh: "一", en: "M" },
  { day: 2, zh: "二", en: "T" },
  { day: 3, zh: "三", en: "W" },
  { day: 4, zh: "四", en: "T" },
  { day: 5, zh: "五", en: "F" },
  { day: 6, zh: "六", en: "S" },
  { day: 0, zh: "日", en: "S" },
];

/**
 * The schedule's time of day, edited a segment at a time like the classic shell's time field:
 * hour and minute (and AM/PM on the 12-hour clock) with the clock glyph at the end.
 */
function NextTimeField(props: {
  accessibilityLabel: string;
  value: string;
  hourCycle: "h12" | "h23";
  testID?: string;
  onChange: (value: string) => void;
}) {
  const c = colors();
  const fonts = Fonts();
  const type = textFaces();
  return (
    <View
      testID={props.testID}
      style={{
        ...row,
        height: control.md,
        width: timeFieldWidth,
        alignItems: "center",
        justifyContent: "space-between",
        gap: space[4],
        paddingHorizontal: space[8],
        borderWidth: border.hair,
        borderColor: c().border,
        borderRadius: radius.lg,
        backgroundColor: c().canvas,
      }}
    >
      <BaseTimeField
        accessibilityLabel={props.accessibilityLabel}
        value={props.value}
        hourCycle={props.hourCycle}
        onChange={({ value }) => props.onChange(value)}
        style={{ ...row }}
        renderSegment={(entry) => (
          <NextText
            variant="small"
            tone="ink"
            tabular
            style={
              entry.segment === "period" ? { marginLeft: space[4] } : undefined
            }
          >
            {entry.label}
          </NextText>
        )}
        separatorStyle={{
          fontFamily: fontFamily(fonts().interface, nextSansFont),
          ...textStyle(type("small")),
          color: c().ink,
        }}
      />
      <KubaiIcon name="routines" sm tone="muted" />
    </View>
  );
}

export function RuleEditorModal(props: {
  routine: RoutineSummary | null;
  onClose: () => void;
  onSaved: (id: string) => void;
  onDeleted: (id: string) => void;
  /** Opens the Plugins page (a trigger provider erroring out). */
  onOpenPlugins?: () => void;
  /** Opens the Plugins settings section (a provider needing a key, rejected or disabled). */
  onOpenPluginSettings?: () => void;
}) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const type = textFaces();
  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  const editing = props.routine;
  const target = () => (editing ? `routines.${editing.id}` : undefined);
  follow(target);

  const briefs = () => host.list<BriefView>(target() ?? "", "briefs");
  const existingSchedule = editing?.schedule ?? null;
  const existingTrigger = editing?.trigger ?? null;

  const name = signal(editing?.name ?? "");
  const brief = signal("");
  const briefDirty = signal(false);
  const targetDirty = signal(false);
  const triggerKind = signal<RoutineTriggerKind>(
    parseRoutineTriggerKind(editing),
  );
  const freq = signal<RoutineSchedule["kind"]>(
    existingSchedule?.kind ?? "daily",
  );
  const time = signal(
    existingSchedule?.kind === "daily" || existingSchedule?.kind === "weekly"
      ? existingSchedule.time
      : "09:00",
  );
  const days = signal<number[]>(
    existingSchedule?.kind === "weekly"
      ? [...existingSchedule.days]
      : [1, 3, 5],
  );
  const every = signal<HourlyStep>(
    existingSchedule?.kind === "hourly" ? existingSchedule.every : 1,
  );
  const cron = signal(
    existingSchedule?.kind === "cron" ? existingSchedule.cron : "0 9 * * *",
  );
  const timezone = signal(
    editing?.timezone ??
      new Intl.DateTimeFormat().resolvedOptions().timeZone ??
      "UTC",
  );
  const targetGroupId = signal<string>("");

  // Event trigger catalog state
  const catalogTriggers = signal<TriggerCatalogItem[]>([]);
  const catalogProviders = signal<TriggerProviderStatus[]>([]);
  const catalogLoading = signal(false);
  const catalogLoaded = signal(false);
  const catalogError = signal("");
  let catalogSeq = 0;

  const triggerProvider = signal(existingTrigger?.provider ?? "");
  const triggerSource = signal(existingTrigger?.source ?? "");
  const triggerSlug = signal(existingTrigger?.trigger ?? "");
  const triggerAccountId = signal<string | null>(
    existingTrigger?.accountId ?? null,
  );
  const triggerMode = signal<RoutineTriggerMode | null>(
    existingTrigger?.mode ?? null,
  );
  const pollingIntervalText = signal(
    existingTrigger?.pollingIntervalMinutes
      ? String(existingTrigger.pollingIntervalMinutes)
      : "",
  );
  const triggerConfig = signal<Record<string, unknown>>(
    existingTrigger?.config ? { ...existingTrigger.config } : {},
  );
  const triggerDrafts = signal<Record<string, string>>({});
  const triggerTouched = signal<Record<string, boolean>>({});
  const triggerConfigEdited = signal(false);

  const busy = signal(false);
  const confirmDelete = signal(false);
  const submitError = signal("");

  const groups = () =>
    host
      .conversations()
      .filter((item) => item.kind === "group" && !item.archived);

  // Hydrate brief and previously selected target group from `routines.<id>` when editing.
  effect(() => {
    const latestBrief = briefs()[0]?.text;
    const groupList = groups();
    if (editing && latestBrief !== undefined && !untracked(briefDirty)) {
      const parsed = extractTargetGroupFromBrief(latestBrief, groupList);
      brief.set(parsed.body);
      if (!untracked(targetDirty)) {
        targetGroupId.set(parsed.groupId);
      }
    }
  });

  const usesSchedule = () => triggerKind() !== "trigger";
  const usesTrigger = () => triggerKind() !== "schedule";

  const selectedCatalogItem = () =>
    catalogTriggers().find(
      (item) =>
        item.provider === triggerProvider() &&
        item.source === triggerSource() &&
        item.trigger === triggerSlug(),
    );

  const triggerFields = () =>
    parseTriggerConfigSchema(
      triggerProvider(),
      triggerSlug(),
      selectedCatalogItem()?.configSchema,
      triggerConfig(),
    );

  const accountOptions = () =>
    triggerAccountOptions(selectedCatalogItem(), triggerAccountId());

  const showAccountPicker = () =>
    (selectedCatalogItem()?.accounts.length ?? 0) > 1 ||
    Boolean(
      triggerAccountId() &&
        !selectedCatalogItem()?.accounts.some(
          (account) => account.id === triggerAccountId(),
        ),
    );

  function selectTriggerItem(item: TriggerCatalogItem) {
    triggerProvider.set(item.provider);
    triggerSource.set(item.source);
    triggerSlug.set(item.trigger);
    triggerAccountId.set(
      item.accounts.length === 1 ? item.accounts[0]!.id : null,
    );
    triggerMode.set(item.modes.length > 0 ? item.modes[0]! : null);
    pollingIntervalText.set("");
    const parsed = parseTriggerConfigSchema(
      item.provider,
      item.trigger,
      item.configSchema,
    );
    const nextState = initialTriggerConfigState(parsed);
    triggerConfig.set(nextState.config);
    triggerDrafts.set(nextState.drafts);
    triggerTouched.set({});
    triggerConfigEdited.set(true);
  }

  function selectSourceKey(provider: string, source: string) {
    triggerProvider.set(provider);
    triggerSource.set(source);
    const matched = catalogTriggers().filter(
      (item) => item.provider === provider && item.source === source,
    );
    if (matched.length > 0) {
      selectTriggerItem(matched[0]!);
    } else {
      triggerSlug.set("");
    }
  }

  async function loadTriggers(refresh = false) {
    const seq = ++catalogSeq;
    catalogLoading.set(true);
    catalogError.set("");
    try {
      const result = await host.call<RoutineResults["triggers"]>(
        "routines",
        "triggers",
        refresh ? { refresh: true } : {},
      );
      if (seq !== catalogSeq) return;
      const items = Array.isArray(result.triggers) ? result.triggers : [];
      catalogTriggers.set(items);
      catalogProviders.set(
        Array.isArray(result.providers) ? result.providers : [],
      );
      catalogLoaded.set(true);

      const matched = items.find(
        (item) =>
          item.provider === untracked(triggerProvider) &&
          item.source === untracked(triggerSource) &&
          item.trigger === untracked(triggerSlug),
      );
      if (matched) {
        const existingCfg = untracked(triggerConfig);
        const existingDrafts = untracked(triggerDrafts);
        const touched = untracked(triggerTouched);
        const fields = parseTriggerConfigSchema(
          matched.provider,
          matched.trigger,
          matched.configSchema,
          existingCfg,
        );
        const reconciled = initialTriggerConfigState(fields, existingCfg);
        const nextDrafts = { ...reconciled.drafts };
        for (const [key, value] of Object.entries(existingDrafts)) {
          if (touched[key] || !Object.hasOwn(nextDrafts, key)) {
            nextDrafts[key] = value;
          }
        }
        triggerConfig.set(reconciled.config);
        triggerDrafts.set(nextDrafts);
        if (!untracked(triggerAccountId) && matched.accounts.length === 1) {
          triggerAccountId.set(matched.accounts[0]!.id);
        }
        if (!untracked(triggerMode) && matched.modes.length > 0) {
          triggerMode.set(matched.modes[0]!);
        }
      } else if (!untracked(triggerProvider) && items.length > 0) {
        selectTriggerItem(items[0]!);
      }
    } catch (error) {
      if (seq !== catalogSeq) return;
      catalogError.set(problemText(error));
    } finally {
      if (seq === catalogSeq) catalogLoading.set(false);
    }
  }

  effect(() => {
    if (!usesTrigger()) return;
    untracked(() => {
      if (!catalogLoaded() && !catalogLoading()) void loadTriggers(false);
    });
  });

  const schedule = () =>
    buildRoutineSchedule({
      kind: freq(),
      time: time(),
      days: days(),
      every: every(),
      cron: cron(),
    });

  const scheduleError = () =>
    usesSchedule()
      ? scheduleValidationError({
          kind: freq(),
          time: time(),
          days: days(),
          cron: cron(),
        })
      : "";

  const nextRunPreview = () => {
    const current = schedule();
    if (!current) return "—";
    if (current.kind === "cron") return current.cron;
    return upcomingTimes(current, timezone(), 2) || "—";
  };

  const effectiveTriggerMode = (): RoutineTriggerMode | null =>
    effectiveTriggerModeOf(triggerMode(), selectedCatalogItem());

  const showPollingInput = () =>
    effectiveTriggerMode() === "poll" ||
    (effectiveTriggerMode() !== "webhook" &&
      pollingIntervalText().trim() !== "");

  const pollingError = () =>
    validatePollingInterval(
      pollingIntervalText(),
      usesTrigger(),
      effectiveTriggerMode(),
    );

  const triggerValid = () =>
    validateTriggerSelection({
      usesTrigger: usesTrigger(),
      provider: triggerProvider(),
      source: triggerSource(),
      triggerSlug: triggerSlug(),
      accountId: triggerAccountId(),
      pollingError: pollingError(),
      selectedItem: selectedCatalogItem(),
      fields: triggerFields(),
      config: triggerConfig(),
      drafts: triggerDrafts(),
    });

  const selectedGroupName = () =>
    groups().find((g) => g.id === targetGroupId())?.name ?? null;

  const isRunning = () =>
    Boolean(editing?.runs.some((run) => run.status === "running"));

  const canSaveOp = () =>
    host.state().ops.length === 0 ||
    host.can(editing ? "routines.update" : "routines.create");

  const valid = () =>
    Boolean(
      canSaveOp() &&
        name().trim() &&
        brief().trim() &&
        timezone().trim() &&
        (!usesSchedule() || schedule()) &&
        triggerValid(),
    );

  function toggleDay(day: number) {
    const current = days();
    if (current.includes(day)) {
      if (current.length > 1) {
        days.set(current.filter((d) => d !== day));
      }
    } else {
      days.set([...current, day]);
    }
  }

  function updateConfigField(key: string, value: unknown) {
    triggerConfigEdited.set(true);
    triggerTouched.set({ ...triggerTouched(), [key]: true });
    const next = { ...triggerConfig() };
    if (value === undefined) delete next[key];
    else next[key] = value;
    triggerConfig.set(next);
  }

  function updateDraftField(key: string, text: string) {
    triggerConfigEdited.set(true);
    triggerTouched.set({ ...triggerTouched(), [key]: true });
    triggerDrafts.set({ ...triggerDrafts(), [key]: text });
  }

  function triggerFieldError(field: TriggerConfigField): string {
    const err = validateTriggerField(
      field,
      triggerConfig(),
      triggerDrafts(),
      triggerProvider(),
    );
    if (!err) return "";
    const emptyRequired =
      err === uiText("triggerFieldEnterValue") ||
      err === uiText("triggerFieldArrayRequired");
    if (emptyRequired && !triggerTouched()[field.key]) return "";
    return err;
  }

  async function save() {
    const selectedSchedule = usesSchedule() ? schedule() : null;
    if ((usesSchedule() && !selectedSchedule) || !valid() || busy()) return;
    busy.set(true);
    submitError.set("");

    const nextTrigger = usesTrigger()
      ? buildRoutineTriggerPayload({
          provider: triggerProvider(),
          source: triggerSource(),
          triggerSlug: triggerSlug(),
          accountId: triggerAccountId(),
          effectiveMode: effectiveTriggerMode(),
          pollingIntervalText: pollingIntervalText(),
          fields: triggerFields(),
          config: triggerConfig(),
          drafts: triggerDrafts(),
          existingTrigger,
          configEdited: triggerConfigEdited(),
        })
      : null;

    const fields: RoutineFields = {
      name: name().trim(),
      brief: composeBriefWithTarget(brief(), selectedGroupName()),
      timezone: timezone().trim(),
      schedule: selectedSchedule ?? null,
      ...(editing
        ? { trigger: nextTrigger }
        : nextTrigger !== null
          ? { trigger: nextTrigger }
          : {}),
    };

    try {
      const result = await host.call<RoutineResults["create"]>(
        "routines",
        editing ? "update" : "create",
        editing ? { ...fields, routineId: editing.id } : fields,
      );
      busy.set(false);
      props.onSaved(result.routine.id);
      props.onClose();
    } catch (error) {
      busy.set(false);
      submitError.set(problemText(error));
    }
  }

  async function remove() {
    if (!editing || busy() || isRunning()) return;
    if (!confirmDelete()) {
      confirmDelete.set(true);
      return;
    }
    busy.set(true);
    submitError.set("");
    try {
      await host.call("routines", "delete", { routineId: editing.id });
      busy.set(false);
      props.onDeleted(editing.id);
      props.onClose();
    } catch (error) {
      busy.set(false);
      submitError.set(problemText(error));
    }
  }

  const triggerSources = () => triggerCatalogSources(catalogTriggers());

  /** Providers that cannot run right now: all of them when the catalog is empty, else the selected one. */
  const providerIssues = () => {
    if (!usesTrigger() || !catalogLoaded() || catalogError()) return [];
    const nonReady = catalogProviders().filter(
      (item) => item.status !== "ready",
    );
    if (catalogTriggers().length === 0) return nonReady;
    if (!triggerProvider()) return [];
    return nonReady.filter((item) => item.provider === triggerProvider());
  };

  const zoneOptions = () =>
    timeZones(timezone()).map((zone) => ({ value: zone, label: zone }));

  const eventsForSource = () =>
    catalogTriggers().filter(
      (item) =>
        item.provider === triggerProvider() && item.source === triggerSource(),
    );

  const inputBaseStyle = () => ({
    color: c().ink,
    placeholderColor: c().faint,
    backgroundColor: c().canvas,
    fontFamily: fontFamily(fonts().interface, nextSansFont),
    ...textStyle(type("small")),
    borderWidth: border.hair,
    borderColor: c().border,
    borderRadius: radius.lg,
  });

  const monoInputStyle = () => ({
    ...inputBaseStyle(),
    fontFamily: fontFamily(fonts().mono, nextMonoFont),
    height: control.md,
    paddingHorizontal: space[8],
  });

  return (
    <Modal
      testID="next-auto-editor-modal"
      title={
        editing ? uiText("autoModalEditTitle") : uiText("autoModalCreateTitle")
      }
      subtitle={uiText("autoModalSubtitle")}
      width={ruleModalWidth}
      onClose={props.onClose}
      footer={
        <>
          <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
            <If
              when={Boolean(editing)}
              else={
                <NextText variant="caption" tone="muted">
                  {uiText("autoFooterCaptainHint")}
                </NextText>
              }
            >
              <AutoButton
                testID="next-auto-delete-btn"
                label={
                  confirmDelete()
                    ? uiText("autoDeleteConfirmBtn")
                    : uiText("autoDeleteBtn")
                }
                variant="danger"
                disabled={busy() || isRunning() || !host.can("routines.delete")}
                onPress={() => void remove()}
              />
              <If when={isRunning()}>
                <NextText variant="caption" tone="warning">
                  {uiText("deleteRoutineRunning")}
                </NextText>
              </If>
            </If>
          </View>
          <View style={{ ...row, gap: space[8] }}>
            <AutoButton
              testID="next-auto-cancel-btn"
              label={uiText("autoCancelBtn")}
              variant="secondary"
              onPress={props.onClose}
            />
            <AutoButton
              testID="next-auto-save-btn"
              label={editing ? uiText("autoSaveBtn") : uiText("autoCreateBtn")}
              variant="primary"
              icon="check"
              disabled={!valid() || busy()}
              onPress={() => void save()}
            />
          </View>
        </>
      }
    >
      <View style={{ gap: space[16], paddingTop: space[4] }}>
        <If when={submitError()}>
          <NextStatusBanner tone="danger" message={submitError()} />
        </If>

        {/* Name */}
        <View style={{ gap: space[8] }}>
          <NextText variant="small" tone="mutedInk" weight={weight.strong}>
            {uiText("autoFieldName")}
          </NextText>
          <Input
            testID="next-auto-name-input"
            accessibilityLabel={uiText("autoFieldName")}
            value={name()}
            placeholder={uiText("autoFieldNamePlaceholder")}
            onChange={({ value }) => name.set(value)}
            focusStyle={{ borderColor: c().strong }}
            style={{
              ...inputBaseStyle(),
              height: formInputHeight,
              paddingHorizontal: formInputPadX,
            }}
          />
        </View>

        {/* Instructions / Brief */}
        <View style={{ gap: space[8] }}>
          <NextText variant="small" tone="mutedInk" weight={weight.strong}>
            {uiText("autoFieldBrief")}
          </NextText>
          <Input
            testID="next-auto-brief-input"
            accessibilityLabel={uiText("autoFieldBrief")}
            value={brief()}
            placeholder={uiText("autoFieldBriefPlaceholder")}
            multiline
            submitBehavior="newline"
            onChange={({ value }) => {
              briefDirty.set(true);
              brief.set(value);
            }}
            focusStyle={{ borderColor: c().strong }}
            style={{
              ...inputBaseStyle(),
              minHeight: formTextareaMinHeight,
              paddingVertical: space[8],
              paddingHorizontal: space[12],
            }}
          />
        </View>

        {/* Trigger Kind */}
        <View style={{ gap: space[8] }}>
          <View
            style={{
              ...row,
              justifyContent: "space-between",
              gap: space[8],
            }}
          >
            <NextText variant="small" tone="mutedInk" weight={weight.strong}>
              {uiText("triggerKindLabel")}
            </NextText>
            <SegControl
              testID="next-auto-trigger-kind"
              value={triggerKind()}
              options={[
                { value: "schedule", label: uiText("autoTriggerKindSchedule") },
                { value: "trigger", label: uiText("autoTriggerKindEvent") },
                { value: "both", label: uiText("autoTriggerKindBoth") },
              ]}
              onChange={triggerKind.set}
            />
          </View>

          {/* Schedule Block */}
          <If when={usesSchedule()}>
            <View
              testID="next-auto-schedule-block"
              style={{
                ...nextElevation(c()).surfaceStyle,
                borderRadius: radius.lg,
                paddingVertical: boxPadY,
                paddingHorizontal: boxPadX,
                gap: boxGap,
              }}
            >
              <View
                style={{
                  ...row,
                  gap: space[8],
                  flexWrap: "wrap",
                  justifyContent: "space-between",
                }}
              >
                <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
                  <SegControl
                    testID="next-auto-freq-seg"
                    value={freq()}
                    options={[
                      { value: "daily", label: uiText("autoFreqDaily") },
                      { value: "weekly", label: uiText("autoFreqWeekly") },
                      { value: "hourly", label: uiText("autoFreqHourly") },
                      { value: "cron", label: uiText("autoFreqCron") },
                    ]}
                    onChange={freq.set}
                  />
                  <If when={freq() === "daily" || freq() === "weekly"}>
                    <NextTimeField
                      testID="next-auto-time-input"
                      accessibilityLabel={uiText("time")}
                      value={time()}
                      hourCycle={formatLocale() === "zh-CN" ? "h23" : "h12"}
                      onChange={time.set}
                    />
                  </If>
                  <If when={freq() === "cron"}>
                    <Input
                      testID="next-auto-cron-input"
                      accessibilityLabel={uiText("cronExpression")}
                      value={cron()}
                      placeholder="0 9 * * *"
                      onChange={({ value }) => cron.set(value)}
                      focusStyle={{ borderColor: c().strong }}
                      style={{
                        ...monoInputStyle(),
                        width: cronInputWidth,
                      }}
                    />
                  </If>
                </View>
                <NextSelect
                  testID="next-auto-timezone-select"
                  label={uiText("autoTimezoneLabel")}
                  value={timezone()}
                  options={zoneOptions()}
                  onChange={timezone.set}
                  minWidth={timezoneSelectWidth}
                />
              </View>

              <If when={freq() === "hourly"}>
                <View style={{ ...row, gap: space[4], flexWrap: "wrap" }}>
                  <Each of={HOURLY_STEPS} key={(step) => String(step)}>
                    {(step) => {
                      const active = () => every() === step();
                      return (
                        <View
                          role="button"
                          accessibilityLabel={`${step()}h`}
                          accessibilityState={{ selected: active() }}
                          onPress={() => every.set(step())}
                          focusVisibleStyle={focusRing(c())}
                          style={{
                            height: dayPillHeight,
                            paddingHorizontal: space[8],
                            borderRadius: radius.md,
                            backgroundColor: active() ? c().button : c().canvas,
                            boxShadow: active()
                              ? undefined
                              : [...shadowSet().btn],
                            alignItems: "center",
                            justifyContent: "center",
                            cursor: "pointer",
                          }}
                        >
                          <NextText
                            variant="caption"
                            tone={active() ? "buttonInk" : "muted"}
                            mono
                            weight={weight.regular}
                          >
                            {step()}h
                          </NextText>
                        </View>
                      );
                    }}
                  </Each>
                </View>
              </If>

              <If when={freq() === "weekly"}>
                <View style={{ ...row, gap: space[4] }}>
                  <Each of={WEEKDAY_PILLS} key={(item) => String(item.day)}>
                    {(item) => {
                      const active = () => days().includes(item().day);
                      const label = () =>
                        formatLocale() === "zh-CN" ? item().zh : item().en;
                      return (
                        <View
                          role="button"
                          accessibilityLabel={label()}
                          accessibilityState={{ selected: active() }}
                          onPress={() => toggleDay(item().day)}
                          focusVisibleStyle={focusRing(c())}
                          style={{
                            width: dayPillWidth,
                            height: dayPillHeight,
                            borderRadius: radius.md,
                            backgroundColor: active() ? c().button : c().canvas,
                            boxShadow: active()
                              ? undefined
                              : [...shadowSet().btn],
                            alignItems: "center",
                            justifyContent: "center",
                            cursor: "pointer",
                          }}
                        >
                          <NextText
                            variant="caption"
                            tone={active() ? "buttonInk" : "muted"}
                            weight={weight.regular}
                          >
                            {label()}
                          </NextText>
                        </View>
                      );
                    }}
                  </Each>
                </View>
              </If>

              <If
                when={scheduleError()}
                else={
                  <NextText variant="caption" tone="muted" mono>
                    {uiText("autoNextRunPreview", {
                      preview: nextRunPreview(),
                    })}
                  </NextText>
                }
              >
                <NextText variant="caption" tone="red">
                  {scheduleError()}
                </NextText>
              </If>
            </View>
          </If>

          {/* Event Trigger Block */}
          <If when={usesTrigger()}>
            <View
              testID="next-auto-trigger-block"
              style={{
                ...nextElevation(c()).surfaceStyle,
                borderRadius: radius.lg,
                paddingVertical: boxPadY,
                paddingHorizontal: boxPadX,
                gap: boxGap,
              }}
            >
              <View
                style={{
                  ...row,
                  justifyContent: "space-between",
                  gap: space[8],
                }}
              >
                <NextText
                  variant="caption"
                  tone="mutedInk"
                  weight={weight.strong}
                >
                  {uiText("eventTrigger")}
                </NextText>
                <AutoButton
                  testID="next-auto-trigger-refresh"
                  label={uiText("refreshTriggers")}
                  variant="quiet"
                  compact
                  disabled={catalogLoading()}
                  onPress={() => void loadTriggers(true)}
                />
              </View>

              <If when={catalogLoading()}>
                <NextText variant="caption" tone="muted">
                  {uiText("loadingTriggers")}
                </NextText>
              </If>

              <If when={!catalogLoading() && catalogError()}>
                <NextText variant="caption" tone="red">
                  {catalogError()}
                </NextText>
              </If>

              <If
                when={
                  !catalogLoading() &&
                  !catalogError() &&
                  catalogTriggers().length === 0
                }
              >
                <View style={{ gap: space[2] }}>
                  <NextText
                    variant="small"
                    tone="mutedInk"
                    weight={weight.medium}
                  >
                    {uiText("noTriggersAvailable")}
                  </NextText>
                  <NextText variant="caption" tone="muted">
                    {uiText("noTriggersAvailableHint")}
                  </NextText>
                </View>
              </If>

              <Each of={providerIssues()} key={(item) => item.provider}>
                {(item) => {
                  const name = () => providerLabel(item().provider);
                  const settingsAction = () =>
                    props.onOpenPluginSettings ?? props.onOpenPlugins;
                  const pluginsAction = () =>
                    props.onOpenPlugins ?? props.onOpenPluginSettings;
                  const detail = () => {
                    switch (item().status) {
                      case "needs_key":
                        return {
                          title: uiText("triggerProviderNeedsKey", {
                            provider: name(),
                          }),
                          description: uiText("triggerProviderNeedsKeyHint"),
                          onAction: settingsAction(),
                          actionLabel: settingsAction()
                            ? uiText("triggerOpenPluginSettings")
                            : "",
                        };
                      case "key_rejected":
                        return {
                          title: uiText("triggerProviderKeyRejected", {
                            provider: name(),
                          }),
                          description:
                            item().error?.trim() ||
                            uiText("triggerProviderKeyRejectedHint"),
                          onAction: settingsAction(),
                          actionLabel: settingsAction()
                            ? uiText("triggerOpenPluginSettings")
                            : "",
                        };
                      case "disabled":
                        return {
                          title: uiText("triggerProviderDisabled", {
                            provider: name(),
                          }),
                          description: uiText("triggerProviderDisabledHint"),
                          onAction: settingsAction(),
                          actionLabel: settingsAction()
                            ? uiText("triggerOpenPluginSettings")
                            : "",
                        };
                      case "error":
                        return {
                          title: uiText("triggerProviderError", {
                            provider: name(),
                          }),
                          description:
                            item().error?.trim() ||
                            uiText("triggerProviderErrorHint"),
                          onAction: pluginsAction(),
                          actionLabel: pluginsAction()
                            ? uiText("openPlugins")
                            : "",
                        };
                      default:
                        return null;
                    }
                  };
                  return (
                    <If when={detail()}>
                      {(info) => (
                        <View
                          testID={`next-auto-provider-warning-${item().provider}`}
                          style={{
                            gap: space[4],
                            paddingVertical: space[8],
                            paddingHorizontal: space[12],
                            borderRadius: radius.lg,
                            backgroundColor: c().warningFill,
                          }}
                        >
                          <View style={{ gap: space[2] }}>
                            <NextText
                              variant="small"
                              tone="warningInk"
                              weight={weight.strong}
                            >
                              {info().title}
                            </NextText>
                            <NextText variant="caption" tone="warningInk">
                              {info().description}
                            </NextText>
                          </View>
                          <If when={info().actionLabel}>
                            <View style={{ ...row }}>
                              <AutoButton
                                testID={`next-auto-provider-open-${item().provider}`}
                                label={info().actionLabel}
                                variant="secondary"
                                compact
                                onPress={() => info().onAction?.()}
                              />
                            </View>
                          </If>
                        </View>
                      )}
                    </If>
                  );
                }}
              </Each>

              <If when={!catalogLoading() && catalogTriggers().length > 0}>
                <View style={{ gap: space[12] }}>
                  {/* Source Picker */}
                  <View style={{ gap: space[4] }}>
                    <NextText variant="caption" tone="muted">
                      {uiText("autoTriggerProviderLabel")}
                    </NextText>
                    <NextSelect
                      testID="next-auto-trigger-source"
                      label={uiText("autoTriggerProviderLabel")}
                      value={`${triggerProvider()}::${triggerSource()}`}
                      options={triggerSources().map((src) => ({
                        value: `${src.provider}::${src.source}`,
                        label: src.label,
                      }))}
                      onChange={(key) => {
                        const sep = key.indexOf("::");
                        if (sep >= 0) {
                          selectSourceKey(
                            key.slice(0, sep),
                            key.slice(sep + 2),
                          );
                        }
                      }}
                      fullWidth
                    />
                  </View>

                  {/* Event Type Picker */}
                  <If when={eventsForSource().length > 0}>
                    <View style={{ gap: space[4] }}>
                      <NextText variant="caption" tone="muted">
                        {uiText("autoTriggerEventLabel")}
                      </NextText>
                      <NextSelect
                        testID="next-auto-trigger-event"
                        label={uiText("autoTriggerEventLabel")}
                        value={triggerSlug()}
                        options={eventsForSource().map((item) => ({
                          value: item.trigger,
                          label: triggerNameText(
                            item.provider,
                            item.trigger,
                            item.name,
                          ),
                        }))}
                        onChange={(slug) => {
                          const found = eventsForSource().find(
                            (i) => i.trigger === slug,
                          );
                          if (found) selectTriggerItem(found);
                        }}
                        fullWidth
                      />
                    </View>
                  </If>

                  {/* Account Picker (when multiple accounts exist) */}
                  <If when={showAccountPicker()}>
                    <View
                      testID="next-auto-trigger-accounts"
                      style={{ gap: space[4] }}
                    >
                      <NextText variant="caption" tone="muted">
                        {uiText("triggerAccount")}
                      </NextText>
                      <NextSelect
                        testID="next-auto-trigger-account"
                        label={uiText("triggerAccount")}
                        value={triggerAccountId() ?? ""}
                        options={accountOptions().map((acc) => ({
                          value: acc.id,
                          label: acc.label,
                        }))}
                        onChange={(id) => triggerAccountId.set(id)}
                        fullWidth
                      />
                      <If
                        when={
                          (selectedCatalogItem()?.accounts.length ?? 0) > 1 &&
                          !triggerAccountId()
                        }
                      >
                        <NextText variant="caption" tone="red">
                          {uiText("triggerAccountRequired")}
                        </NextText>
                      </If>
                    </View>
                  </If>

                  {/* Delivery Mode Picker */}
                  <If
                    when={
                      selectedCatalogItem() &&
                      selectedCatalogItem()!.modes.length > 1
                    }
                  >
                    <View
                      style={{
                        ...row,
                        justifyContent: "space-between",
                        gap: space[8],
                      }}
                    >
                      <NextText variant="caption" tone="muted">
                        {uiText("triggerDeliveryMode")}
                      </NextText>
                      <SegControl
                        testID="next-auto-trigger-mode"
                        value={effectiveTriggerMode() ?? "poll"}
                        options={selectedCatalogItem()!.modes.map((m) => ({
                          value: m,
                          label:
                            m === "webhook"
                              ? uiText("triggerModeWebhookShort")
                              : uiText("triggerModePollShort"),
                        }))}
                        onChange={(mode) => {
                          triggerMode.set(mode);
                          if (mode !== "poll") pollingIntervalText.set("");
                        }}
                      />
                    </View>
                  </If>

                  {/* Polling Interval Input */}
                  <If when={showPollingInput()}>
                    <View
                      testID="next-auto-trigger-polling"
                      style={{ gap: space[4] }}
                    >
                      <NextText variant="caption" tone="muted">
                        {triggerProvider() === "file-watch"
                          ? uiText("triggerFileWatchPollingInterval")
                          : uiText("triggerPollingInterval")}
                      </NextText>
                      <View style={{ ...row, gap: space[8] }}>
                        <Input
                          testID="next-auto-polling-input"
                          accessibilityLabel={uiText("triggerPollingInterval")}
                          value={pollingIntervalText()}
                          placeholder={
                            triggerProvider() === "rss" ||
                            triggerProvider() === "web-monitor"
                              ? "15"
                              : "5"
                          }
                          onChange={({ value }) =>
                            pollingIntervalText.set(value)
                          }
                          focusStyle={{ borderColor: c().strong }}
                          style={{
                            ...monoInputStyle(),
                            width: pollingInputWidth,
                          }}
                        />
                        <NextText
                          variant="caption"
                          tone={pollingError() ? "red" : "muted"}
                          style={{ flex: 1 }}
                        >
                          {pollingError() ||
                            (triggerProvider() === "file-watch"
                              ? uiText("triggerFileWatchPollingHint")
                              : uiText("triggerPollingIntervalHint"))}
                        </NextText>
                      </View>
                    </View>
                  </If>

                  {/* Typed Schema-Driven Trigger Config Fields */}
                  <If when={triggerFields().length > 0}>
                    <View style={{ gap: space[8] }}>
                      <Each of={triggerFields()} key={(field) => field.key}>
                        {(field) => {
                          const spec = () => field();
                          const err = () => triggerFieldError(spec());
                          const isDraftKind = () =>
                            spec().kind === "number" ||
                            spec().kind === "integer" ||
                            spec().kind === "array" ||
                            spec().kind === "object";
                          const fieldTextValue = () => {
                            if (isDraftKind()) {
                              if (Object.hasOwn(triggerDrafts(), spec().key)) {
                                return triggerDrafts()[spec().key] ?? "";
                              }
                              const val = triggerConfig()[spec().key];
                              return val !== undefined ? String(val) : "";
                            }
                            const val = triggerConfig()[spec().key];
                            return val !== undefined && val !== null
                              ? String(val)
                              : "";
                          };
                          return (
                            <View style={{ gap: space[4] }}>
                              <If
                                when={spec().kind === "boolean"}
                                else={
                                  <>
                                    <NextText variant="caption" tone="mutedInk">
                                      {spec().title}
                                      {spec().required ? " *" : ""}
                                    </NextText>
                                    <If when={spec().description}>
                                      <NextText variant="caption" tone="muted">
                                        {spec().description}
                                      </NextText>
                                    </If>

                                    <If
                                      when={spec().kind === "enum"}
                                      else={
                                        <If
                                          when={
                                            spec().kind === "array" &&
                                            (spec().arrayOptions?.length ?? 0) >
                                              0
                                          }
                                          else={
                                            <Input
                                              accessibilityLabel={spec().title}
                                              value={fieldTextValue()}
                                              placeholder={
                                                spec().placeholder ||
                                                (spec().kind === "object"
                                                  ? '{"key": "value"}'
                                                  : spec().kind === "array"
                                                    ? spec().arrayItemKind ===
                                                      "other"
                                                      ? '["item"]'
                                                      : "a, b"
                                                    : "")
                                              }
                                              masked={spec().secret}
                                              multiline={
                                                spec().multiline ||
                                                spec().kind === "object"
                                              }
                                              onChange={({ value }) => {
                                                if (isDraftKind()) {
                                                  updateDraftField(
                                                    spec().key,
                                                    value,
                                                  );
                                                } else {
                                                  updateConfigField(
                                                    spec().key,
                                                    value,
                                                  );
                                                }
                                              }}
                                              focusStyle={{
                                                borderColor: c().strong,
                                              }}
                                              style={
                                                spec().multiline ||
                                                spec().kind === "object"
                                                  ? {
                                                      ...inputBaseStyle(),
                                                      minHeight:
                                                        multilineTriggerFieldHeight,
                                                      paddingVertical: space[8],
                                                      paddingHorizontal:
                                                        space[8],
                                                    }
                                                  : {
                                                      ...inputBaseStyle(),
                                                      height: control.md,
                                                      paddingHorizontal:
                                                        space[8],
                                                    }
                                              }
                                            />
                                          }
                                        >
                                          <View
                                            style={{
                                              ...row,
                                              gap: space[4],
                                              flexWrap: "wrap",
                                            }}
                                          >
                                            <Each
                                              of={spec().arrayOptions ?? []}
                                              key={(opt) => opt.value}
                                            >
                                              {(opt) => {
                                                const active = () => {
                                                  const cur =
                                                    triggerConfig()[spec().key];
                                                  return (
                                                    Array.isArray(cur) &&
                                                    cur.some((v) =>
                                                      Object.is(v, opt().raw),
                                                    )
                                                  );
                                                };
                                                return (
                                                  <View
                                                    role="checkbox"
                                                    accessibilityLabel={`${spec().title}: ${opt().label}`}
                                                    accessibilityState={{
                                                      checked: active(),
                                                    }}
                                                    onPress={() => {
                                                      const cur = Array.isArray(
                                                        triggerConfig()[
                                                          spec().key
                                                        ],
                                                      )
                                                        ? [
                                                            ...(triggerConfig()[
                                                              spec().key
                                                            ] as unknown[]),
                                                          ]
                                                        : [];
                                                      const idx = cur.findIndex(
                                                        (v) =>
                                                          Object.is(
                                                            v,
                                                            opt().raw,
                                                          ),
                                                      );
                                                      if (idx >= 0) {
                                                        cur.splice(idx, 1);
                                                      } else {
                                                        cur.push(opt().raw);
                                                      }
                                                      updateConfigField(
                                                        spec().key,
                                                        cur,
                                                      );
                                                    }}
                                                    focusVisibleStyle={focusRing(
                                                      c(),
                                                    )}
                                                    style={{
                                                      height: control.sm,
                                                      paddingHorizontal:
                                                        space[8],
                                                      borderRadius: radius.md,
                                                      backgroundColor: active()
                                                        ? c().button
                                                        : c().canvas,
                                                      boxShadow: active()
                                                        ? undefined
                                                        : [...shadowSet().btn],
                                                      alignItems: "center",
                                                      justifyContent: "center",
                                                      cursor: "pointer",
                                                    }}
                                                  >
                                                    <NextText
                                                      variant="caption"
                                                      tone={
                                                        active()
                                                          ? "buttonInk"
                                                          : "ink"
                                                      }
                                                      weight={weight.medium}
                                                    >
                                                      {opt().label}
                                                    </NextText>
                                                  </View>
                                                );
                                              }}
                                            </Each>
                                          </View>
                                        </If>
                                      }
                                    >
                                      <View
                                        style={{
                                          ...row,
                                          gap: space[4],
                                          flexWrap: "wrap",
                                        }}
                                      >
                                        <Each
                                          of={spec().options}
                                          key={(opt) => opt.value}
                                        >
                                          {(opt) => {
                                            const selectedVal = () =>
                                              enumSelectionValue(
                                                spec(),
                                                triggerConfig()[spec().key],
                                              );
                                            const active = () =>
                                              selectedVal() === opt().value;
                                            return (
                                              <View
                                                role="button"
                                                accessibilityLabel={opt().label}
                                                accessibilityState={{
                                                  selected: active(),
                                                }}
                                                onPress={() =>
                                                  updateConfigField(
                                                    spec().key,
                                                    opt().raw,
                                                  )
                                                }
                                                focusVisibleStyle={focusRing(
                                                  c(),
                                                )}
                                                style={{
                                                  height: control.sm,
                                                  paddingHorizontal: space[8],
                                                  borderRadius: radius.md,
                                                  backgroundColor: active()
                                                    ? c().button
                                                    : c().canvas,
                                                  boxShadow: active()
                                                    ? undefined
                                                    : [...shadowSet().btn],
                                                  alignItems: "center",
                                                  justifyContent: "center",
                                                  cursor: "pointer",
                                                }}
                                              >
                                                <NextText
                                                  variant="caption"
                                                  tone={
                                                    active()
                                                      ? "buttonInk"
                                                      : "ink"
                                                  }
                                                  weight={weight.medium}
                                                >
                                                  {opt().label}
                                                </NextText>
                                              </View>
                                            );
                                          }}
                                        </Each>
                                      </View>
                                    </If>

                                    <If when={err()}>
                                      <NextText variant="caption" tone="red">
                                        {err()}
                                      </NextText>
                                    </If>
                                  </>
                                }
                              >
                                <View
                                  style={{
                                    ...row,
                                    justifyContent: "space-between",
                                    gap: space[8],
                                  }}
                                >
                                  <View style={{ flex: 1, gap: space[2] }}>
                                    <NextText variant="caption" tone="mutedInk">
                                      {spec().title}
                                    </NextText>
                                    <If when={spec().description}>
                                      <NextText variant="caption" tone="muted">
                                        {spec().description}
                                      </NextText>
                                    </If>
                                  </View>
                                  <TogglePill
                                    on={Boolean(triggerConfig()[spec().key])}
                                    label={spec().title}
                                    onToggle={() =>
                                      updateConfigField(
                                        spec().key,
                                        !triggerConfig()[spec().key],
                                      )
                                    }
                                  />
                                </View>
                              </If>
                            </View>
                          );
                        }}
                      </Each>
                    </View>
                  </If>
                </View>
              </If>
            </View>
          </If>

          {/* Inbound Webhook URL & Secret Management */}
          <If
            when={Boolean(
              editing &&
                editing.trigger?.provider === "webhook" &&
                usesTrigger() &&
                triggerProvider() === "webhook",
            )}
          >
            <NextWebhookPanel routine={editing!} />
          </If>
        </View>

        {/* Target Agent & Optional Report Chat */}
        <View style={{ gap: space[8] }}>
          <NextText variant="small" tone="mutedInk" weight={weight.strong}>
            {uiText("autoTargetAgentLabel")}
          </NextText>
          <View
            style={{
              ...nextElevation(c()).surfaceStyle,
              borderRadius: radius.lg,
              paddingVertical: space[8],
              paddingHorizontal: space[12],
              gap: space[8],
            }}
          >
            <View
              style={{
                ...row,
                justifyContent: "space-between",
                gap: space[8],
              }}
            >
              <View style={{ ...row, gap: space[8] }}>
                <CaptainBloomAvatar size={avatar.sm} />
                <NextText variant="small" tone="ink" weight={weight.medium}>
                  Captain
                </NextText>
              </View>
              <NextText variant="caption" tone="muted">
                {uiText("autoFooterCaptainHint")}
              </NextText>
            </View>
            <If when={groups().length > 0}>
              <View style={{ ...row, gap: space[4], flexWrap: "wrap" }}>
                <View
                  role="button"
                  accessibilityLabel={uiText("autoTargetDefaultChat")}
                  accessibilityState={{ selected: targetGroupId() === "" }}
                  onPress={() => {
                    targetDirty.set(true);
                    targetGroupId.set("");
                  }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    height: control.sm,
                    paddingHorizontal: space[8],
                    borderRadius: radius.md,
                    backgroundColor:
                      targetGroupId() === "" ? c().button : c().canvas,
                    boxShadow:
                      targetGroupId() === "" ? undefined : [...shadowSet().btn],
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                  }}
                >
                  <NextText
                    variant="caption"
                    tone={targetGroupId() === "" ? "buttonInk" : "muted"}
                    weight={weight.regular}
                  >
                    {uiText("autoTargetDefaultChat")}
                  </NextText>
                </View>
                <Each of={groups()} key={(g) => g.id}>
                  {(group) => {
                    const active = () => targetGroupId() === group().id;
                    return (
                      <View
                        role="button"
                        accessibilityLabel={group().name}
                        accessibilityState={{ selected: active() }}
                        onPress={() => {
                          targetDirty.set(true);
                          targetGroupId.set(group().id);
                        }}
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          height: control.sm,
                          paddingHorizontal: space[8],
                          borderRadius: radius.md,
                          backgroundColor: active() ? c().button : c().canvas,
                          boxShadow: active()
                            ? undefined
                            : [...shadowSet().btn],
                          alignItems: "center",
                          justifyContent: "center",
                          cursor: "pointer",
                        }}
                      >
                        <NextText
                          variant="caption"
                          tone={active() ? "buttonInk" : "ink"}
                          weight={weight.medium}
                        >
                          {group().name}
                        </NextText>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </If>
          </View>
        </View>
      </View>
    </Modal>
  );
}
