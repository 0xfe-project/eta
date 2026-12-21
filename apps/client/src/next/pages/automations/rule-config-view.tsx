import type {
  BriefView,
  HourlyStep,
  RoutineExecution,
  RoutineFields,
  RoutineResults,
  RoutineSchedule,
  RoutineScriptBudgets,
  RoutineScriptExecution,
  RoutineScriptWrite,
  RoutineSummary,
  RoutineTriggerMode,
  ScriptVerificationReport,
  TriggerCatalogItem,
  TriggerProviderStatus,
} from "@eta/client-contracts";
import type {
  RoutineDraftConfirmSpec,
  RoutineTriggerKind,
} from "../../../shared/routines/automations";
import type {
  StarterRecipe,
  StarterRecipeId,
} from "../../../shared/routines/recipes";
import type { TriggerConfigField } from "../../../shared/routines/trigger-config";
import { HOURLY_STEPS, ROUTINE_SCRIPT_WRITES } from "@eta/client-contracts";
import { effect, signal, untracked, View } from "nsh";
import { TimeField as BaseTimeField, Input } from "nsh/base";
import { formatLocale, uiText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import {
  buildRoutineSchedule,
  buildRoutineTriggerPayload,
  effectiveTriggerModeOf,
  parseRoutineTriggerKind,
  resolveRoutineConversationId,
  scheduleValidationError,
  stripTargetGroupSuffix,
  triggerAccountOptions,
  triggerCatalogSources,
  validatePollingInterval,
  validateTriggerSelection,
} from "../../../shared/routines/automations";
import { resolveStarterRecipe } from "../../../shared/routines/recipes";
import {
  providerLabel,
  timeZones,
  upcomingTimes,
} from "../../../shared/routines/schedule";
import { buildSpineFromDryRun } from "../../../shared/routines/spine";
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
  icon,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  CaptainBloomAvatar,
  KubaiIcon,
  NextSelect,
  NextSpinner,
  NextStatusBanner,
  NextText,
} from "../../ui";
import { AutoButton, AutoIconButton, StatusDot } from "./automations-controls";
import { PipelineSpine } from "./pipeline-spine";
import { StarterRecipes } from "./starter-recipes";
import { NextWebhookPanel } from "./webhook-panel";

const configMaxWidth = 680;
const nameInputHeight = 36;
const composerTextareaHeight = 156;
const triggerRowMinHeight = 44;
const composerFooterHeight = 36;
const dayChipSize = 24;
const cronChipWidth = 132;
const timeChipWidth = 104;
const tzChipWidth = 164;
const chipMinWidth = 100;
const budgetInputWidth = 64;
const freqSelectWidth = 120;
const hourlySelectWidth = 88;
const providerSelectWidth = 148;
const eventSelectWidth = 168;
const accountSelectMinWidth = 140;
const deliverSelectWidth = 152;
const NOOP_PROBE_SCRIPT = `import { routine } from "eta:routine";
export async function run() {
  return routine.noNews();
}`;

function parsePositiveInt(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const num = Number(trimmed);
  if (!Number.isInteger(num) || num < 0) return undefined;
  return num;
}

const WEEKDAY_PILLS: readonly { day: number; zh: string; en: string }[] = [
  { day: 1, zh: "一", en: "M" },
  { day: 2, zh: "二", en: "T" },
  { day: 3, zh: "三", en: "W" },
  { day: 4, zh: "四", en: "T" },
  { day: 5, zh: "五", en: "F" },
  { day: 6, zh: "六", en: "S" },
  { day: 0, zh: "日", en: "S" },
];

type ScheduleChoice = "daily" | "weekdays" | "weekly" | "hourly" | "cron";

function initialScheduleChoice(
  schedule: RoutineSchedule | null,
): ScheduleChoice {
  if (!schedule) return "weekdays";
  if (schedule.kind === "weekly") {
    const sorted = [...schedule.days].sort((a, b) => a - b);
    if (
      sorted.length === 5 &&
      sorted[0] === 1 &&
      sorted[1] === 2 &&
      sorted[2] === 3 &&
      sorted[3] === 4 &&
      sorted[4] === 5
    ) {
      return "weekdays";
    }
    return "weekly";
  }
  return schedule.kind;
}

function scheduleKindFromChoice(
  choice: ScheduleChoice,
): RoutineSchedule["kind"] {
  return choice === "weekdays" ? "weekly" : choice;
}

function ChipTimeField(props: {
  accessibilityLabel: string;
  value: string;
  hourCycle: "h12" | "h23";
  onChange: (value: string) => void;
}) {
  const c = colors();
  const fonts = Fonts();
  const type = textFaces();
  const parsed = () => {
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(props.value.trim());
    return match ? `${match[1]}:${match[2]}` : "09:00";
  };
  return (
    <View
      testID="next-auto-time-input"
      style={{
        ...row,
        alignItems: "center",
        justifyContent: "space-between",
        width: timeChipWidth,
        height: control.md,
        paddingHorizontal: space[8],
        borderRadius: radius.md,
        backgroundColor: c().canvas,
        borderWidth: border.hair,
        borderColor: c().border,
      }}
    >
      <BaseTimeField
        accessibilityLabel={props.accessibilityLabel}
        value={parsed()}
        hourCycle={props.hourCycle}
        onChange={({ value }) => props.onChange(value)}
        style={{ ...row }}
        renderSegment={(entry) => (
          <NextText
            variant="caption"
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
          ...textStyle(type("caption")),
          color: c().ink,
        }}
      />
    </View>
  );
}

export function RuleConfigView(props: {
  routine: RoutineSummary | null;
  draftConfirm?: RoutineDraftConfirmSpec;
  initialRecipe?: StarterRecipe | null;
  phone?: boolean;
  onCancel: () => void;
  onSaved: (routineId: string) => void;
  onDeleted: (routineId: string) => void;
  onOpenPlugins?: () => void;
  onOpenPluginSettings?: () => void;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const fonts = Fonts();
  const type = textFaces();

  const editing = props.routine;
  const draft = editing ? null : (props.draftConfirm?.draft ?? null);
  const target = () => (editing ? `routines.${editing.id}` : undefined);
  follow(target);

  const briefs = () => host.list<BriefView>(target() ?? "", "briefs");
  const existingSchedule = editing?.schedule ?? draft?.schedule ?? null;
  const existingTrigger = editing?.trigger ?? draft?.trigger ?? null;

  const name = signal(editing?.name ?? draft?.name ?? "");
  const brief = signal(draft ? draft.brief : "");
  const briefDirty = signal(Boolean(draft));
  const targetDirty = signal(false);

  const triggerKind = signal<RoutineTriggerKind>(
    draft
      ? existingSchedule !== null && existingTrigger !== null
        ? "both"
        : existingTrigger !== null
          ? "trigger"
          : "schedule"
      : parseRoutineTriggerKind(editing),
  );
  const scheduleChoice = signal<ScheduleChoice>(
    initialScheduleChoice(existingSchedule),
  );
  const freq = signal<RoutineSchedule["kind"]>(
    existingSchedule?.kind ?? "weekly",
  );
  const time = signal(
    existingSchedule?.kind === "daily" || existingSchedule?.kind === "weekly"
      ? existingSchedule.time
      : "09:00",
  );
  const days = signal<number[]>(
    existingSchedule?.kind === "weekly"
      ? [...existingSchedule.days]
      : [1, 2, 3, 4, 5],
  );
  const every = signal<HourlyStep>(
    existingSchedule?.kind === "hourly" ? existingSchedule.every : 1,
  );
  const cron = signal(
    existingSchedule?.kind === "cron" ? existingSchedule.cron : "0 9 * * *",
  );
  const timezone = signal(
    editing?.timezone ??
      draft?.timezone ??
      new Intl.DateTimeFormat().resolvedOptions().timeZone ??
      "UTC",
  );
  const targetGroupId = signal<string>(
    editing?.conversationId ?? draft?.conversationId ?? "",
  );

  // Hydrate execution mode, script, declared writes, and budgets from editing/draft execution
  const existingExecution = editing?.execution ?? draft?.execution ?? null;
  const existingScriptExec: RoutineScriptExecution | null =
    existingExecution?.mode === "script" ? existingExecution : null;
  const preservedTlaFields = existingScriptExec
    ? {
        ...(existingScriptExec.tlaSpec
          ? { tlaSpec: existingScriptExec.tlaSpec }
          : {}),
        ...(existingScriptExec.workflowGraph
          ? { workflowGraph: existingScriptExec.workflowGraph }
          : {}),
        ...(existingScriptExec.triggerTarget !== undefined
          ? { triggerTarget: existingScriptExec.triggerTarget }
          : {}),
      }
    : {};

  // Instructions mode: Prompt | ESM Script
  const instructionMode = signal<"prompt" | "script">(
    existingScriptExec ? "script" : "prompt",
  );
  const scriptCode = signal(existingScriptExec?.script ?? "");
  const selectedWrites = signal<RoutineScriptWrite[]>(
    existingScriptExec?.writes ? [...existingScriptExec.writes] : [],
  );
  const maxAiCallsText = signal(
    existingScriptExec?.budgets?.maxAiCalls !== undefined
      ? String(existingScriptExec.budgets.maxAiCalls)
      : "",
  );
  const maxWritesText = signal(
    existingScriptExec?.budgets?.maxWrites !== undefined
      ? String(existingScriptExec.budgets.maxWrites)
      : "",
  );
  const maxDurationSecText = signal(
    existingScriptExec?.budgets?.maxDurationMs !== undefined
      ? String(Math.round(existingScriptExec.budgets.maxDurationMs / 1_000))
      : "",
  );
  const activeRecipeId = signal<StarterRecipeId | null>(null);
  const verifying = signal(false);
  const verifyReport = signal<ScriptVerificationReport | null>(null);
  const verifyError = signal("");

  // Inline trigger test feedback
  const testingTrigger = signal(false);
  const triggerTestNotice = signal("");
  const triggerTestError = signal("");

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

  effect(() => {
    const latestBrief = briefs()[0]?.text;
    const groupList = groups();
    if (editing && latestBrief !== undefined && !untracked(briefDirty)) {
      const resolved = resolveRoutineConversationId(
        editing,
        latestBrief,
        groupList,
      );
      brief.set(resolved.body);
      if (!untracked(targetDirty)) {
        targetGroupId.set(resolved.conversationId ?? "");
      }
    }
  });

  function applyRecipe(recipe: StarterRecipe) {
    const resolved = resolveStarterRecipe(recipe, timezone());
    activeRecipeId.set(recipe.id);
    name.set(resolved.name);
    brief.set(resolved.brief);
    briefDirty.set(true);
    if (resolved.schedule) {
      triggerKind.set("schedule");
      scheduleChoice.set(initialScheduleChoice(resolved.schedule));
      freq.set(resolved.schedule.kind);
      if (
        resolved.schedule.kind === "daily" ||
        resolved.schedule.kind === "weekly"
      ) {
        time.set(resolved.schedule.time);
      }
      if (resolved.schedule.kind === "weekly") {
        days.set([...resolved.schedule.days]);
      }
      if (resolved.schedule.kind === "hourly") {
        every.set(resolved.schedule.every);
      }
      if (resolved.schedule.kind === "cron") {
        cron.set(resolved.schedule.cron);
      }
    }
    instructionMode.set("script");
    scriptCode.set(resolved.execution.script);
    selectedWrites.set([...(resolved.execution.writes ?? [])]);
    maxAiCallsText.set(
      resolved.execution.budgets?.maxAiCalls !== undefined
        ? String(resolved.execution.budgets.maxAiCalls)
        : "",
    );
    maxWritesText.set(
      resolved.execution.budgets?.maxWrites !== undefined
        ? String(resolved.execution.budgets.maxWrites)
        : "",
    );
    maxDurationSecText.set(
      resolved.execution.budgets?.maxDurationMs !== undefined
        ? String(Math.round(resolved.execution.budgets.maxDurationMs / 1_000))
        : "",
    );
    verifyReport.set(null);
    verifyError.set("");
  }

  let appliedInitialRecipe = false;
  effect(() => {
    if (!editing && !draft && props.initialRecipe && !appliedInitialRecipe) {
      appliedInitialRecipe = true;
      untracked(() => applyRecipe(props.initialRecipe!));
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
    triggerTestNotice.set("");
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
    triggerTestNotice.set("");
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
      catalogTriggers.set(result.triggers ?? []);
      catalogProviders.set(result.providers ?? []);
      catalogLoaded.set(true);
      if (usesTrigger() && !triggerSlug() && result.triggers.length > 0) {
        selectTriggerItem(result.triggers[0]!);
      }
    } catch (error) {
      if (seq !== catalogSeq) return;
      catalogError.set(problemText(error));
    } finally {
      if (seq === catalogSeq) catalogLoading.set(false);
    }
  }

  effect(() => {
    if (
      usesTrigger() &&
      !untracked(catalogLoaded) &&
      !untracked(catalogLoading)
    ) {
      untracked(() => {
        void loadTriggers(false);
      });
    }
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
    if (!current || !timezone().trim()) return "";
    if (current.kind === "cron") return current.cron;
    return upcomingTimes(current, timezone().trim(), 2);
  };

  const effectiveTriggerMode = (): RoutineTriggerMode | null =>
    effectiveTriggerModeOf(triggerMode(), selectedCatalogItem());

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

  const isRunning = () =>
    Boolean(editing?.runs.some((run) => run.status === "running"));

  const canSaveOp = () =>
    host.state().ops.length === 0 ||
    host.can(editing ? "routines.update" : "routines.create");

  const valid = () =>
    Boolean(
      canSaveOp() &&
        name().trim() &&
        (instructionMode() === "script"
          ? scriptCode().trim()
          : brief().trim()) &&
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

  function addTrigger() {
    if (!usesSchedule()) {
      triggerKind.set("both");
    } else if (!usesTrigger()) {
      triggerKind.set("both");
    }
  }

  function removeScheduleRow() {
    if (usesTrigger()) {
      triggerKind.set("trigger");
    }
  }

  function buildBudgetsPayload(): RoutineScriptBudgets | undefined {
    const maxAiCalls = parsePositiveInt(maxAiCallsText());
    const maxWrites = parsePositiveInt(maxWritesText());
    const maxSeconds = parsePositiveInt(maxDurationSecText());
    const maxDurationMs =
      maxSeconds !== undefined && maxSeconds > 0
        ? maxSeconds * 1_000
        : undefined;
    if (
      maxAiCalls === undefined &&
      maxWrites === undefined &&
      maxDurationMs === undefined
    ) {
      return undefined;
    }
    return {
      ...(maxAiCalls === undefined ? {} : { maxAiCalls }),
      ...(maxWrites === undefined ? {} : { maxWrites }),
      ...(maxDurationMs === undefined ? {} : { maxDurationMs }),
    };
  }

  function buildScriptExecution(): RoutineScriptExecution {
    const budgets = buildBudgetsPayload();
    return {
      mode: "script",
      script: scriptCode(),
      writes: [...selectedWrites()],
      ...(budgets ? { budgets } : {}),
      ...preservedTlaFields,
    };
  }

  function buildTriggerPayloadIfEnabled() {
    return usesTrigger()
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
  }

  function toggleWritePermission(perm: RoutineScriptWrite) {
    const current = selectedWrites();
    if (current.includes(perm)) {
      selectedWrites.set(current.filter((item) => item !== perm));
    } else {
      selectedWrites.set([...current, perm]);
    }
    verifyReport.set(null);
    verifyError.set("");
  }

  const missingDetectedWrites = (): RoutineScriptWrite[] => {
    const report = verifyReport();
    if (!report) return [];
    const declared = new Set(selectedWrites());
    const found = new Set<RoutineScriptWrite>();
    for (const item of report.ast.detectedWrites) {
      if (!declared.has(item.permission)) found.add(item.permission);
    }
    return [...found];
  };

  function grantDetectedWrites() {
    const missing = missingDetectedWrites();
    if (missing.length === 0) return;
    selectedWrites.set([...new Set([...selectedWrites(), ...missing])]);
    void verifyCurrentScript();
  }

  function removeEventRow() {
    if (usesSchedule()) {
      triggerKind.set("schedule");
      triggerTestNotice.set("");
      triggerTestError.set("");
    }
  }

  async function verifyCurrentScript() {
    if (verifying() || !scriptCode().trim()) return;
    verifying.set(true);
    verifyError.set("");
    try {
      const execution: RoutineExecution = buildScriptExecution();
      const triggerPayload =
        usesTrigger() && triggerValid()
          ? buildTriggerPayloadIfEnabled()
          : undefined;
      const report = await host.call<RoutineResults["verifyScript"]>(
        "routines",
        "verifyScript",
        {
          ...(editing ? { routineId: editing.id } : {}),
          name: name().trim() || undefined,
          ...(triggerPayload !== undefined ? { trigger: triggerPayload } : {}),
          execution,
        },
      );
      verifyReport.set(report);
      if (!report.ok && report.errors.length > 0) {
        verifyError.set(report.errors.join("\n"));
      }
    } catch (error) {
      verifyError.set(problemText(error));
    } finally {
      verifying.set(false);
    }
  }

  async function testCurrentTrigger() {
    if (testingTrigger()) return;
    triggerTestNotice.set("");
    triggerTestError.set("");
    if (!triggerValid()) {
      triggerTestError.set(uiText("autoTestTriggerInvalid"));
      return;
    }
    const nextTrigger = buildTriggerPayloadIfEnabled();
    if (!nextTrigger) {
      triggerTestError.set(uiText("autoTestTriggerInvalid"));
      return;
    }
    testingTrigger.set(true);
    try {
      const hasRealScript =
        instructionMode() === "script" && scriptCode().trim().length > 0;
      const execution: RoutineExecution = hasRealScript
        ? buildScriptExecution()
        : { mode: "script", script: NOOP_PROBE_SCRIPT };
      const report = await host.call<RoutineResults["verifyScript"]>(
        "routines",
        "verifyScript",
        {
          ...(editing ? { routineId: editing.id } : {}),
          name: name().trim() || undefined,
          trigger: nextTrigger,
          execution,
        },
      );
      if (hasRealScript) {
        verifyReport.set(report);
        verifyError.set(report.ok ? "" : report.errors.join("\n"));
      }
      if (!report.ok) {
        triggerTestError.set(
          report.errors.join("\n") || uiText("autoTestTriggerInvalid"),
        );
      } else {
        triggerTestNotice.set(uiText("autoTestTriggerPassed"));
      }
    } catch (error) {
      triggerTestError.set(problemText(error));
    } finally {
      testingTrigger.set(false);
    }
  }

  async function save() {
    const selectedSchedule = usesSchedule() ? schedule() : null;
    if ((usesSchedule() && !selectedSchedule) || !valid() || busy()) return;
    busy.set(true);
    submitError.set("");

    const nextTrigger = buildTriggerPayloadIfEnabled();

    const cleanedBrief = stripTargetGroupSuffix(brief());
    const briefText =
      instructionMode() === "script" && !cleanedBrief
        ? name().trim()
        : cleanedBrief;

    const execution: RoutineExecution =
      instructionMode() === "script"
        ? buildScriptExecution()
        : { mode: "prompt" };

    const fields: RoutineFields = {
      name: name().trim(),
      brief: briefText,
      conversationId: targetGroupId() || null,
      timezone: timezone().trim(),
      schedule: selectedSchedule ?? null,
      execution,
      ...(editing
        ? { trigger: nextTrigger }
        : nextTrigger !== null
          ? { trigger: nextTrigger }
          : {}),
    };

    try {
      if (props.draftConfirm) {
        const draftConfirm = props.draftConfirm;
        const result = await host.call<RoutineResults["confirmDraft"]>(
          "routines",
          "confirmDraft",
          {
            conversationId: draftConfirm.conversationId,
            messageId: draftConfirm.messageId,
            edits: {
              ...fields,
              trigger: nextTrigger,
            },
          },
        );
        busy.set(false);
        draftConfirm.onConfirmed?.(result);
        props.onSaved(result.routine.id);
        return;
      }
      const result = await host.call<RoutineResults["create"]>(
        "routines",
        editing ? "update" : "create",
        editing ? { ...fields, routineId: editing.id } : fields,
      );
      busy.set(false);
      props.onSaved(result.routine.id);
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
    } catch (error) {
      busy.set(false);
      submitError.set(problemText(error));
    }
  }

  const triggerSources = () => triggerCatalogSources(catalogTriggers());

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

  const scheduleChoiceOptions: { value: ScheduleChoice; label: string }[] = [
    { value: "daily", label: uiText("autoFreqDaily") },
    { value: "weekdays", label: uiText("autoFreqWeekdays") },
    { value: "weekly", label: uiText("autoFreqCustomDays") },
    { value: "hourly", label: uiText("autoFreqHourly") },
    { value: "cron", label: uiText("autoFreqCron") },
  ];

  const deliverOptions = () => [
    { value: "", label: uiText("autoDefaultChatShort") },
    ...groups().map((g) => ({ value: g.id, label: g.name })),
  ];

  const chipInputStyle = (width?: number) => ({
    height: control.sm,
    ...(width ? { width } : { flex: 1, minWidth: chipMinWidth }),
    paddingHorizontal: space[8],
    borderRadius: radius.md,
    backgroundColor: c().selected,
    borderWidth: border.hair,
    borderColor: c().border,
    color: c().ink,
    placeholderColor: c().faint,
    caretColor: c().ink,
    fontFamily: fontFamily(fonts().mono, nextMonoFont),
    ...textStyle(type("caption")),
  });

  const gateTone = (
    status?: string,
  ): "green" | "red" | "warning" | "strong" => {
    if (status === "passed" || status === "ok") return "green";
    if (status === "failed" || status === "error") return "red";
    if (status === "skipped") return "strong";
    return "warning";
  };

  const gateLabel = (status?: string) => {
    if (status === "passed" || status === "ok") return uiText("autoGatePass");
    if (status === "failed" || status === "error")
      return uiText("autoGateFail");
    if (status === "skipped") return uiText("autoGateSkip");
    return "—";
  };

  return (
    <View
      testID="next-auto-config-view"
      style={{
        width: "100%",
        maxWidth: configMaxWidth,
        gap: space[20],
      }}
    >
      <If when={!editing && !props.draftConfirm}>
        <StarterRecipes
          variant="strip"
          phone={props.phone}
          activeId={activeRecipeId()}
          onSelectRecipe={applyRecipe}
        />
      </If>

      <If when={submitError()}>
        <NextStatusBanner
          testID="next-auto-config-error"
          tone="danger"
          message={submitError()}
        />
      </If>

      {/* Name field */}
      <View style={{ gap: space[4] }}>
        <NextText variant="caption" tone="muted" weight={weight.medium}>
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
            height: nameInputHeight,
            paddingHorizontal: space[12],
            borderRadius: radius.lg,
            backgroundColor: c().canvas,
            borderWidth: border.hair,
            borderColor: c().border,
            color: c().ink,
            placeholderColor: c().faint,
            caretColor: c().ink,
            fontFamily: fontFamily(fonts().interface, nextSansFont),
            ...textStyle(type("body")),
          }}
        />
      </View>

      {/* Triggers Card — Capy sentence-chip rows */}
      <View testID="next-auto-triggers-card" style={{ gap: space[8] }}>
        <View
          style={{
            ...row,
            justifyContent: "space-between",
            alignItems: "flex-end",
            gap: space[12],
          }}
        >
          <View style={{ gap: space[2], flex: 1, minWidth: 0 }}>
            <NextText variant="small" tone="ink" weight={weight.strong}>
              {uiText("autoTriggersTitle")}
            </NextText>
            <NextText variant="caption" tone="muted">
              {uiText("autoTriggersHelper")}
            </NextText>
          </View>
          <If when={triggerKind() !== "both"}>
            <AutoButton
              testID="next-auto-add-trigger-btn"
              label={uiText("autoAddTrigger")}
              icon="plus"
              variant="quiet"
              compact
              onPress={addTrigger}
            />
          </If>
        </View>

        <View
          style={{
            backgroundColor: c().canvas,
            borderWidth: border.hair,
            borderColor: c().border,
            borderRadius: radius.lg,
            borderCurve: "continuous",
            overflow: "hidden",
          }}
        >
          {/* Schedule Sentence-Chip Row */}
          <If when={usesSchedule()}>
            <View
              testID="next-auto-trigger-row-schedule"
              style={{
                paddingVertical: space[8],
                paddingHorizontal: space[12],
                minHeight: triggerRowMinHeight,
                justifyContent: "center",
                gap: space[8],
              }}
            >
              <View
                style={{
                  ...row,
                  justifyContent: "space-between",
                  gap: space[8],
                  flexWrap: "wrap",
                }}
              >
                <View
                  style={{
                    ...row,
                    gap: space[8],
                    flexWrap: "wrap",
                    flex: 1,
                    minWidth: 0,
                  }}
                >
                  <KubaiIcon name="routines" sm tone="muted" />
                  <NextText variant="caption" tone="muted">
                    {uiText("autoOnASchedule")}
                  </NextText>

                  <View style={{ width: freqSelectWidth, flexShrink: 0 }}>
                    <NextSelect
                      testID="next-auto-freq-select"
                      label={uiText("scheduleFrequency")}
                      fullWidth
                      value={scheduleChoice()}
                      options={scheduleChoiceOptions}
                      onChange={(value) => {
                        const choice = value as ScheduleChoice;
                        scheduleChoice.set(choice);
                        freq.set(scheduleKindFromChoice(choice));
                        if (choice === "weekdays") {
                          days.set([1, 2, 3, 4, 5]);
                        }
                      }}
                    />
                  </View>

                  <If when={freq() === "daily" || freq() === "weekly"}>
                    <NextText variant="caption" tone="muted">
                      {uiText("autoScheduleAt")}
                    </NextText>
                    <ChipTimeField
                      accessibilityLabel={uiText("time")}
                      value={time()}
                      hourCycle="h23"
                      onChange={(val) => time.set(val)}
                    />
                  </If>

                  <If when={freq() === "hourly"}>
                    <NextText variant="caption" tone="muted">
                      {uiText("autoScheduleEvery")}
                    </NextText>
                    <View style={{ width: hourlySelectWidth, flexShrink: 0 }}>
                      <NextSelect
                        testID="next-auto-hourly-select"
                        label={uiText("repeatEvery")}
                        fullWidth
                        value={String(every())}
                        options={HOURLY_STEPS.map((step) => ({
                          value: String(step),
                          label:
                            step === 1
                              ? uiText("intervalHour")
                              : uiText("intervalHours", { hours: step }),
                        }))}
                        onChange={(v) => every.set(Number(v) as HourlyStep)}
                      />
                    </View>
                  </If>

                  <If when={freq() === "cron"}>
                    <Input
                      testID="next-auto-cron-input"
                      accessibilityLabel={uiText("cronExpression")}
                      value={cron()}
                      placeholder="0 9 * * *"
                      onChange={({ value }) => cron.set(value)}
                      style={chipInputStyle(cronChipWidth)}
                    />
                  </If>

                  <NextText variant="caption" tone="muted">
                    {uiText("autoScheduleIn")}
                  </NextText>
                  <View style={{ width: tzChipWidth, flexShrink: 0 }}>
                    <NextSelect
                      testID="next-auto-tz-select"
                      label={uiText("autoTimezoneLabel")}
                      fullWidth
                      value={timezone()}
                      options={zoneOptions()}
                      onChange={(v) => timezone.set(v)}
                    />
                  </View>
                </View>

                <If when={usesTrigger()}>
                  <AutoIconButton
                    testID="next-auto-remove-schedule-btn"
                    icon="close"
                    label={uiText("autoRemoveTrigger")}
                    onPress={removeScheduleRow}
                  />
                </If>
              </View>

              {/* Inline Custom Weekday Pills */}
              <If when={scheduleChoice() === "weekly"}>
                <View style={{ ...row, gap: space[4], paddingLeft: space[20] }}>
                  <Each of={WEEKDAY_PILLS} key={(d) => String(d.day)}>
                    {(pill) => {
                      const active = () => days().includes(pill().day);
                      const label = () =>
                        formatLocale().startsWith("zh") ? pill().zh : pill().en;
                      return (
                        <View
                          testID={`next-auto-day-${pill().day}`}
                          role="button"
                          accessibilityLabel={label()}
                          accessibilityState={{ selected: active() }}
                          onPress={() => toggleDay(pill().day)}
                          focusVisibleStyle={focusRing(c())}
                          style={{
                            width: dayChipSize,
                            height: dayChipSize,
                            borderRadius: radius.md,
                            alignItems: "center",
                            justifyContent: "center",
                            backgroundColor: active()
                              ? c().button
                              : c().selected,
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

              <If when={scheduleError() || nextRunPreview()}>
                <View style={{ paddingLeft: space[20] }}>
                  <If
                    when={scheduleError()}
                    else={
                      <NextText variant="caption" tone="faint" mono tabular>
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
            </View>
          </If>

          {/* Event / Webhook / Watch Sentence-Chip Row */}
          <If when={usesTrigger()}>
            <View
              testID="next-auto-trigger-row-event"
              style={{
                paddingVertical: space[8],
                paddingHorizontal: space[12],
                minHeight: triggerRowMinHeight,
                borderTopWidth: usesSchedule() ? border.hair : 0,
                borderTopColor: c().border,
                gap: space[8],
              }}
            >
              <View
                style={{
                  ...row,
                  justifyContent: "space-between",
                  gap: space[8],
                  flexWrap: "wrap",
                }}
              >
                <View
                  style={{
                    ...row,
                    gap: space[8],
                    flexWrap: "wrap",
                    flex: 1,
                    minWidth: 0,
                  }}
                >
                  <KubaiIcon
                    name={
                      triggerProvider() === "webhook"
                        ? "globe"
                        : triggerProvider() === "watch"
                          ? "terminal"
                          : "workflow"
                    }
                    sm
                    tone="muted"
                  />
                  <NextText variant="caption" tone="muted">
                    {uiText("autoWhenTrigger")}
                  </NextText>

                  <If
                    when={triggerSources().length > 0}
                    else={
                      <NextText variant="caption" tone="faint">
                        {catalogLoading() ? uiText("loadingRoutines") : "—"}
                      </NextText>
                    }
                  >
                    <View style={{ width: providerSelectWidth, flexShrink: 0 }}>
                      <NextSelect
                        testID="next-auto-provider-select"
                        label={uiText("autoTriggerProviderLabel")}
                        fullWidth
                        value={`${triggerProvider()}::${triggerSource()}`}
                        options={triggerSources().map((src) => ({
                          value: `${src.provider}::${src.source}`,
                          label: src.label,
                        }))}
                        onChange={(value) => {
                          const [provider = "", source = ""] =
                            value.split("::");
                          selectSourceKey(provider, source);
                        }}
                      />
                    </View>
                  </If>

                  <If when={eventsForSource().length > 0}>
                    <NextText variant="caption" tone="muted">
                      {uiText("autoFiresTrigger")}
                    </NextText>
                    <View style={{ width: eventSelectWidth, flexShrink: 0 }}>
                      <NextSelect
                        testID="next-auto-event-select"
                        label={uiText("autoTriggerEventLabel")}
                        fullWidth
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
                          const match = eventsForSource().find(
                            (item) => item.trigger === slug,
                          );
                          if (match) selectTriggerItem(match);
                        }}
                      />
                    </View>
                  </If>
                </View>

                <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
                  <AutoButton
                    testID="next-auto-test-trigger-btn"
                    label={uiText("autoTestTrigger")}
                    variant="secondary"
                    compact
                    disabled={testingTrigger()}
                    onPress={() => void testCurrentTrigger()}
                  />
                  <If when={usesSchedule()}>
                    <AutoIconButton
                      testID="next-auto-remove-event-btn"
                      icon="close"
                      label={uiText("autoRemoveTrigger")}
                      onPress={removeEventRow}
                    />
                  </If>
                </View>
              </View>

              <If when={triggerTestNotice()}>
                <NextText variant="caption" tone="green">
                  {triggerTestNotice()}
                </NextText>
              </If>
              <If when={triggerTestError()}>
                <NextText variant="caption" tone="red">
                  {triggerTestError()}
                </NextText>
              </If>

              <If when={catalogError()}>
                <NextStatusBanner
                  tone="danger"
                  compact
                  message={catalogError()}
                />
              </If>

              {/* Provider setup warnings (preserves existing testIDs) */}
              <If when={providerIssues().length > 0}>
                <View style={{ gap: space[8] }}>
                  <Each of={providerIssues()} key={(item) => item.provider}>
                    {(issue) => {
                      const pName = () => providerLabel(issue().provider);
                      const settingsAction = () =>
                        props.onOpenPluginSettings ?? props.onOpenPlugins;
                      const pluginsAction = () =>
                        props.onOpenPlugins ?? props.onOpenPluginSettings;
                      const detail = () => {
                        switch (issue().status) {
                          case "needs_key":
                            return {
                              title: uiText("triggerProviderNeedsKey", {
                                provider: pName(),
                              }),
                              description: uiText(
                                "triggerProviderNeedsKeyHint",
                              ),
                              onAction: settingsAction(),
                              actionLabel: settingsAction()
                                ? uiText("triggerOpenPluginSettings")
                                : "",
                            };
                          case "key_rejected":
                            return {
                              title: uiText("triggerProviderKeyRejected", {
                                provider: pName(),
                              }),
                              description:
                                issue().error?.trim() ||
                                uiText("triggerProviderKeyRejectedHint"),
                              onAction: settingsAction(),
                              actionLabel: settingsAction()
                                ? uiText("triggerOpenPluginSettings")
                                : "",
                            };
                          case "disabled":
                            return {
                              title: uiText("triggerProviderDisabled", {
                                provider: pName(),
                              }),
                              description: uiText(
                                "triggerProviderDisabledHint",
                              ),
                              onAction: settingsAction(),
                              actionLabel: settingsAction()
                                ? uiText("triggerOpenPluginSettings")
                                : "",
                            };
                          case "error":
                            return {
                              title: uiText("triggerProviderError", {
                                provider: pName(),
                              }),
                              description:
                                issue().error?.trim() ||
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
                            <NextStatusBanner
                              testID={`next-auto-provider-warning-${issue().provider}`}
                              tone="warning"
                              compact
                              title={info().title}
                              detail={info().description}
                              trailing={
                                info().actionLabel ? (
                                  <AutoButton
                                    testID={`next-auto-provider-open-${issue().provider}`}
                                    label={info().actionLabel}
                                    variant="secondary"
                                    compact
                                    onPress={() => info().onAction?.()}
                                  />
                                ) : undefined
                              }
                            />
                          )}
                        </If>
                      );
                    }}
                  </Each>
                </View>
              </If>

              {/* Optional account & dynamic config fields */}
              <If when={showAccountPicker()}>
                <View style={{ ...row, gap: space[8], alignItems: "center" }}>
                  <NextText variant="caption" tone="muted">
                    {uiText("triggerAccount")}
                  </NextText>
                  <View style={{ flex: 1, minWidth: accountSelectMinWidth }}>
                    <NextSelect
                      label={uiText("triggerAccount")}
                      value={triggerAccountId() ?? ""}
                      options={accountOptions().map((opt) => ({
                        value: opt.id,
                        label: opt.label,
                      }))}
                      onChange={(val) => triggerAccountId.set(val || null)}
                    />
                  </View>
                </View>
              </If>

              <If when={triggerFields().length > 0}>
                <View style={{ gap: space[8] }}>
                  <Each of={triggerFields()} key={(field) => field.key}>
                    {(field) => {
                      const err = () => triggerFieldError(field());
                      return (
                        <View style={{ gap: space[2] }}>
                          <NextText variant="caption" tone="muted">
                            {field().title}
                          </NextText>
                          <If
                            when={field().kind === "enum"}
                            else={
                              <Input
                                accessibilityLabel={field().title}
                                value={
                                  triggerDrafts()[field().key] ??
                                  String(triggerConfig()[field().key] ?? "")
                                }
                                placeholder={field().placeholder}
                                onChange={({ value }) => {
                                  if (field().kind === "string") {
                                    updateConfigField(field().key, value);
                                  } else {
                                    updateDraftField(field().key, value);
                                  }
                                }}
                                style={chipInputStyle()}
                              />
                            }
                          >
                            <NextSelect
                              label={field().title}
                              value={
                                enumSelectionValue(
                                  field(),
                                  triggerConfig()[field().key],
                                ) ?? ""
                              }
                              options={(field().options ?? []).map((opt) => ({
                                value: opt.value,
                                label: opt.label,
                              }))}
                              onChange={(v) =>
                                updateConfigField(field().key, v)
                              }
                            />
                          </If>
                          <If when={err()}>
                            <NextText variant="caption" tone="red">
                              {err()}
                            </NextText>
                          </If>
                        </View>
                      );
                    }}
                  </Each>
                </View>
              </If>

              <If when={pollingError()}>
                <NextText variant="caption" tone="red">
                  {pollingError()}
                </NextText>
              </If>

              {/* Inline Webhook management panel */}
              <If
                when={
                  editing &&
                  triggerProvider() === "webhook" &&
                  editing.trigger?.provider === "webhook"
                }
              >
                <View
                  style={{
                    borderTopWidth: border.hair,
                    borderTopColor: c().border,
                    paddingTop: space[12],
                  }}
                >
                  <NextWebhookPanel routine={editing!} />
                </View>
              </If>
            </View>
          </If>
        </View>
      </View>

      {/* Instructions Composer Card */}
      <View testID="next-auto-instructions-card" style={{ gap: space[8] }}>
        <View
          style={{
            ...row,
            justifyContent: "space-between",
            alignItems: "flex-end",
            gap: space[12],
            flexWrap: "wrap",
          }}
        >
          <View style={{ gap: space[2], flex: 1, minWidth: 0 }}>
            <NextText variant="small" tone="ink" weight={weight.strong}>
              {uiText("autoInstructionsTitle")}
            </NextText>
            <NextText variant="caption" tone="muted">
              {uiText("autoInstructionsHelper")}
            </NextText>
          </View>

          {/* Quiet Prompt | ESM Script toggle */}
          <View
            role="tablist"
            style={{
              ...row,
              gap: space[2],
              padding: space[2],
              borderRadius: radius.md,
              backgroundColor: el().recessed,
              borderWidth: border.hair,
              borderColor: c().border,
            }}
          >
            {(
              [
                { key: "prompt", label: uiText("autoModePrompt") },
                { key: "script", label: uiText("autoModeScript") },
              ] as const
            ).map((opt) => (
              <View
                testID={`next-auto-mode-${opt.key}`}
                role="tab"
                accessibilityLabel={opt.label}
                accessibilityState={{
                  selected: instructionMode() === opt.key,
                }}
                onPress={() => instructionMode.set(opt.key)}
                style={{
                  ...row,
                  height: control.sm,
                  paddingHorizontal: space[8],
                  borderRadius: radius.sm,
                  backgroundColor:
                    instructionMode() === opt.key ? c().canvas : "transparent",
                  cursor: "pointer",
                }}
              >
                <NextText
                  variant="caption"
                  tone={instructionMode() === opt.key ? "ink" : "muted"}
                  weight={
                    instructionMode() === opt.key
                      ? weight.strong
                      : weight.regular
                  }
                >
                  {opt.label}
                </NextText>
              </View>
            ))}
          </View>
        </View>

        <View
          style={{
            ...el().composerStyle,
            borderRadius: radius.lg,
            borderCurve: "continuous",
            overflow: "hidden",
          }}
        >
          <If
            when={instructionMode() === "script"}
            else={
              <Input
                testID="next-auto-brief-input"
                accessibilityLabel={uiText("autoInstructionsTitle")}
                multiline
                value={brief()}
                placeholder={uiText("autoFieldBriefPlaceholder")}
                onChange={({ value }) => {
                  briefDirty.set(true);
                  brief.set(value);
                }}
                style={{
                  width: "100%",
                  minHeight: composerTextareaHeight,
                  paddingVertical: space[12],
                  paddingHorizontal: space[16],
                  backgroundColor: c().canvas,
                  color: c().ink,
                  placeholderColor: c().faint,
                  caretColor: c().ink,
                  fontFamily: fontFamily(fonts().interface, nextSansFont),
                  ...textStyle(type("small")),
                }}
              />
            }
          >
            <View style={{ backgroundColor: c().canvas }}>
              <Input
                testID="next-auto-script-input"
                accessibilityLabel={uiText("autoModeScript")}
                multiline
                value={scriptCode()}
                placeholder={uiText("autoScriptPlaceholder")}
                onChange={({ value }) => {
                  scriptCode.set(value);
                  verifyReport.set(null);
                  verifyError.set("");
                }}
                style={{
                  width: "100%",
                  minHeight: composerTextareaHeight,
                  paddingVertical: space[12],
                  paddingHorizontal: space[16],
                  backgroundColor: c().canvas,
                  color: c().ink,
                  placeholderColor: c().faint,
                  caretColor: c().ink,
                  fontFamily: fontFamily(fonts().mono, nextMonoFont),
                  ...textStyle(type("caption")),
                }}
              />
              {/* Write permissions & budgets (script mode) */}
              <View
                testID="next-auto-script-permissions"
                style={{
                  paddingVertical: space[8],
                  paddingHorizontal: space[12],
                  borderTopWidth: border.hair,
                  borderTopColor: c().border,
                  gap: space[8],
                }}
              >
                <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
                  <NextText
                    variant="caption"
                    tone="muted"
                    weight={weight.medium}
                  >
                    {uiText("autoWritePermissions")}
                  </NextText>
                  <Each of={ROUTINE_SCRIPT_WRITES} key={(perm) => perm}>
                    {(perm) => {
                      const active = () => selectedWrites().includes(perm());
                      return (
                        <View
                          testID={`next-auto-write-${perm()}`}
                          role="checkbox"
                          accessibilityLabel={perm()}
                          accessibilityState={{ checked: active() }}
                          onPress={() => toggleWritePermission(perm())}
                          focusVisibleStyle={focusRing(c())}
                          style={{
                            ...row,
                            height: control.sm,
                            paddingHorizontal: space[8],
                            borderRadius: radius.md,
                            backgroundColor: active()
                              ? c().button
                              : el().recessed,
                            cursor: "pointer",
                          }}
                        >
                          <NextText
                            variant="caption"
                            tone={active() ? "buttonInk" : "muted"}
                            mono
                          >
                            {perm()}
                          </NextText>
                        </View>
                      );
                    }}
                  </Each>
                </View>

                <View style={{ ...row, gap: space[12], flexWrap: "wrap" }}>
                  <NextText
                    variant="caption"
                    tone="muted"
                    weight={weight.medium}
                  >
                    {uiText("autoBudgetsLabel")}
                  </NextText>
                  <View style={{ ...row, gap: space[4] }}>
                    <NextText variant="caption" tone="faint">
                      {uiText("autoBudgetMaxAi")}
                    </NextText>
                    <Input
                      testID="next-auto-budget-ai"
                      accessibilityLabel={uiText("autoBudgetMaxAi")}
                      value={maxAiCallsText()}
                      placeholder="10"
                      onChange={({ value }) => maxAiCallsText.set(value)}
                      style={chipInputStyle(budgetInputWidth)}
                    />
                  </View>
                  <View style={{ ...row, gap: space[4] }}>
                    <NextText variant="caption" tone="faint">
                      {uiText("autoBudgetMaxWrites")}
                    </NextText>
                    <Input
                      testID="next-auto-budget-writes"
                      accessibilityLabel={uiText("autoBudgetMaxWrites")}
                      value={maxWritesText()}
                      placeholder="20"
                      onChange={({ value }) => maxWritesText.set(value)}
                      style={chipInputStyle(budgetInputWidth)}
                    />
                  </View>
                  <View style={{ ...row, gap: space[4] }}>
                    <NextText variant="caption" tone="faint">
                      {uiText("autoBudgetMaxSeconds")}
                    </NextText>
                    <Input
                      testID="next-auto-budget-duration"
                      accessibilityLabel={uiText("autoBudgetMaxSeconds")}
                      value={maxDurationSecText()}
                      placeholder="300"
                      onChange={({ value }) => maxDurationSecText.set(value)}
                      style={chipInputStyle(budgetInputWidth)}
                    />
                  </View>
                </View>

                <If when={missingDetectedWrites().length > 0}>
                  <View
                    testID="next-auto-writes-suggest"
                    style={{
                      ...row,
                      justifyContent: "space-between",
                      gap: space[8],
                      paddingVertical: space[4],
                      paddingHorizontal: space[8],
                      borderRadius: radius.md,
                      backgroundColor: c().warningFill,
                      flexWrap: "wrap",
                    }}
                  >
                    <NextText variant="caption" tone="warningInk" mono>
                      {uiText("autoDetectedWritesHint", {
                        writes: missingDetectedWrites().join(", "),
                      })}
                    </NextText>
                    <AutoButton
                      testID="next-auto-grant-detected-writes"
                      label={uiText("autoGrantDetectedWrites")}
                      variant="secondary"
                      compact
                      onPress={grantDetectedWrites}
                    />
                  </View>
                </If>
              </View>

              {/* 3-gate verification strip */}
              <View
                testID="next-auto-verify-strip"
                style={{
                  ...row,
                  justifyContent: "space-between",
                  paddingVertical: space[8],
                  paddingHorizontal: space[12],
                  borderTopWidth: border.hair,
                  borderTopColor: c().border,
                  gap: space[8],
                  flexWrap: "wrap",
                }}
              >
                <View
                  style={{
                    ...row,
                    gap: space[8],
                    flexWrap: "wrap",
                    flexShrink: 1,
                    minWidth: 0,
                  }}
                >
                  <View style={{ ...row, gap: space[4] }}>
                    <StatusDot
                      tone={gateTone(
                        verifyReport()
                          ? verifyReport()!.ast.ok
                            ? "passed"
                            : "failed"
                          : undefined,
                      )}
                    />
                    <NextText variant="caption" tone="muted" mono>
                      {`${uiText("autoGateAst")}: ${gateLabel(verifyReport() ? (verifyReport()!.ast.ok ? "passed" : "failed") : undefined)}`}
                    </NextText>
                  </View>
                  <View style={{ ...row, gap: space[4] }}>
                    <StatusDot
                      tone={gateTone(
                        verifyReport()
                          ? verifyReport()!.tla.skipped
                            ? "skipped"
                            : verifyReport()!.tla.ok
                              ? "passed"
                              : "failed"
                          : undefined,
                      )}
                    />
                    <NextText variant="caption" tone="muted" mono>
                      {`${uiText("autoGateTla")}: ${gateLabel(
                        verifyReport()
                          ? verifyReport()!.tla.skipped
                            ? "skipped"
                            : verifyReport()!.tla.ok
                              ? "passed"
                              : "failed"
                          : undefined,
                      )}`}
                    </NextText>
                  </View>
                  <View style={{ ...row, gap: space[4] }}>
                    <StatusDot
                      tone={gateTone(
                        verifyReport()?.dryRun
                          ? verifyReport()!.dryRun!.ok
                            ? "passed"
                            : "failed"
                          : undefined,
                      )}
                    />
                    <NextText variant="caption" tone="muted" mono>
                      {`${uiText("autoGateDryRun")}: ${gateLabel(verifyReport()?.dryRun ? (verifyReport()!.dryRun!.ok ? "passed" : "failed") : undefined)}`}
                    </NextText>
                  </View>
                </View>

                <AutoButton
                  testID="next-auto-verify-script-btn"
                  label={uiText("autoVerifyScript")}
                  variant="secondary"
                  compact
                  disabled={verifying() || !scriptCode().trim()}
                  onPress={() => void verifyCurrentScript()}
                />
              </View>
              <If when={verifyError()}>
                <View
                  style={{
                    paddingHorizontal: space[12],
                    paddingBottom: space[8],
                  }}
                >
                  <NextText variant="caption" tone="red">
                    {verifyError()}
                  </NextText>
                </View>
              </If>
            </View>
          </If>

          {/* Docked 36px Composer Footer */}
          <View
            style={{
              ...row,
              justifyContent: "space-between",
              minHeight: composerFooterHeight,
              paddingVertical: space[4],
              paddingHorizontal: space[12],
              backgroundColor: el().recessed,
              borderTopWidth: border.hair,
              borderTopColor: c().border,
              gap: space[8],
              flexWrap: "wrap",
            }}
          >
            <View
              style={{
                ...row,
                gap: space[8],
                flexWrap: "wrap",
                flexShrink: 1,
                minWidth: 0,
              }}
            >
              {/* Captain pill */}
              <View
                style={{
                  ...row,
                  height: control.sm,
                  paddingHorizontal: space[8],
                  gap: space[4],
                  borderRadius: radius.md,
                  backgroundColor: c().selected,
                }}
              >
                <CaptainBloomAvatar size={avatar.sm} />
                <NextText variant="caption" tone="ink" weight={weight.medium}>
                  Captain
                </NextText>
              </View>

              {/* Deliver to pill */}
              <View style={{ ...row, gap: space[4], alignItems: "center" }}>
                <NextText variant="caption" tone="muted">
                  {uiText("autoDeliverTo")}
                </NextText>
                <View style={{ width: deliverSelectWidth, flexShrink: 0 }}>
                  <NextSelect
                    testID="next-auto-deliver-select"
                    label={uiText("autoTargetAgentLabel")}
                    fullWidth
                    value={targetGroupId()}
                    options={deliverOptions()}
                    onChange={(v) => {
                      targetDirty.set(true);
                      targetGroupId.set(v);
                    }}
                  />
                </View>
              </View>
            </View>

            <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
              <If when={editing}>
                <AutoButton
                  testID="next-auto-delete-btn"
                  label={
                    confirmDelete()
                      ? uiText("autoDeleteConfirmBtn")
                      : uiText("autoDeleteShort")
                  }
                  variant="danger"
                  compact
                  disabled={
                    busy() || isRunning() || !host.can("routines.delete")
                  }
                  onPress={() => void remove()}
                />
              </If>
              <AutoButton
                testID="next-auto-cancel-btn"
                label={uiText("autoCancelBtn")}
                variant="quiet"
                compact
                disabled={busy()}
                onPress={props.onCancel}
              />
              <If when={busy()}>
                <NextSpinner size={icon.sm} tone="muted" />
              </If>
              <AutoButton
                testID="next-auto-save-btn"
                label={
                  props.draftConfirm
                    ? uiText("autoDraftConfirmSave")
                    : editing
                      ? uiText("autoSaveShort")
                      : uiText("autoCreateBtn")
                }
                variant="primary"
                compact
                disabled={!valid() || busy()}
                onPress={() => void save()}
              />
            </View>
          </View>
        </View>

        {/* Inline Gate 3 Dry-Run Pipeline Spine preview */}
        <If
          when={
            instructionMode() === "script" ? verifyReport()?.dryRun : undefined
          }
        >
          {(dryRun) => {
            const summary = () => dryRun().summary;
            const outcomeText = () =>
              summary().proposedOutcome.status === "sent"
                ? uiText("autoDryRunSent", {
                    title: (
                      summary().proposedOutcome as {
                        status: "sent";
                        title: string;
                      }
                    ).title,
                  })
                : uiText("autoDryRunNoNews");
            return (
              <View
                testID="next-auto-dryrun-preview"
                style={{
                  gap: space[12],
                  paddingTop: space[8],
                }}
              >
                <View
                  style={{
                    ...row,
                    justifyContent: "space-between",
                    gap: space[8],
                    flexWrap: "wrap",
                  }}
                >
                  <NextText variant="small" tone="ink" weight={weight.strong}>
                    {uiText("autoDryRunPreviewTitle")}
                  </NextText>
                  <NextText variant="caption" tone="muted" mono tabular>
                    {[
                      `${dryRun().durationMs}ms`,
                      outcomeText(),
                      summary().proposedWrites.length > 0
                        ? uiText("autoDryRunProposedWrites", {
                            count: summary().proposedWrites.length,
                          })
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </NextText>
                </View>

                <PipelineSpine
                  testID="next-auto-dryrun-spine"
                  idPrefix="next-auto-dryrun"
                  spine={buildSpineFromDryRun(summary())}
                />
              </View>
            );
          }}
        </If>
      </View>
    </View>
  );
}
