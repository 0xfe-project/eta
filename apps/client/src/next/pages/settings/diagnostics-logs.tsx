import type {
  DiagnosticsStatus,
  LogEntry,
  LogLevel,
  LogPage,
  LogQuery,
} from "@eta/client-contracts";
import { cleanup, Clipboard, effect, signal, untracked, View } from "nsh";
import { formatLocale, uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import { createFeed, createReading } from "../../../shared/diagnostics-feed";
import {
  levelName,
  levelTone,
  stamp,
} from "../../../shared/diagnostics-format";
import { formatFileSize } from "../../../shared/file-format";
import { colors, grow, nextElevation, row } from "../../../shared/theme";
import { border, space } from "../../../shared/tokens";
import { NextEmptyState, NextText } from "../../ui";
import {
  SetButton,
  SetInput,
  SetPill,
  SetRow,
  SetSection,
  SetSelect,
  SetStatusBanner,
} from "./settings-primitives";

export interface LogFilter {
  level?: LogLevel;
  search?: string;
  fingerprint?: string;
  source?: string;
  since?: number;
  traceId?: string;
}

type LevelSelectValue = "all" | LogLevel;
type TimeWindowValue = "all" | "hour" | "day";

const SEARCH_DEBOUNCE_MS = 250;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const searchFieldMinWidth = 220;
const filterSelectMinWidth = 140;
const stampColWidth = 96;
const copyFeedbackMs = 1600;

/**
 * Live paginated host logs feed shared between Logs tab and filter summaries.
 */
export function useNextLogs(
  filter: () => LogFilter,
  revision: () => number,
  lastLogId: () => number | undefined,
) {
  const host = useHost();
  return createFeed<LogEntry>({
    key: () =>
      JSON.stringify({
        filter: filter(),
        rev: revision(),
      }),
    moved: () => [lastLogId(), revision()],
    read: async (before) => {
      const f = filter();
      const query: LogQuery = {
        limit: 100,
        ...(before === undefined ? {} : { before }),
        ...(f.level ? { level: f.level } : {}),
        ...(f.search ? { search: f.search } : {}),
        ...(f.fingerprint ? { fingerprint: f.fingerprint } : {}),
        ...(f.source ? { source: f.source } : {}),
        ...(f.since ? { since: f.since } : {}),
        ...(f.traceId ? { traceId: f.traceId } : {}),
      };
      const page = await host.call<LogPage>("diagnostics", "logs", query);
      return { items: page.entries, more: page.more };
    },
  });
}

function logDetailJson(entry: LogEntry): string {
  const hasAttrs = Object.keys(entry.attributes).length > 0;
  return JSON.stringify(
    {
      at: new Date(entry.at).toISOString(),
      level: entry.level,
      source: entry.source,
      message: entry.message,
      ...(entry.detail ? { detail: entry.detail } : {}),
      ...(entry.traceId ? { traceId: entry.traceId } : {}),
      ...(hasAttrs ? { attributes: entry.attributes } : {}),
    },
    null,
    2,
  );
}

/**
 * Expandable Next UI log entry row with raw JSON copy and Run trace deep link.
 */
export function NextLogRow(props: {
  entry: LogEntry;
  divider?: boolean;
  onOpenRun?: (traceId: string) => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const expanded = signal(false);
  const copied = signal(false);
  let copyTimer: ReturnType<typeof setTimeout> | undefined;

  cleanup(() => clearTimeout(copyTimer));

  const copyJson = async () => {
    try {
      await Clipboard.writeText(JSON.stringify(props.entry, null, 2));
      copied.set(true);
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => copied.set(false), copyFeedbackMs);
    } catch {
      // Clipboard may be unavailable in headless environments
    }
  };

  const traceId = () => props.entry.traceId;
  const hasDetail = () =>
    Boolean(props.entry.detail) ||
    Object.keys(props.entry.attributes).length > 0;

  const pillTone = (): "red" | "warning" | "muted" => {
    const t = levelTone(props.entry.level);
    return t === "strong" ? "muted" : t;
  };

  return (
    <View>
      <SetRow
        divider={props.divider}
        testID={`next-diagnostics-log-row-${props.entry.id}`}
        onPress={() => expanded.update((v) => !v)}
        leading={
          <View style={{ width: stampColWidth, flexShrink: 0 }}>
            <NextText variant="caption" tone="muted" mono>
              {stamp(props.entry.at)}
            </NextText>
          </View>
        }
        title={props.entry.message}
        titleBadge={
          <View style={{ ...row, gap: space[4], flexWrap: "wrap" }}>
            <SetPill label={levelName(props.entry.level)} tone={pillTone()} />
            <SetPill label={props.entry.source} mono />
          </View>
        }
        description={
          !expanded() && props.entry.detail ? props.entry.detail : undefined
        }
        trailing={
          <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
            <If when={traceId() && props.onOpenRun ? traceId() : undefined}>
              {(id) => (
                <SetButton
                  label={uiText("diagnosticsOpenRun")}
                  tone="quiet"
                  onPress={() => props.onOpenRun?.(id())}
                />
              )}
            </If>
            <SetButton
              label={
                copied() ? uiText("copied") : uiText("diagnosticsCopyJson")
              }
              icon={copied() ? "check" : "copy"}
              tone="quiet"
              onPress={() => void copyJson()}
            />
          </View>
        }
      />

      <If when={expanded()}>
        <View
          style={{
            paddingHorizontal: space[16],
            paddingVertical: space[12],
            backgroundColor: el().recessed,
            borderTopWidth: border.hair,
            borderTopColor: c().border,
            gap: space[8],
          }}
        >
          <If when={props.entry.detail}>
            {(detail) => (
              <NextText variant="caption" tone="mutedInk" mono>
                {detail()}
              </NextText>
            )}
          </If>
          <If when={hasDetail()}>
            <NextText variant="caption" tone="muted" mono>
              {logDetailJson(props.entry)}
            </NextText>
          </If>
        </View>
      </If>
    </View>
  );
}

/**
 * Searchable, filterable Diagnostics Logs tab.
 */
export function LogsTab(props: {
  filter: () => LogFilter;
  onFilter: (next: LogFilter) => void;
  logs: ReturnType<typeof useNextLogs>;
  status: () => DiagnosticsStatus | undefined;
  revision: () => number;
  onOpenRun: (traceId: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const lang = () => (formatLocale().startsWith("zh") ? "zh" : "en");
  const searchDraft = signal(props.filter().search ?? "");
  const timeWindow = signal<TimeWindowValue>("all");

  // Keep local search input synced when filter changes externally (e.g. reset)
  effect(() => {
    const ext = props.filter().search ?? "";
    untracked(() => {
      if (!ext && searchDraft()) searchDraft.set("");
    });
  });

  // Debounce text search before updating upstream log filter
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(debounceTimer));
  const updateSearch = (value: string) => {
    searchDraft.set(value);
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      const trimmed = value.trim() || undefined;
      props.onFilter({ ...props.filter(), search: trimmed });
    }, SEARCH_DEBOUNCE_MS);
  };

  const sources = createReading<string[]>({
    key: () =>
      `sources:${host.can("diagnostics.sources") ? "yes" : "no"}:${props.revision()}`,
    moved: () => [props.status()?.lastLogId, props.revision()],
    read: () =>
      host.can("diagnostics.sources")
        ? host.call<string[]>("diagnostics", "sources", {})
        : Promise.resolve([]),
  });

  const levelValue = (): LevelSelectValue => props.filter().level ?? "all";
  const levelOptions = (): { value: LevelSelectValue; label: string }[] => [
    { value: "all", label: uiText("diagnosticsLevelAll") },
    { value: "info", label: uiText("diagnosticsLevelInfoUp") },
    { value: "warn", label: uiText("diagnosticsLevelWarnUp") },
    { value: "error", label: uiText("diagnosticsLevelErrors") },
    { value: "debug", label: uiText("diagnosticsLevelDebug") },
  ];

  const sourceOptions = (): { value: string; label: string }[] => [
    { value: "", label: uiText("diagnosticsAnySource") },
    ...(sources.value() ?? []).map((src) => ({ value: src, label: src })),
  ];

  const windowOptions = (): { value: TimeWindowValue; label: string }[] => [
    { value: "all", label: uiText("diagnosticsAnyTime") },
    { value: "hour", label: uiText("diagnosticsLastHour") },
    { value: "day", label: uiText("diagnosticsLastDay") },
  ];

  const changeTimeWindow = (next: TimeWindowValue) => {
    timeWindow.set(next);
    const now = Date.now();
    const since =
      next === "hour"
        ? now - HOUR_MS
        : next === "day"
          ? now - DAY_MS
          : undefined;
    props.onFilter({ ...props.filter(), since });
  };

  const hasFilters = () => {
    const f = props.filter();
    return Boolean(
      f.level || f.search || f.fingerprint || f.source || f.since || f.traceId,
    );
  };

  const clearAllFilters = () => {
    searchDraft.set("");
    timeWindow.set("all");
    props.onFilter({});
  };

  const showClearChips = () =>
    Boolean(props.filter().fingerprint || props.filter().traceId);

  return (
    <View testID="next-diagnostics-tab-logs" style={{ gap: space[16] }}>
      <SetSection
        searchRowId="diagnostics-logs"
        title={uiText("diagnosticsLogs")}
      >
        <View style={{ padding: space[16], gap: space[12] }}>
          <View
            style={{
              ...row,
              gap: space[8],
              flexWrap: "wrap",
              alignItems: "center",
            }}
          >
            <View style={{ ...grow, minWidth: searchFieldMinWidth }}>
              <SetInput
                testID="next-diagnostics-logs-search"
                label={uiText("diagnosticsSearch")}
                value={searchDraft()}
                placeholder={uiText("diagnosticsSearch")}
                onChange={updateSearch}
              />
            </View>
            <View style={{ minWidth: filterSelectMinWidth }}>
              <SetSelect
                testID="next-diagnostics-logs-level"
                label={uiText("diagnosticsLevel")}
                value={levelValue()}
                options={levelOptions()}
                onChange={(v) =>
                  props.onFilter({
                    ...props.filter(),
                    level: v === "all" ? undefined : v,
                  })
                }
              />
            </View>
            <View style={{ minWidth: filterSelectMinWidth }}>
              <SetSelect
                testID="next-diagnostics-logs-source"
                label={uiText("diagnosticsSource")}
                value={props.filter().source ?? ""}
                options={sourceOptions()}
                onChange={(v) =>
                  props.onFilter({
                    ...props.filter(),
                    source: v || undefined,
                  })
                }
              />
            </View>
            <View style={{ minWidth: filterSelectMinWidth }}>
              <SetSelect
                testID="next-diagnostics-logs-when"
                label={uiText("diagnosticsWhen")}
                value={timeWindow()}
                options={windowOptions()}
                onChange={changeTimeWindow}
              />
            </View>
          </View>

          <If when={showClearChips()}>
            <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
              <If when={props.filter().fingerprint}>
                <SetButton
                  label={
                    lang() === "zh"
                      ? `问题分组 · ${uiText("diagnosticsShowAll")}`
                      : `Same problem · ${uiText("diagnosticsShowAll")}`
                  }
                  icon="close"
                  tone="quiet"
                  onPress={() =>
                    props.onFilter({
                      ...props.filter(),
                      fingerprint: undefined,
                    })
                  }
                />
              </If>
              <If when={props.filter().traceId}>
                {(id) => (
                  <SetButton
                    label={`${uiText("diagnosticsThisRun")} (${id().slice(0, 8)})`}
                    icon="close"
                    tone="quiet"
                    onPress={() =>
                      props.onFilter({ ...props.filter(), traceId: undefined })
                    }
                  />
                )}
              </If>
            </View>
          </If>
        </View>
      </SetSection>

      <If when={props.logs.problem()}>
        {(err) => (
          <SetStatusBanner
            tone="red"
            text={uiText("diagnosticsLogsDidNotLoad")}
            detail={problemText(err())}
          />
        )}
      </If>

      <SetSection title={uiText("diagnosticsLogs")}>
        <If
          when={props.logs.items().length > 0}
          else={
            <View style={{ padding: space[20] }}>
              <NextEmptyState
                status={props.logs.status()}
                loading={uiText("diagnosticsLoadingLogs")}
                error={{
                  title: uiText("diagnosticsLogsDidNotLoad"),
                  retry: () => props.logs.retry(),
                  retrying: props.logs.retrying(),
                }}
                empty={{
                  title: hasFilters()
                    ? uiText("diagnosticsNoMatch")
                    : uiText("diagnosticsNoLogs"),
                  actions: hasFilters()
                    ? [
                        {
                          label: uiText("diagnosticsShowAll"),
                          onPress: clearAllFilters,
                        },
                      ]
                    : undefined,
                }}
              />
            </View>
          }
        >
          <Each of={props.logs.items()} key={(entry) => String(entry.id)}>
            {(entry, idx) => (
              <NextLogRow
                entry={entry()}
                divider={idx() > 0}
                onOpenRun={props.onOpenRun}
              />
            )}
          </Each>
        </If>

        <If when={props.logs.more() || props.status()}>
          <View
            style={{
              ...row,
              justifyContent: "space-between",
              alignItems: "center",
              paddingHorizontal: space[16],
              paddingVertical: space[12],
              borderTopWidth: border.hair,
              borderTopColor: c().border,
              gap: space[12],
              flexWrap: "wrap",
            }}
          >
            <View style={{ flex: 1 }}>
              <If when={props.status()}>
                {(st) => (
                  <NextText variant="caption" tone="muted" tabular>
                    {uiText("diagnosticsKept", {
                      size: formatFileSize(st().bytes),
                      days: st().keepDays,
                    })}
                  </NextText>
                )}
              </If>
            </View>
            <If when={props.logs.more()}>
              <SetButton
                testID="next-diagnostics-logs-more"
                label={uiText("diagnosticsLoadMore")}
                busy={props.logs.loadingMore()}
                onPress={() => void props.logs.loadMore()}
              />
            </If>
          </View>
        </If>
      </SetSection>
    </View>
  );
}
