import type {
  BriefView,
  HourlyStep,
  RoutineFields,
  RoutineResults,
  RoutineSchedule,
  RoutineSummary,
  RoutineTrigger,
  RoutineTriggerMode,
  TriggerCatalogItem,
} from "@eta/client-contracts";
import type { RoutineTriggerKind } from "../../../shared/routines/automations";
import { HOURLY_STEPS } from "@eta/client-contracts";
import { effect, signal, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { formatLocale, uiText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import {
  buildRoutineSchedule,
  composeBriefWithTarget,
  parseRoutineTriggerKind,
} from "../../../shared/routines/automations";
import { upcomingTimes } from "../../../shared/routines/schedule";
import {
  buildTriggerConfigPayload,
  initialTriggerConfigState,
  parseTriggerConfigSchema,
  validateTriggerField,
} from "../../../shared/routines/trigger-config";
import {
  providerText,
  sourceText,
  triggerNameText,
} from "../../../shared/routines/trigger-text";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  isDarkCanvas,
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
import { CaptainBloomAvatar, Modal, NextText, SegControl } from "../../ui";
import { AutoButton } from "./automations-controls";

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
// design-value: concept v73 time input width is 92px, cron input width is 140px
const timeInputWidth = 92;
const cronInputWidth = 140;
// design-value: concept v73 surface-box padding inside modal is 12px 14px
const boxPadY = 12;
const boxPadX = 14;
// design-value: concept v73 surface-box gap inside modal is 10px
const boxGap = 10;

const MAX_POLL_MINUTES = 7 * 24 * 60;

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

export function RuleEditorModal(props: {
  routine: RoutineSummary | null;
  onClose: () => void;
  onSaved: (id: string) => void;
  onDeleted: (id: string) => void;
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
  const triggerConfigEdited = signal(false);

  const busy = signal(false);
  const confirmDelete = signal(false);
  const submitError = signal("");

  // Hydrate brief from `routines.<id>` briefs section when editing.
  effect(() => {
    const latestBrief = briefs()[0]?.text;
    if (editing && latestBrief !== undefined && !untracked(briefDirty)) {
      brief.set(latestBrief);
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
      catalogLoaded.set(true);

      const matched = items.find(
        (item) =>
          item.provider === untracked(triggerProvider) &&
          item.source === untracked(triggerSource) &&
          item.trigger === untracked(triggerSlug),
      );
      if (matched) {
        const existingCfg = untracked(triggerConfig);
        const fields = parseTriggerConfigSchema(
          matched.provider,
          matched.trigger,
          matched.configSchema,
          existingCfg,
        );
        const reconciled = initialTriggerConfigState(fields, existingCfg);
        triggerConfig.set(reconciled.config);
        triggerDrafts.set(reconciled.drafts);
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

  const nextRunPreview = () => {
    const current = schedule();
    if (!current) return "—";
    if (current.kind === "cron") return current.cron;
    return upcomingTimes(current, timezone(), 2) || "—";
  };

  const effectiveTriggerMode = (): RoutineTriggerMode | null => {
    const item = selectedCatalogItem();
    return (
      triggerMode() ?? (item && item.modes.length === 1 ? item.modes[0]! : null)
    );
  };

  const pollingError = () => {
    if (!usesTrigger() || effectiveTriggerMode() === "webhook") return "";
    const raw = pollingIntervalText().trim();
    if (raw === "") return "";
    const num = Number(raw);
    if (!Number.isInteger(num) || num < 1 || num > MAX_POLL_MINUTES) {
      return uiText("triggerPollingIntervalInvalid");
    }
    return "";
  };

  const triggerValid = () => {
    if (!usesTrigger()) return true;
    if (
      !triggerProvider().trim() ||
      !triggerSource().trim() ||
      !triggerSlug().trim()
    ) {
      return false;
    }
    const item = selectedCatalogItem();
    if (item && item.accounts.length > 1 && !triggerAccountId()) return false;
    if (pollingError() !== "") return false;
    return triggerFields().every(
      (field) =>
        validateTriggerField(
          field,
          triggerConfig(),
          triggerDrafts(),
          triggerProvider(),
        ) === undefined,
    );
  };

  const groups = () =>
    host
      .conversations()
      .filter((item) => item.kind === "group" && !item.archived);

  const selectedGroupName = () =>
    groups().find((g) => g.id === targetGroupId())?.name ?? null;

  const isRunning = () =>
    Boolean(editing?.runs.some((run) => run.status === "running"));

  const valid = () =>
    Boolean(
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

  async function save() {
    const selectedSchedule = usesSchedule() ? schedule() : null;
    if ((usesSchedule() && !selectedSchedule) || !valid() || busy()) return;
    busy.set(true);
    submitError.set("");

    let nextTrigger: RoutineTrigger | null = null;
    if (usesTrigger()) {
      const effectiveMode = effectiveTriggerMode();
      const pollText = pollingIntervalText().trim();
      const pollingIntervalMinutes =
        effectiveMode !== "webhook" && pollText !== ""
          ? Number(pollText)
          : null;
      const savedConfig =
        existingTrigger !== null &&
        !triggerConfigEdited() &&
        existingTrigger.provider === triggerProvider().trim() &&
        existingTrigger.source === triggerSource().trim() &&
        existingTrigger.trigger === triggerSlug().trim()
          ? { ...existingTrigger.config }
          : undefined;
      nextTrigger = {
        provider: triggerProvider().trim(),
        source: triggerSource().trim(),
        trigger: triggerSlug().trim(),
        accountId: triggerAccountId() || null,
        config:
          savedConfig ??
          buildTriggerConfigPayload(
            triggerFields(),
            triggerConfig(),
            triggerDrafts(),
          ),
        mode: effectiveMode,
        pollingIntervalMinutes,
      };
    }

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

  const triggerSources = () => {
    const seen = new Map<
      string,
      { provider: string; source: string; label: string }
    >();
    for (const item of catalogTriggers()) {
      const key = `${item.provider}::${item.source}`;
      if (!seen.has(key)) {
        const src = sourceText(item.provider, item.source, item.sourceName);
        const prov = providerText(item.provider, item.provider);
        seen.set(key, {
          provider: item.provider,
          source: item.source,
          label: src || prov,
        });
      }
    }
    return [...seen.values()];
  };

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
          <View style={{ ...row, gap: space[8] }}>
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
          <View
            style={{
              paddingVertical: space[8],
              paddingHorizontal: space[12],
              borderRadius: radius.lg,
              backgroundColor: c().redFill,
            }}
          >
            <NextText variant="small" tone="red">
              {submitError()}
            </NextText>
          </View>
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
                backgroundColor: c().surface,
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
                    <Input
                      testID="next-auto-time-input"
                      accessibilityLabel={uiText("time")}
                      value={time()}
                      placeholder="09:00"
                      onChange={({ value }) => time.set(value)}
                      focusStyle={{ borderColor: c().strong }}
                      style={{
                        ...monoInputStyle(),
                        width: timeInputWidth,
                      }}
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
                <NextText variant="caption" tone="faint" mono>
                  {timezone()}
                </NextText>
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
                            weight={active() ? weight.strong : weight.regular}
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
                            weight={active() ? weight.strong : weight.regular}
                          >
                            {label()}
                          </NextText>
                        </View>
                      );
                    }}
                  </Each>
                </View>
              </If>

              <NextText variant="caption" tone="muted" mono>
                {uiText("autoNextRunPreview", { preview: nextRunPreview() })}
              </NextText>
            </View>
          </If>

          {/* Event Trigger Block */}
          <If when={usesTrigger()}>
            <View
              testID="next-auto-trigger-block"
              style={{
                backgroundColor: c().surface,
                borderRadius: radius.lg,
                paddingVertical: boxPadY,
                paddingHorizontal: boxPadX,
                gap: boxGap,
              }}
            >
              <If when={catalogLoading()}>
                <NextText variant="caption" tone="muted">
                  {uiText("loadingTriggers")}
                </NextText>
              </If>

              <If when={!catalogLoading() && catalogError()}>
                <View
                  style={{
                    ...row,
                    justifyContent: "space-between",
                    gap: space[8],
                  }}
                >
                  <NextText variant="caption" tone="red" style={{ flex: 1 }}>
                    {catalogError()}
                  </NextText>
                  <AutoButton
                    label={uiText("refreshTriggers")}
                    variant="secondary"
                    compact
                    onPress={() => void loadTriggers(true)}
                  />
                </View>
              </If>

              <If
                when={
                  !catalogLoading() &&
                  !catalogError() &&
                  catalogTriggers().length === 0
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
                  <AutoButton
                    label={uiText("refreshTriggers")}
                    variant="secondary"
                    compact
                    onPress={() => void loadTriggers(true)}
                  />
                </View>
              </If>

              <If when={!catalogLoading() && catalogTriggers().length > 0}>
                <View style={{ gap: space[8] }}>
                  <View style={{ gap: space[4] }}>
                    <NextText variant="caption" tone="muted">
                      {uiText("autoTriggerProviderLabel")}
                    </NextText>
                    <View style={{ ...row, gap: space[4], flexWrap: "wrap" }}>
                      <Each
                        of={triggerSources()}
                        key={(src) => `${src.provider}::${src.source}`}
                      >
                        {(src) => {
                          const active = () =>
                            triggerProvider() === src().provider &&
                            triggerSource() === src().source;
                          return (
                            <View
                              role="button"
                              accessibilityLabel={src().label}
                              accessibilityState={{ selected: active() }}
                              onPress={() =>
                                selectSourceKey(src().provider, src().source)
                              }
                              focusVisibleStyle={focusRing(c())}
                              style={{
                                height: control.md,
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
                                tone={active() ? "buttonInk" : "ink"}
                                weight={
                                  active() ? weight.strong : weight.medium
                                }
                              >
                                {src().label}
                              </NextText>
                            </View>
                          );
                        }}
                      </Each>
                    </View>
                  </View>

                  <If when={eventsForSource().length > 0}>
                    <View style={{ gap: space[4] }}>
                      <NextText variant="caption" tone="muted">
                        {uiText("autoTriggerEventLabel")}
                      </NextText>
                      <View style={{ ...row, gap: space[4], flexWrap: "wrap" }}>
                        <Each
                          of={eventsForSource()}
                          key={(item) => item.trigger}
                        >
                          {(item) => {
                            const active = () =>
                              triggerSlug() === item().trigger;
                            const label = () =>
                              triggerNameText(
                                item().provider,
                                item().trigger,
                                item().name,
                              );
                            return (
                              <View
                                role="button"
                                accessibilityLabel={label()}
                                accessibilityState={{ selected: active() }}
                                onPress={() => selectTriggerItem(item())}
                                focusVisibleStyle={focusRing(c())}
                                style={{
                                  height: control.md,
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
                                  tone={active() ? "buttonInk" : "ink"}
                                  weight={
                                    active() ? weight.strong : weight.medium
                                  }
                                >
                                  {label()}
                                </NextText>
                              </View>
                            );
                          }}
                        </Each>
                      </View>
                    </View>
                  </If>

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
                        value={effectiveTriggerMode() ?? "poll"}
                        options={selectedCatalogItem()!.modes.map((m) => ({
                          value: m,
                          label:
                            m === "webhook"
                              ? uiText("triggerModeWebhookShort")
                              : uiText("triggerModePollShort"),
                        }))}
                        onChange={(mode) => triggerMode.set(mode)}
                      />
                    </View>
                  </If>

                  <If when={triggerFields().length > 0}>
                    <View style={{ gap: space[8] }}>
                      <Each of={triggerFields()} key={(field) => field.key}>
                        {(field) => (
                          <View style={{ gap: space[4] }}>
                            <NextText variant="caption" tone="mutedInk">
                              {field().title}
                              {field().required ? " *" : ""}
                            </NextText>
                            <Input
                              accessibilityLabel={field().title}
                              value={
                                triggerDrafts()[field().key] ??
                                String(triggerConfig()[field().key] ?? "")
                              }
                              placeholder={field().placeholder}
                              onChange={({ value }) => {
                                triggerConfigEdited.set(true);
                                triggerDrafts.set({
                                  ...triggerDrafts(),
                                  [field().key]: value,
                                });
                                triggerConfig.set({
                                  ...triggerConfig(),
                                  [field().key]: value,
                                });
                              }}
                              focusStyle={{ borderColor: c().strong }}
                              style={{
                                ...inputBaseStyle(),
                                height: control.md,
                                paddingHorizontal: space[8],
                              }}
                            />
                          </View>
                        )}
                      </Each>
                    </View>
                  </If>
                </View>
              </If>
            </View>
          </If>
        </View>

        {/* Target Agent & Optional Report Chat */}
        <View style={{ gap: space[8] }}>
          <NextText variant="small" tone="mutedInk" weight={weight.strong}>
            {uiText("autoTargetAgentLabel")}
          </NextText>
          <View
            style={{
              backgroundColor: c().surface,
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
                  onPress={() => targetGroupId.set("")}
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
                    weight={
                      targetGroupId() === "" ? weight.strong : weight.regular
                    }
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
                        onPress={() => targetGroupId.set(group().id)}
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
                          weight={active() ? weight.strong : weight.medium}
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
