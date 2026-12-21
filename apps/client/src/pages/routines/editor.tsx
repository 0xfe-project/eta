import type {
  RoutineExecution,
  RoutineFields,
  RoutineInfo,
  RoutineResults,
  RoutineSchedule,
  RoutineScriptBudgets,
  RoutineScriptExecution,
  RoutineScriptWrite,
  RoutineTrigger,
  RoutineTriggerMode,
  ScriptVerificationReport,
  TriggerCatalogItem,
  TriggerProviderStatus,
} from "@eta/client-contracts";
import type { JSX } from "nsh";
import type { RoutineDraftConfirmSpec } from "../../shared/routines/automations";
import type {
  StarterRecipe,
  StarterRecipeId,
} from "../../shared/routines/recipes";
import { HOURLY_STEPS, ROUTINE_SCRIPT_WRITES } from "@eta/client-contracts";
import { effect, signal, untracked, View } from "nsh";
import { Input } from "nsh/base";
import {
  ActionItem,
  ActionMenu,
  Button,
  colors,
  dialogWidth,
  Field,
  focusRing,
  Fonts,
  grow,
  Icon,
  Label,
  Modal,
  monoFontFamily,
  row,
  SmoothScroll,
  textFaces,
  textStyle,
} from "../../components";
import {
  border,
  control as controlHeight,
  icon,
  opacity,
  space,
  weight,
} from "../../components/tokens";
import { formatLocale, uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { problemText } from "../../services/problem-text";
import {
  resolveRoutineConversationId,
  stripTargetGroupSuffix,
} from "../../shared/routines/automations";
import { resolveStarterRecipe } from "../../shared/routines/recipes";
import { buildSpineFromDryRun } from "../../shared/routines/spine";
import { Segmented, TimeField } from "../../ui";
import { RoutineStatusDot } from "./mono-kubai-icon";
import { PipelineSpine } from "./pipeline-spine";
import { timeZones, upcomingTimes, weekday } from "./schedule";
import { StarterRecipes } from "./starter-recipes";
import {
  buildTriggerConfigPayload,
  initialTriggerConfigState,
  parseTriggerConfigSchema,
  validateTriggerField,
} from "./trigger-config";
import { EditorSelect, PhoneSelect, TriggerSection } from "./trigger-fields";

type RoutineTriggerKind = "schedule" | "trigger" | "both";
type InstructionMode = "prompt" | "script";

const MAX_POLL_MINUTES = 7 * 24 * 60;

/** The time of day beside the frequency. */
const timeFieldWidth = { sheet: 140, tablet: 112, desktop: 116 } as const;
/** The phone sheet's frequency and interval selects. */
const frequencyWidth = { cron: 152, other: 120 } as const;
/** The cron expression field. */
const cronWidth = 160;
/** The time zone field. */
const timezoneWidth = { tablet: 240, desktop: 368 } as const;
/** The brief: in the phone sheet when editing or creating, and on wider screens. */
const briefHeight = { edit: 96, create: 124, wide: 112 } as const;
/** Script editor minimum height. */
const scriptHeight = 160;
/** Budget input width. */
const budgetInputWidth = 72;
/** The inline form's column matching Prototype v5 `.ed-wrap`. */
const formWidth = 680;
/** Default noop probe script used when testing a trigger in Prompt mode. */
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

export function RoutineEditor(props: {
  phone: boolean;
  inline?: boolean;
  tablet?: boolean;
  item?: RoutineInfo;
  draftConfirm?: RoutineDraftConfirmSpec;
  brief?: string;
  initialRecipe?: StarterRecipe | null;
  onPlugins?: () => void;
  onPluginSettings?: () => void;
  onClose: () => void;
  onSave: (id: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const type = textFaces();
  const fonts = Fonts();

  const draft = props.item ? null : (props.draftConfirm?.draft ?? null);

  const groups = () =>
    host
      .conversations()
      .filter((item) => item.kind === "group" && !item.archived);

  const initialResolved = resolveRoutineConversationId(
    props.item,
    props.brief ?? "",
    groups(),
  );

  const name = signal(props.item?.name ?? draft?.name ?? "");
  const brief = signal(
    props.item ? initialResolved.body : (draft?.brief ?? props.brief ?? ""),
  );
  const briefDirty = signal(Boolean(draft));
  const targetGroupId = signal<string>(
    props.item
      ? (initialResolved.conversationId ?? "")
      : (draft?.conversationId ?? initialResolved.conversationId ?? ""),
  );
  const targetDirty = signal(false);

  const existingSchedule = props.item?.schedule ?? draft?.schedule ?? null;
  const existingTrigger = props.item?.trigger ?? draft?.trigger ?? null;
  const initialKind: RoutineTriggerKind =
    existingSchedule !== null && existingTrigger !== null
      ? "both"
      : existingTrigger !== null
        ? "trigger"
        : "schedule";
  const triggerKind = signal<RoutineTriggerKind>(initialKind);

  const kind = signal<RoutineSchedule["kind"]>(
    existingSchedule?.kind ?? "weekly",
  );
  const at = signal(
    existingSchedule?.kind === "daily" || existingSchedule?.kind === "weekly"
      ? existingSchedule.time
      : "08:00",
  );
  const days = signal<number[]>(
    existingSchedule?.kind === "weekly" ? [...existingSchedule.days] : [1],
  );
  const every = signal<(typeof HOURLY_STEPS)[number]>(
    existingSchedule?.kind === "hourly" ? existingSchedule.every : 1,
  );
  const cron = signal(
    existingSchedule?.kind === "cron" ? existingSchedule.cron : "",
  );
  const kinds = {
    daily: "dailySchedule",
    weekly: "weeklySchedule",
    hourly: "hourlySchedule",
    cron: "cronSchedule",
  } as const;

  const existingExecution = props.item?.execution ?? draft?.execution ?? null;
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

  const instructionMode = signal<InstructionMode>(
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
  const testingTrigger = signal(false);
  const triggerTestNotice = signal("");
  const triggerTestError = signal("");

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

  const timezone = signal(
    props.item?.timezone ??
      draft?.timezone ??
      new Intl.DateTimeFormat().resolvedOptions().timeZone ??
      "UTC",
  );
  const busy = signal(false);

  effect(() => {
    const incomingBrief = props.brief;
    const item = props.item;
    const groupList = groups();
    if (item && incomingBrief !== undefined && !untracked(briefDirty)) {
      const resolved = resolveRoutineConversationId(
        item,
        incomingBrief,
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
      kind.set(resolved.schedule.kind);
      if (
        resolved.schedule.kind === "daily" ||
        resolved.schedule.kind === "weekly"
      ) {
        at.set(resolved.schedule.time);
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
    if (!props.item && !draft && props.initialRecipe && !appliedInitialRecipe) {
      appliedInitialRecipe = true;
      untracked(() => applyRecipe(props.initialRecipe!));
    }
  });

  const usesSchedule = () => triggerKind() !== "trigger";
  const usesTrigger = () => triggerKind() !== "schedule";

  function schedule(): RoutineSchedule | undefined {
    switch (kind()) {
      case "daily":
      case "weekly": {
        if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(at().trim())) return undefined;
        if (kind() === "daily") return { kind: "daily", time: at().trim() };
        if (days().length) {
          return {
            kind: "weekly",
            time: at().trim(),
            days: [...days()].sort(),
          };
        }
        return undefined;
      }
      case "hourly":
        return { kind: "hourly", every: every() };
      case "cron":
        if (cron().trim().split(/\s+/).length === 5) {
          return { kind: "cron", cron: cron().trim() };
        }
        return undefined;
    }
  }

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

  function selectProvider(provider: string) {
    if (triggerProvider() === provider) return;
    triggerProvider.set(provider);
    triggerSource.set("");
    triggerSlug.set("");
    triggerAccountId.set(null);
    triggerMode.set(null);
    pollingIntervalText.set("");
    triggerConfig.set({});
    triggerDrafts.set({});
    triggerTouched.set({});
    triggerConfigEdited.set(false);
    triggerTestNotice.set("");
    triggerTestError.set("");

    const sources = [
      ...new Set(
        catalogTriggers()
          .filter((item) => item.provider === provider)
          .map((item) => item.source),
      ),
    ];
    if (sources.length === 1) selectSource(sources[0]!);
  }

  function selectSource(source: string) {
    if (triggerSource() === source) return;
    triggerSource.set(source);
    triggerSlug.set("");
    triggerAccountId.set(null);
    triggerMode.set(null);
    pollingIntervalText.set("");
    triggerConfig.set({});
    triggerDrafts.set({});
    triggerTouched.set({});
    triggerConfigEdited.set(false);
    triggerTestNotice.set("");
    triggerTestError.set("");

    const provider = triggerProvider();
    const matched = catalogTriggers().filter(
      (item) => item.provider === provider && item.source === source,
    );
    if (matched.length === 1) selectTriggerItem(matched[0]!);
  }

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
    triggerTestError.set("");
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
      const providers = Array.isArray(result.providers) ? result.providers : [];
      catalogTriggers.set(items);
      catalogProviders.set(providers);
      catalogLoaded.set(true);

      const matched = items.find(
        (item) =>
          item.provider === untracked(triggerProvider) &&
          item.source === untracked(triggerSource) &&
          item.trigger === untracked(triggerSlug),
      );
      if (matched) {
        const existingConfig = untracked(triggerConfig);
        const existingDrafts = untracked(triggerDrafts);
        const touchedFields = untracked(triggerTouched);
        const fields = parseTriggerConfigSchema(
          matched.provider,
          matched.trigger,
          matched.configSchema,
          existingConfig,
        );
        const reconciled = initialTriggerConfigState(fields, existingConfig);
        const nextDrafts = { ...reconciled.drafts };
        for (const [key, value] of Object.entries(existingDrafts)) {
          if (touchedFields[key] || !Object.hasOwn(nextDrafts, key)) {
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
      } else if (!untracked(triggerProvider)) {
        const providerIds = [...new Set(items.map((item) => item.provider))];
        if (providerIds.length === 1) selectProvider(providerIds[0]!);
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

  const preview = () => {
    if (!usesSchedule()) return "";
    const selected = schedule();
    return selected ? upcomingTimes(selected, timezone()) : "";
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
    const fields = triggerFields();
    const config = triggerConfig();
    const drafts = triggerDrafts();
    return fields.every(
      (field) =>
        validateTriggerField(field, config, drafts, triggerProvider()) ===
        undefined,
    );
  };

  const valid = () =>
    Boolean(
      name().trim() &&
        (instructionMode() === "script"
          ? scriptCode().trim()
          : brief().trim()) &&
        timezone().trim() &&
        (!usesSchedule() || schedule()) &&
        triggerValid(),
    );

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

  function buildTriggerPayload(): RoutineTrigger | null {
    if (!usesTrigger()) return null;
    const effectiveMode = effectiveTriggerMode();
    const pollText = pollingIntervalText().trim();
    const pollingIntervalMinutes =
      effectiveMode !== "webhook" && pollText !== "" ? Number(pollText) : null;
    // Controls materialize schema defaults, but an unrelated edit must not persist them.
    const savedConfig =
      existingTrigger !== null &&
      !triggerConfigEdited() &&
      existingTrigger.provider === triggerProvider().trim() &&
      existingTrigger.source === triggerSource().trim() &&
      existingTrigger.trigger === triggerSlug().trim()
        ? { ...existingTrigger.config }
        : undefined;
    return {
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

  async function verifyCurrentScript() {
    if (verifying() || !scriptCode().trim()) return;
    verifying.set(true);
    verifyError.set("");
    try {
      const execution: RoutineExecution = buildScriptExecution();
      const triggerPayload =
        usesTrigger() && triggerValid() ? buildTriggerPayload() : undefined;
      const report = await host.call<RoutineResults["verifyScript"]>(
        "routines",
        "verifyScript",
        {
          ...(props.item ? { routineId: props.item.id } : {}),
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
    const nextTrigger = buildTriggerPayload();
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
          ...(props.item ? { routineId: props.item.id } : {}),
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

    const nextTrigger = buildTriggerPayload();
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
      ...(props.item
        ? { trigger: nextTrigger }
        : nextTrigger !== null
          ? { trigger: nextTrigger }
          : {}),
    };
    if (props.draftConfirm) {
      const draftConfirm = props.draftConfirm;
      const result = await host.action(() =>
        host.call<RoutineResults["confirmDraft"]>("routines", "confirmDraft", {
          conversationId: draftConfirm.conversationId,
          messageId: draftConfirm.messageId,
          edits: {
            ...fields,
            trigger: nextTrigger,
          },
        }),
      );
      busy.set(false);
      if (result) {
        draftConfirm.onConfirmed?.(result);
        props.onClose();
        props.onSave(result.routine.id);
      }
      return;
    }
    const result = await host.action(() =>
      host.call<RoutineResults["create"]>(
        "routines",
        props.item ? "update" : "create",
        props.item ? { ...fields, routineId: props.item.id } : fields,
      ),
    );
    busy.set(false);
    if (result) {
      props.onClose();
      props.onSave(result.routine.id);
    }
  }

  const zones = () => timeZones(timezone());
  const deliverOptions = () => [
    { value: "", label: uiText("autoDefaultChatShort") },
    ...groups().map((g) => ({ value: g.id, label: g.name })),
  ];
  const deliverLabel = () =>
    deliverOptions().find((opt) => opt.value === targetGroupId())?.label ??
    uiText("autoDefaultChatShort");

  const sheet = () => props.phone && !props.inline;
  const control = () =>
    sheet()
      ? controlHeight.touch
      : props.tablet
        ? controlHeight.lg
        : controlHeight.md;
  const controlInset = () => (sheet() || props.tablet ? space[12] : space[8]);
  const input = () => ({
    height: control(),
    paddingHorizontal: controlInset(),
    ...textStyle(type("small")),
  });
  const monoBoxStyle = (width?: number) => ({
    height: controlHeight.sm,
    ...(width ? { width } : {}),
    paddingHorizontal: space[8],
    borderWidth: border.hair,
    borderColor: c().border,
    borderRadius: 0,
    backgroundColor: c().canvas,
    color: c().ink,
    placeholderColor: c().muted,
    fontFamily: monoFontFamily(fonts()),
    ...textStyle(type("caption")),
  });
  const select = () => ({
    height: control(),
    paddingHorizontal: controlInset(),
    gap: space[8],
    borderColor: c().border,
  });
  const interval = (hours: number) =>
    hours === 1 ? uiText("intervalHour") : uiText("intervalHours", { hours });
  const field = (label: string, content: JSX.Element, width?: number) => (
    <View style={{ gap: space[4], width: width ?? "100%", maxWidth: "100%" }}>
      <Label variant="small" tone={sheet() ? "mutedInk" : undefined}>
        {label}
      </Label>
      {content}
    </View>
  );

  const gateTone = (status?: string): "green" | "red" | "strong" => {
    if (status === "passed" || status === "ok") return "green";
    if (status === "failed" || status === "error") return "red";
    return "strong";
  };

  const gateLabel = (status?: string) => {
    if (status === "passed" || status === "ok") return uiText("autoGatePass");
    if (status === "failed" || status === "error") {
      return uiText("autoGateFail");
    }
    if (status === "skipped") return uiText("autoGateSkip");
    return "—";
  };

  const time = () => (
    <If when={kind() === "weekly" || kind() === "daily"}>
      <TimeField
        label={uiText("time")}
        value={at()}
        hourCycle={formatLocale() === "zh-CN" ? "h23" : "h12"}
        height={control()}
        paddingHorizontal={controlInset()}
        iconSize={sheet() ? icon.md : icon.sm}
        style={{
          width: sheet()
            ? timeFieldWidth.sheet
            : props.tablet
              ? timeFieldWidth.tablet
              : timeFieldWidth.desktop,
        }}
        onChange={at.set}
      />
    </If>
  );

  const actions = () => (
    <View
      style={{
        ...row,
        gap: space[8],
        justifyContent: "flex-end",
        ...(sheet()
          ? {
              paddingTop: space[12],
              paddingHorizontal: space[16],
              paddingBottom: space[24],
              borderTopWidth: border.hair,
              borderColor: c().border,
            }
          : { paddingTop: space[4] }),
      }}
    >
      <Button
        label={uiText("cancel")}
        size={sheet() ? controlHeight.touch : controlHeight.md}
        disabled={busy()}
        style={{ paddingHorizontal: space[16] }}
        onPress={props.onClose}
      />
      <Button
        label={
          props.draftConfirm
            ? uiText("autoDraftConfirmSave")
            : props.item
              ? uiText("save")
              : uiText("routineCreate")
        }
        tone="primary"
        size={sheet() ? controlHeight.touch : controlHeight.md}
        disabled={!valid()}
        busy={busy()}
        dimDisabled={!sheet()}
        style={{
          paddingHorizontal: space[16],
          opacity: sheet() || valid() ? 1 : opacity.disabled,
          ...(sheet() && !valid()
            ? { backgroundColor: c().faint, borderColor: c().faint }
            : {}),
        }}
        onPress={() => void save()}
      />
    </View>
  );

  const form = () => (
    <View
      testID="legacy-routine-editor"
      style={{
        paddingVertical: props.inline && !props.tablet ? space[24] : space[16],
        paddingTop: sheet() ? space[12] : undefined,
        paddingHorizontal: props.phone
          ? space[16]
          : props.tablet
            ? space[24]
            : space[24],
        gap: props.tablet ? space[12] : space[16],
        width: "100%",
        maxWidth: props.inline ? formWidth : undefined,
        alignSelf: props.inline ? "center" : undefined,
        borderTopWidth: sheet() ? border.hair : 0,
        borderColor: c().border,
      }}
    >
      <If when={!props.item && !props.draftConfirm}>
        <StarterRecipes
          variant="strip"
          phone={props.phone}
          activeId={activeRecipeId()}
          onSelectRecipe={applyRecipe}
        />
      </If>

      {field(
        uiText("name"),
        <Field
          label={uiText("name")}
          placeholder={uiText("routineNamePlaceholder")}
          value={name()}
          onChange={name.set}
          style={input()}
        />,
      )}

      {/* Prompt | ESM Script mode switch */}
      <View style={{ gap: space[8] }}>
        <View
          style={{
            ...row,
            justifyContent: "space-between",
            alignItems: "center",
            gap: space[12],
            flexWrap: "wrap",
          }}
        >
          <Label variant="small" weight={weight.strong}>
            {uiText("autoInstructionsTitle")}
          </Label>
          <View
            role="tablist"
            style={{
              ...row,
              height: controlHeight.sm,
              borderWidth: border.hair,
              borderColor: c().border,
              backgroundColor: c().canvas,
            }}
          >
            {(
              [
                { key: "prompt", label: uiText("autoModePrompt") },
                { key: "script", label: uiText("autoModeScript") },
              ] as const
            ).map((opt) => {
              const active = () => instructionMode() === opt.key;
              return (
                <View
                  testID={`legacy-routine-mode-${opt.key}`}
                  role="tab"
                  accessibilityLabel={opt.label}
                  accessibilityState={{ selected: active() }}
                  onPress={() => instructionMode.set(opt.key)}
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
                  <Label
                    variant="small"
                    tone={active() ? "buttonInk" : "muted"}
                    weight={active() ? weight.strong : weight.regular}
                  >
                    {opt.label}
                  </Label>
                </View>
              );
            })}
          </View>
        </View>

        <If
          when={instructionMode() === "script"}
          else={
            <>
              <Field
                label={uiText("routineBriefLabel")}
                placeholder={uiText("routineBriefPlaceholder")}
                value={brief()}
                onChange={(val) => {
                  briefDirty.set(true);
                  brief.set(val);
                }}
                multiline
                style={
                  sheet()
                    ? {
                        height: props.item
                          ? briefHeight.edit
                          : briefHeight.create,
                        paddingVertical: space[8],
                        paddingHorizontal: space[12],
                        ...textStyle(type("small"), "prose"),
                      }
                    : {
                        height: briefHeight.wide,
                        padding: space[12],
                        ...textStyle(type("small"), "prose"),
                      }
                }
              />
              <Label variant="small" tone="muted">
                {uiText("routineRunByCaptain")}
              </Label>
            </>
          }
        >
          <View
            style={{
              borderWidth: border.hair,
              borderColor: c().border,
              backgroundColor: c().canvas,
            }}
          >
            <Input
              testID="legacy-routine-script-input"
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
                minHeight: scriptHeight,
                paddingVertical: space[12],
                paddingHorizontal: space[12],
                backgroundColor: c().canvas,
                color: c().ink,
                placeholderColor: c().muted,
                borderWidth: 0,
                borderRadius: 0,
                fontFamily: monoFontFamily(fonts()),
                ...textStyle(type("caption")),
              }}
            />

            {/* Write permissions checkboxes & budgets */}
            <View
              testID="legacy-routine-script-permissions"
              style={{
                paddingVertical: space[8],
                paddingHorizontal: space[12],
                borderTopWidth: border.hair,
                borderColor: c().border,
                backgroundColor: c().surface,
                gap: space[8],
              }}
            >
              <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
                <Label variant="caption" tone="muted" weight={weight.strong}>
                  {uiText("autoWritePermissions")}
                </Label>
                <Each of={ROUTINE_SCRIPT_WRITES} key={(perm) => perm}>
                  {(perm) => {
                    const active = () => selectedWrites().includes(perm());
                    return (
                      <View
                        testID={`legacy-routine-write-${perm()}`}
                        role="checkbox"
                        accessibilityLabel={perm()}
                        accessibilityState={{ checked: active() }}
                        onPress={() => toggleWritePermission(perm())}
                        hoverStyle={{ backgroundColor: c().selected }}
                        focusVisibleStyle={focusRing(c(), "inset")}
                        style={{
                          ...row,
                          height: controlHeight.sm,
                          paddingHorizontal: space[8],
                          gap: space[4],
                          borderWidth: border.hair,
                          borderColor: active() ? c().ink : c().border,
                          backgroundColor: active() ? c().selected : c().canvas,
                          cursor: "pointer",
                        }}
                      >
                        <View
                          style={{
                            width: space[12],
                            height: space[12],
                            borderWidth: border.hair,
                            borderColor: active() ? c().button : c().strong,
                            backgroundColor: active() ? c().button : c().canvas,
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                        >
                          <If when={active()}>
                            <Icon
                              name="check"
                              size={space[8]}
                              tone="buttonInk"
                            />
                          </If>
                        </View>
                        <Label variant="caption" tone="ink" mono>
                          {perm()}
                        </Label>
                      </View>
                    );
                  }}
                </Each>
              </View>

              <View style={{ ...row, gap: space[12], flexWrap: "wrap" }}>
                <Label variant="caption" tone="muted" weight={weight.strong}>
                  {uiText("autoBudgetsLabel")}
                </Label>
                <View style={{ ...row, gap: space[4] }}>
                  <Label variant="caption" tone="muted">
                    {uiText("autoBudgetMaxAi")}
                  </Label>
                  <Input
                    testID="legacy-routine-budget-ai"
                    accessibilityLabel={uiText("autoBudgetMaxAi")}
                    value={maxAiCallsText()}
                    placeholder="10"
                    onChange={({ value }) => maxAiCallsText.set(value)}
                    style={monoBoxStyle(budgetInputWidth)}
                  />
                </View>
                <View style={{ ...row, gap: space[4] }}>
                  <Label variant="caption" tone="muted">
                    {uiText("autoBudgetMaxWrites")}
                  </Label>
                  <Input
                    testID="legacy-routine-budget-writes"
                    accessibilityLabel={uiText("autoBudgetMaxWrites")}
                    value={maxWritesText()}
                    placeholder="20"
                    onChange={({ value }) => maxWritesText.set(value)}
                    style={monoBoxStyle(budgetInputWidth)}
                  />
                </View>
                <View style={{ ...row, gap: space[4] }}>
                  <Label variant="caption" tone="muted">
                    {uiText("autoBudgetMaxSeconds")}
                  </Label>
                  <Input
                    testID="legacy-routine-budget-duration"
                    accessibilityLabel={uiText("autoBudgetMaxSeconds")}
                    value={maxDurationSecText()}
                    placeholder="300"
                    onChange={({ value }) => maxDurationSecText.set(value)}
                    style={monoBoxStyle(budgetInputWidth)}
                  />
                </View>
              </View>

              <If when={missingDetectedWrites().length > 0}>
                <View
                  testID="legacy-routine-writes-suggest"
                  style={{
                    ...row,
                    justifyContent: "space-between",
                    gap: space[8],
                    paddingVertical: space[4],
                    paddingHorizontal: space[8],
                    borderWidth: border.hair,
                    borderColor: c().warningLine,
                    backgroundColor: c().warningFill,
                    flexWrap: "wrap",
                  }}
                >
                  <Label variant="caption" tone="warningInk" mono>
                    {uiText("autoDetectedWritesHint", {
                      writes: missingDetectedWrites().join(", "),
                    })}
                  </Label>
                  <View
                    testID="legacy-routine-grant-detected-writes"
                    role="button"
                    accessibilityLabel={uiText("autoGrantDetectedWrites")}
                    onPress={grantDetectedWrites}
                    hoverStyle={{ backgroundColor: c().selected }}
                    focusVisibleStyle={focusRing(c(), "inset")}
                    style={{
                      ...row,
                      height: controlHeight.sm,
                      paddingHorizontal: space[8],
                      borderWidth: border.hair,
                      borderColor: c().strong,
                      backgroundColor: c().canvas,
                      cursor: "pointer",
                    }}
                  >
                    <Label variant="caption" tone="ink" weight={weight.strong}>
                      {uiText("autoGrantDetectedWrites")}
                    </Label>
                  </View>
                </View>
              </If>
            </View>

            {/* 3-gate verification strip */}
            <View
              testID="legacy-routine-verify-strip"
              style={{
                ...row,
                justifyContent: "space-between",
                paddingVertical: space[8],
                paddingHorizontal: space[12],
                borderTopWidth: border.hair,
                borderColor: c().border,
                gap: space[8],
                flexWrap: "wrap",
              }}
            >
              <View
                style={{
                  ...row,
                  gap: space[12],
                  flexWrap: "wrap",
                  flexShrink: 1,
                  minWidth: 0,
                }}
              >
                <View style={{ ...row, gap: space[4] }}>
                  <RoutineStatusDot
                    tone={gateTone(
                      verifyReport()
                        ? verifyReport()!.ast.ok
                          ? "passed"
                          : "failed"
                        : undefined,
                    )}
                  />
                  <Label variant="caption" tone="muted" mono>
                    {`${uiText("autoGateAst")}: ${gateLabel(verifyReport() ? (verifyReport()!.ast.ok ? "passed" : "failed") : undefined)}`}
                  </Label>
                </View>
                <View style={{ ...row, gap: space[4] }}>
                  <RoutineStatusDot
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
                  <Label variant="caption" tone="muted" mono>
                    {`${uiText("autoGateTla")}: ${gateLabel(
                      verifyReport()
                        ? verifyReport()!.tla.skipped
                          ? "skipped"
                          : verifyReport()!.tla.ok
                            ? "passed"
                            : "failed"
                        : undefined,
                    )}`}
                  </Label>
                </View>
                <View style={{ ...row, gap: space[4] }}>
                  <RoutineStatusDot
                    tone={gateTone(
                      verifyReport()?.dryRun
                        ? verifyReport()!.dryRun!.ok
                          ? "passed"
                          : "failed"
                        : undefined,
                    )}
                  />
                  <Label variant="caption" tone="muted" mono>
                    {`${uiText("autoGateDryRun")}: ${gateLabel(verifyReport()?.dryRun ? (verifyReport()!.dryRun!.ok ? "passed" : "failed") : undefined)}`}
                  </Label>
                </View>
              </View>

              <View
                testID="legacy-routine-verify-script-btn"
                role="button"
                accessibilityLabel={uiText("autoVerifyScript")}
                accessibilityState={{
                  disabled: verifying() || !scriptCode().trim(),
                }}
                onPress={() => {
                  if (!verifying() && scriptCode().trim()) {
                    void verifyCurrentScript();
                  }
                }}
                hoverStyle={
                  !verifying() && scriptCode().trim()
                    ? { backgroundColor: c().selected }
                    : undefined
                }
                focusVisibleStyle={focusRing(c(), "inset")}
                style={{
                  ...row,
                  height: controlHeight.sm,
                  paddingHorizontal: space[8],
                  borderWidth: border.hair,
                  borderColor: c().strong,
                  backgroundColor: c().canvas,
                  opacity:
                    verifying() || !scriptCode().trim() ? opacity.disabled : 1,
                  cursor:
                    verifying() || !scriptCode().trim() ? "default" : "pointer",
                }}
              >
                <Label variant="caption" tone="ink" weight={weight.strong}>
                  {uiText("autoVerifyScript")}
                </Label>
              </View>
            </View>

            <If when={verifyError()}>
              <View
                style={{
                  paddingHorizontal: space[12],
                  paddingBottom: space[8],
                }}
              >
                <Label variant="caption" tone="red" mono>
                  {verifyError()}
                </Label>
              </View>
            </If>
          </View>

          {/* Inline Gate 3 Dry-Run Pipeline Spine Preview */}
          <If when={verifyReport()?.dryRun}>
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
                  testID="legacy-routine-dryrun-preview"
                  style={{
                    gap: space[12],
                    padding: space[12],
                    borderWidth: border.hair,
                    borderColor: c().border,
                    backgroundColor: c().canvas,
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
                    <Label variant="small" tone="ink" weight={weight.strong}>
                      {uiText("autoDryRunPreviewTitle")}
                    </Label>
                    <Label variant="caption" tone="muted" mono tabular>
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
                    </Label>
                  </View>

                  <PipelineSpine
                    testID="legacy-routine-dryrun-spine"
                    idPrefix="legacy-routine-dryrun"
                    spine={buildSpineFromDryRun(summary())}
                    phone={props.phone}
                  />
                </View>
              );
            }}
          </If>

          {field(
            uiText("routineBriefLabel"),
            <Field
              label={uiText("routineBriefLabel")}
              placeholder={uiText("routineBriefPlaceholder")}
              value={brief()}
              onChange={(val) => {
                briefDirty.set(true);
                brief.set(val);
              }}
              multiline
              style={{
                height: briefHeight.edit,
                padding: space[8],
                ...textStyle(type("small"), "prose"),
              }}
            />,
          )}
        </If>
      </View>

      {field(
        uiText("triggerKindLabel"),
        <View style={{ alignItems: "flex-start" }}>
          <Segmented<RoutineTriggerKind>
            value={triggerKind()}
            height={sheet() ? controlHeight.lg : controlHeight.md}
            paddingHorizontal={sheet() ? space[8] : space[12]}
            strong={Boolean(props.tablet)}
            options={[
              { value: "schedule", label: uiText("triggerKindSchedule") },
              { value: "trigger", label: uiText("triggerKindEvent") },
              { value: "both", label: uiText("triggerKindBoth") },
            ]}
            onChange={(next) => {
              triggerKind.set(next);
              triggerTestNotice.set("");
              triggerTestError.set("");
            }}
          />
        </View>,
      )}

      <If when={usesTrigger()}>
        <View style={{ gap: space[8] }}>
          <TriggerSection
            phone={props.phone}
            sheet={sheet()}
            tablet={Boolean(props.tablet)}
            controlHeight={control()}
            controlInset={controlInset()}
            catalogLoading={catalogLoading()}
            catalogLoaded={catalogLoaded()}
            catalogError={catalogError()}
            triggers={catalogTriggers()}
            providers={catalogProviders()}
            provider={triggerProvider()}
            source={triggerSource()}
            triggerSlug={triggerSlug()}
            accountId={triggerAccountId()}
            mode={triggerMode()}
            pollingIntervalText={pollingIntervalText()}
            pollingError={pollingError()}
            config={triggerConfig()}
            drafts={triggerDrafts()}
            touched={triggerTouched()}
            fields={triggerFields()}
            selectedItem={selectedCatalogItem()}
            editingExisting={Boolean(existingTrigger)}
            onRefresh={() => void loadTriggers(true)}
            onSelectProvider={selectProvider}
            onSelectSource={selectSource}
            onSelectTrigger={selectTriggerItem}
            onSelectAccount={(id) => triggerAccountId.set(id)}
            onSelectMode={(mode) => {
              triggerMode.set(mode);
              if (mode !== "poll") pollingIntervalText.set("");
            }}
            onChangePollingInterval={pollingIntervalText.set}
            onChangeConfig={(key, value) => {
              triggerConfigEdited.set(true);
              triggerConfig.update((prev) => {
                const next = { ...prev };
                if (value === undefined) delete next[key];
                else next[key] = value;
                return next;
              });
            }}
            onChangeDraft={(key, text) => {
              triggerConfigEdited.set(true);
              triggerDrafts.update((prev) => ({ ...prev, [key]: text }));
              triggerTouched.update((prev) => ({ ...prev, [key]: true }));
            }}
            onBlurField={(key) =>
              triggerTouched.update((prev) => ({ ...prev, [key]: true }))
            }
            onOpenPlugins={props.onPlugins}
            onOpenPluginSettings={props.onPluginSettings}
          />
          <View style={{ ...row, gap: space[8], alignItems: "center" }}>
            <View
              testID="legacy-routine-test-trigger-btn"
              role="button"
              accessibilityLabel={uiText("autoTestTrigger")}
              accessibilityState={{ disabled: testingTrigger() }}
              onPress={() => {
                if (!testingTrigger()) void testCurrentTrigger();
              }}
              hoverStyle={
                testingTrigger() ? undefined : { backgroundColor: c().selected }
              }
              focusVisibleStyle={focusRing(c(), "inset")}
              style={{
                ...row,
                height: controlHeight.sm,
                paddingHorizontal: space[8],
                borderWidth: border.hair,
                borderColor: c().strong,
                backgroundColor: c().canvas,
                opacity: testingTrigger() ? opacity.disabled : 1,
                cursor: testingTrigger() ? "default" : "pointer",
              }}
            >
              <Label variant="caption" tone="ink" weight={weight.strong}>
                {uiText("autoTestTrigger")}
              </Label>
            </View>
            <If when={triggerTestNotice()}>
              <Label variant="caption" tone="green" mono>
                {triggerTestNotice()}
              </Label>
            </If>
            <If when={triggerTestError()}>
              <Label variant="caption" tone="red" mono>
                {triggerTestError()}
              </Label>
            </If>
          </View>
        </View>
      </If>

      <If when={usesSchedule()}>
        {field(
          triggerKind() === "both"
            ? uiText("scheduleFallbackLabel")
            : uiText("schedule"),
          <>
            <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
              <EditorSelect
                label={uiText("scheduleFrequency")}
                title={uiText("frequency")}
                value={uiText(kinds[kind()])}
                tablet={props.tablet}
                phone={props.phone}
                triggerStyle={
                  sheet()
                    ? kind() === "hourly"
                      ? { flex: 1, minWidth: 0 }
                      : {
                          width:
                            kind() === "cron"
                              ? frequencyWidth.cron
                              : frequencyWidth.other,
                          flexShrink: 0,
                        }
                    : select()
                }
                options={(Object.keys(kinds) as RoutineSchedule["kind"][]).map(
                  (option) => ({
                    label: uiText(kinds[option]),
                    checked: kind() === option,
                    onSelect: () => kind.set(option),
                  }),
                )}
              />
              <If when={kind() === "weekly"}>
                <View
                  style={{
                    ...row,
                    height: control(),
                    borderWidth: border.hair,
                    borderColor: props.tablet ? c().border : c().strong,
                  }}
                >
                  <Each of={[1, 2, 3, 4, 5, 6, 0]}>
                    {(day) => (
                      <View
                        role="button"
                        accessibilityLabel={weekday(day())}
                        accessibilityState={{
                          selected: days().includes(day()),
                        }}
                        onPress={() =>
                          days.update((previous) =>
                            previous.includes(day())
                              ? previous.filter((item) => item !== day())
                              : [...previous, day()],
                          )
                        }
                        focusVisibleStyle={focusRing(c(), "inset")}
                        style={{
                          ...(props.tablet
                            ? { paddingHorizontal: space[8] }
                            : { width: controlHeight.md }),
                          alignSelf: "stretch",
                          alignItems: "center",
                          justifyContent: "center",
                          cursor: "pointer",
                          backgroundColor: days().includes(day())
                            ? c().button
                            : undefined,
                        }}
                      >
                        <Label
                          variant="small"
                          tone={
                            days().includes(day())
                              ? "buttonInk"
                              : props.tablet
                                ? "mutedInk"
                                : "muted"
                          }
                        >
                          {weekday(day())}
                        </Label>
                      </View>
                    )}
                  </Each>
                </View>
              </If>
              <If when={!props.tablet}>{time()}</If>
              <If when={kind() === "hourly"}>
                <EditorSelect
                  label={uiText("repeatEvery")}
                  value={interval(every())}
                  tablet={props.tablet}
                  phone={props.phone}
                  triggerStyle={
                    sheet()
                      ? { width: frequencyWidth.other, flexShrink: 0 }
                      : select()
                  }
                  options={HOURLY_STEPS.map((hours) => ({
                    label: interval(hours),
                    checked: every() === hours,
                    onSelect: () => every.set(hours),
                  }))}
                />
              </If>
              <If when={kind() === "cron"}>
                <Field
                  label={uiText("cronExpression")}
                  placeholder="0 8 * * 1-5"
                  value={cron()}
                  onChange={cron.set}
                  style={{
                    ...input(),
                    ...(sheet()
                      ? { flex: 1, minWidth: 0 }
                      : { width: cronWidth }),
                  }}
                />
              </If>
            </View>
            <If when={kind() === "cron" && !props.tablet}>
              <Label variant="small" tone="muted">
                {uiText("minuteHourDayOfMonthMonth")}
              </Label>
            </If>
            <If
              when={props.tablet}
              else={
                <If when={preview()}>
                  <Label variant="small" tone="muted">
                    {preview()}
                  </Label>
                </If>
              }
            >
              <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
                {time()}
                <If when={kind() === "cron"}>
                  <Label variant="caption" tone="muted">
                    {uiText("minuteHourDayOfMonthMonth")}
                  </Label>
                </If>
                <If when={preview()}>
                  <Label variant="caption" tone="muted" style={{ flex: 1 }}>
                    {preview()}
                  </Label>
                </If>
              </View>
            </If>
          </>,
        )}
      </If>

      {field(
        uiText("timeZone"),
        <If
          when={sheet()}
          else={
            <ActionMenu
              label={uiText("timeZone")}
              value={timezone()}
              truncateValue
              triggerStyle={select()}
            >
              <Each of={zones()}>
                {(zone) => (
                  <ActionItem
                    label={zone()}
                    checked={timezone() === zone()}
                    onSelect={() => timezone.set(zone())}
                  />
                )}
              </Each>
            </ActionMenu>
          }
        >
          <PhoneSelect
            label={uiText("timeZone")}
            title={uiText("timeZone")}
            value={timezone()}
            options={zones().map((zone) => ({
              label: zone,
              checked: timezone() === zone,
              onSelect: () => timezone.set(zone),
            }))}
          />
        </If>,
        sheet()
          ? undefined
          : props.tablet
            ? timezoneWidth.tablet
            : timezoneWidth.desktop,
      )}

      {field(
        uiText("autoTargetAgentLabel"),
        <EditorSelect
          label={uiText("autoTargetAgentLabel")}
          value={deliverLabel()}
          tablet={props.tablet}
          phone={props.phone}
          triggerStyle={sheet() ? undefined : select()}
          options={deliverOptions().map((opt) => ({
            label: opt.label,
            checked: targetGroupId() === opt.value,
            onSelect: () => {
              targetDirty.set(true);
              targetGroupId.set(opt.value);
            },
          }))}
        />,
        sheet()
          ? undefined
          : props.tablet
            ? timezoneWidth.tablet
            : timezoneWidth.desktop,
      )}

      <If when={!sheet()}>{actions()}</If>
    </View>
  );

  return (
    <If
      when={props.inline}
      else={
        <Modal
          title={
            props.draftConfirm
              ? uiText("autoDraftModalTitle")
              : props.item
                ? props.phone
                  ? uiText("edit")
                  : uiText("editRoutine")
                : uiText("newRoutine")
          }
          phone={props.phone}
          sheet={props.phone}
          plainSheetHeader={props.phone}
          overPhoneNavigation={props.phone}
          width={dialogWidth.lg}
          onClose={props.onClose}
        >
          <SmoothScroll style={{ flexShrink: 1 }}>{form()}</SmoothScroll>
          <If when={sheet()}>{actions()}</If>
        </Modal>
      }
    >
      <SmoothScroll style={grow}>{form()}</SmoothScroll>
    </If>
  );
}
