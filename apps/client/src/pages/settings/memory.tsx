import type {
  MemoryConsolidateResultView,
  MemoryEntryView,
  MemoryGovernanceScope,
  MemoryGovernanceSettings,
  MemoryInspectResult,
  MemoryTopicSummaryView,
} from "@eta/client-contracts";
import { MEMORY_TRASH_DAYS } from "@eta/client-contracts";
import { effect, signal, View } from "nsh";
import {
  ActionItem,
  ActionMenu,
  Button,
  colors,
  Field,
  grow,
  Label,
  row,
  SmoothScroll,
} from "../../components";
import { EmptyState } from "../../components/empty-state";
import { showToast } from "../../components/toast";
import { ToggleSwitch } from "../../components/toggle-switch";
import { space } from "../../components/tokens";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { emptyStyle, SectionHeader } from "./section";

type MemoryTab = "pinned" | "core" | "topics" | "journal" | "archive";

interface TargetOption {
  key: string;
  scope: MemoryGovernanceScope;
  id: string;
  label: string;
}

interface HotStats {
  hotChars: number;
  hotCap: number;
  needsConsolidation: boolean;
  topicCount: number;
  archivedCount: number;
}

const daysFieldWidth = 72;
const targetMenuWidth = 220;

const TABS: readonly (readonly [MemoryTab, Parameters<typeof uiText>[0]])[] = [
  ["pinned", "memoryTabPinned"],
  ["core", "memoryTabCore"],
  ["topics", "memoryTabTopics"],
  ["journal", "memoryTabJournal"],
  ["archive", "memoryTabArchive"],
];

function entryMeta(entry: MemoryEntryView): string {
  const parts = [entry.id, entry.section];
  if (entry.topic) parts.push(`topic:${entry.topic}`);
  if (entry.month) parts.push(entry.month);
  if (entry.date) parts.push(entry.date);
  if (entry.author) parts.push(`@${entry.author}`);
  if (entry.archiveReason) parts.push(entry.archiveReason);
  return parts.join(" · ");
}

export function MemorySettings(props: { phone?: boolean }) {
  const host = useHost();
  const c = colors();
  const saving = signal(false);
  const consolidating = signal(false);
  const loading = signal(false);
  const tab = signal<MemoryTab>("core");
  const selectedKey = signal<string>("");
  const searchInput = signal("");
  const submittedQuery = signal("");
  const typedDays = signal<string | undefined>(undefined);
  const daysInvalid = signal(false);

  // Fine-grained state per tier so expanding a topic/month or archiving a single
  // entry updates only that slice without unmounting lists or resetting scroll position.
  const stats = signal<HotStats | undefined>(undefined);
  const pinnedLines = signal<string[]>([]);
  const coreEntries = signal<MemoryEntryView[]>([]);
  const topicList = signal<MemoryTopicSummaryView[]>([]);
  const topicEntriesBySlug = signal<Record<string, MemoryEntryView[]>>({});
  const expandedTopic = signal<string | undefined>(undefined);
  const loadingTopic = signal<string | undefined>(undefined);
  const journalMonths = signal<string[]>([]);
  const journalEntriesByMonth = signal<Record<string, MemoryEntryView[]>>({});
  const expandedMonth = signal<string | undefined>(undefined);
  const loadingMonth = signal<string | undefined>(undefined);
  const archivedEntries = signal<MemoryEntryView[]>([]);
  const archivedLoaded = signal(false);
  const searchHits = signal<{ entry: MemoryEntryView; score: number }[]>([]);

  const settings = (): MemoryGovernanceSettings =>
    host.section<MemoryGovernanceSettings>("memory", "settings") ?? {
      autoConsolidate: true,
      trashDays: MEMORY_TRASH_DAYS.default,
    };

  const targets = (): TargetOption[] => {
    const projectTargets: TargetOption[] = host
      .projects()
      .filter((p) => p.kind !== "agent_home" && !p.archived)
      .map((p) => ({
        key: `project:${p.id}`,
        scope: "project",
        id: p.id,
        label: `[${uiText("memoryProjectTag")}] ${p.name}`,
      }));
    const agentTargets: TargetOption[] = host.people().map((a) => ({
      key: `agent:${a.id}`,
      scope: "agent",
      id: a.id,
      label: `[${uiText("memoryAgentTag")}] ${a.name}`,
    }));
    return [...projectTargets, ...agentTargets];
  };

  const currentTarget = (): TargetOption | undefined => {
    const all = targets();
    const chosen = selectedKey();
    return all.find((t) => t.key === chosen) ?? all[0];
  };

  function targetArgs(target: TargetOption): Record<string, unknown> {
    return {
      scope: target.scope,
      ...(target.scope === "project"
        ? { projectId: target.id }
        : { agentId: target.id }),
    };
  }

  function applyOverview(res: MemoryInspectResult) {
    const ov = res.overview;
    stats.set({
      hotChars: ov.hotChars,
      hotCap: ov.hotCap,
      needsConsolidation: ov.needsConsolidation,
      topicCount: ov.topics.length,
      archivedCount: ov.archivedCount,
    });
    pinnedLines.set(ov.pinned);
    coreEntries.set(ov.core);
    topicList.set(ov.topics);
    journalMonths.set(ov.journalMonths);
    if (res.archived !== undefined) {
      archivedEntries.set(res.archived);
      archivedLoaded.set(true);
    }
    if (res.searchHits !== undefined) {
      searchHits.set(res.searchHits);
    }
  }

  async function saveSettings(patch: Partial<MemoryGovernanceSettings>) {
    if (saving()) return;
    saving.set(true);
    await host.action(() => host.call("memory", "setSettings", patch));
    saving.set(false);
  }

  async function commitDays() {
    const raw = (typedDays() ?? "").trim();
    typedDays.set(undefined);
    if (raw === "") {
      daysInvalid.set(false);
      return;
    }
    const parsed = Number(raw);
    if (
      !Number.isInteger(parsed) ||
      parsed < MEMORY_TRASH_DAYS.min ||
      parsed > MEMORY_TRASH_DAYS.max
    ) {
      daysInvalid.set(true);
      return;
    }
    daysInvalid.set(false);
    if (parsed !== settings().trashDays) {
      await saveSettings({ trashDays: parsed });
    }
  }

  async function loadOverview(options?: { includeArchived?: boolean }) {
    const target = currentTarget();
    if (!target || !host.can("memory.inspect")) return;
    loading.set(true);
    try {
      const res = await host.call<MemoryInspectResult>("memory", "inspect", {
        ...targetArgs(target),
        includeArchived: options?.includeArchived === true,
      });
      applyOverview(res);
    } catch {
      // Errors are surfaced by host.call when not silent.
    } finally {
      loading.set(false);
    }
  }

  async function runSearch(query: string) {
    const target = currentTarget();
    if (!target || !host.can("memory.inspect")) return;
    const trimmed = query.trim();
    if (trimmed === "") {
      searchHits.set([]);
      return;
    }
    loading.set(true);
    try {
      const res = await host.call<MemoryInspectResult>("memory", "inspect", {
        ...targetArgs(target),
        query: trimmed,
        includeArchived: true,
      });
      searchHits.set(res.searchHits ?? []);
    } catch {
      // Errors are surfaced by host.call when not silent.
    } finally {
      loading.set(false);
    }
  }

  async function toggleTopic(slug: string) {
    if (expandedTopic() === slug) {
      expandedTopic.set(undefined);
      return;
    }
    expandedTopic.set(slug);
    if (topicEntriesBySlug()[slug] !== undefined) return;
    const target = currentTarget();
    if (!target || !host.can("memory.inspect")) return;
    loadingTopic.set(slug);
    try {
      const res = await host.call<MemoryInspectResult>("memory", "inspect", {
        ...targetArgs(target),
        topic: slug,
      });
      topicEntriesBySlug.update((prev) => ({
        ...prev,
        [slug]: res.topicEntries ?? [],
      }));
    } catch {
      // Handled by host.call.
    } finally {
      if (loadingTopic() === slug) loadingTopic.set(undefined);
    }
  }

  async function toggleMonth(month: string) {
    if (expandedMonth() === month) {
      expandedMonth.set(undefined);
      return;
    }
    expandedMonth.set(month);
    if (journalEntriesByMonth()[month] !== undefined) return;
    const target = currentTarget();
    if (!target || !host.can("memory.inspect")) return;
    loadingMonth.set(month);
    try {
      const res = await host.call<MemoryInspectResult>("memory", "inspect", {
        ...targetArgs(target),
        month,
      });
      journalEntriesByMonth.update((prev) => ({
        ...prev,
        [month]: res.journalEntries ?? [],
      }));
    } catch {
      // Handled by host.call.
    } finally {
      if (loadingMonth() === month) loadingMonth.set(undefined);
    }
  }

  effect(() => {
    const target = currentTarget();
    if (target && selectedKey() !== target.key) {
      selectedKey.set(target.key);
    }
  });

  // Reload overview only when the selected project/agent target changes.
  effect(() => {
    const key = currentTarget()?.key;
    if (!key || !host.can("memory.inspect")) return;
    topicEntriesBySlug.set({});
    journalEntriesByMonth.set({});
    expandedTopic.set(undefined);
    expandedMonth.set(undefined);
    archivedLoaded.set(false);
    void loadOverview({ includeArchived: tab() === "archive" });
  });

  // Lazily load trash entries only when switching to the Trash tab.
  effect(() => {
    if (tab() !== "archive" || archivedLoaded()) return;
    if (host.can("memory.inspect")) {
      void loadOverview({ includeArchived: true });
    }
  });

  // Run search only when submittedQuery changes.
  effect(() => {
    const q = submittedQuery();
    if (q.trim() !== "") void runSearch(q);
  });

  async function consolidateNow() {
    const target = currentTarget();
    if (!target || consolidating()) return;
    consolidating.set(true);
    const res = await host.action(() =>
      host.call<MemoryConsolidateResultView>("memory", "consolidate", {
        ...targetArgs(target),
        force: true,
      }),
    );
    consolidating.set(false);
    if (res) {
      showToast({
        title: res.ran
          ? uiText("memoryConsolidatedToast", {
              before: res.beforeChars,
              after: res.afterChars,
              topics: res.movedToTopics,
              journal: res.movedToJournal,
            })
          : uiText("memoryAlreadyCompactToast"),
        tone: "green",
      });
      topicEntriesBySlug.set({});
      journalEntriesByMonth.set({});
      await loadOverview({ includeArchived: tab() === "archive" });
    }
  }

  async function archiveEntry(entry: MemoryEntryView) {
    const target = currentTarget();
    if (!target) return;
    const res = await host.action(() =>
      host.call<{ entry: MemoryEntryView }>("memory", "archive", {
        ...targetArgs(target),
        id: entry.id,
      }),
    );
    if (!res) return;
    // Optimistically remove only the archived row in place so the list never resets scroll.
    coreEntries.update((list) => list.filter((e) => e.id !== entry.id));
    if (entry.topic !== undefined) {
      const slug = entry.topic;
      topicEntriesBySlug.update((map) =>
        map[slug] === undefined
          ? map
          : { ...map, [slug]: map[slug]!.filter((e) => e.id !== entry.id) },
      );
      topicList.update((list) =>
        list.map((t) =>
          t.slug === slug ? { ...t, count: Math.max(0, t.count - 1) } : t,
        ),
      );
    }
    if (entry.month !== undefined) {
      const m = entry.month;
      journalEntriesByMonth.update((map) =>
        map[m] === undefined
          ? map
          : { ...map, [m]: map[m]!.filter((e) => e.id !== entry.id) },
      );
    }
    searchHits.update((hits) =>
      hits.map((h) =>
        h.entry.id === entry.id
          ? { ...h, entry: res.entry ?? { ...entry, tier: "archive" } }
          : h,
      ),
    );
    archivedEntries.update((list) => [
      res.entry ?? { ...entry, tier: "archive" },
      ...list.filter((e) => e.id !== entry.id),
    ]);
    stats.update((s) =>
      s === undefined ? s : { ...s, archivedCount: s.archivedCount + 1 },
    );
    showToast({ title: uiText("memoryArchivedToast"), tone: "green" });
  }

  async function restoreEntry(entry: MemoryEntryView) {
    const target = currentTarget();
    if (!target) return;
    const res = await host.action(() =>
      host.call<{ entry: MemoryEntryView }>("memory", "restore", {
        ...targetArgs(target),
        id: entry.id,
      }),
    );
    if (!res) return;
    // Update in place without replacing the whole overview so scroll position stays intact.
    archivedEntries.update((list) => list.filter((e) => e.id !== entry.id));
    const restored = res.entry;
    if (restored?.tier === "core") {
      coreEntries.update((list) => [...list, restored]);
    } else if (restored?.tier === "topic" && restored.topic !== undefined) {
      const slug = restored.topic;
      topicEntriesBySlug.update((map) =>
        map[slug] === undefined
          ? map
          : { ...map, [slug]: [...map[slug]!, restored] },
      );
      topicList.update((list) =>
        list.map((t) => (t.slug === slug ? { ...t, count: t.count + 1 } : t)),
      );
    }
    searchHits.update((hits) =>
      hits.map((h) =>
        h.entry.id === entry.id && restored ? { ...h, entry: restored } : h,
      ),
    );
    stats.update((s) =>
      s === undefined
        ? s
        : { ...s, archivedCount: Math.max(0, s.archivedCount - 1) },
    );
    showToast({ title: uiText("memoryRestoredToast"), tone: "green" });
  }

  const rowStyle = {
    ...row,
    minHeight: space[40],
    gap: space[16],
    paddingHorizontal: space[16],
    paddingVertical: space[8],
    borderBottomWidth: 1,
    borderColor: c().border,
  };

  const entryRowStyle = {
    ...row,
    gap: space[12],
    paddingHorizontal: space[16],
    paddingVertical: space[8],
    borderBottomWidth: 1,
    borderColor: c().border,
    alignItems: "flex-start" as const,
  };

  const nestedEntryRowStyle = {
    ...entryRowStyle,
    paddingLeft: space[24],
    backgroundColor: c().surface,
  };

  return (
    <View style={grow}>
      <If when={!host.can("memory.setSettings")}>
        <EmptyState
          size="page"
          width="narrow"
          style={emptyStyle}
          status={host.state().ops.length ? "error" : "loading"}
          loading={uiText("loadingEllipsis")}
          error={{
            art: "book",
            tone: "quiet",
            title: uiText("memorySettingsUnsupported"),
            description: uiText("loadFailedUnsupported"),
          }}
          empty={{ title: uiText("memorySettingsUnsupported") }}
        />
      </If>

      <If when={host.can("memory.setSettings")}>
        <View style={{ flexShrink: 0 }}>
          <SectionHeader
            title={uiText("memoryGovernance")}
            phone={props.phone}
          />

          <View style={rowStyle}>
            <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
              <Label>{uiText("memoryAutoConsolidate")}</Label>
              <Label variant="small" tone="muted">
                {uiText("memoryAutoConsolidateHint")}
              </Label>
            </View>
            <ToggleSwitch
              label={uiText("memoryAutoConsolidate")}
              checked={settings().autoConsolidate}
              disabled={saving()}
              onChange={(checked) =>
                void saveSettings({ autoConsolidate: checked })
              }
            />
          </View>

          <View style={rowStyle}>
            <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
              <Label>{uiText("memoryTrashDays")}</Label>
              <Label variant="small" tone={daysInvalid() ? "red" : "muted"}>
                {uiText(
                  daysInvalid()
                    ? "memoryTrashDaysInvalid"
                    : "memoryTrashDaysHint",
                  { min: MEMORY_TRASH_DAYS.min, max: MEMORY_TRASH_DAYS.max },
                )}
              </Label>
            </View>
            <Field
              label={uiText("memoryTrashDays")}
              value={typedDays() ?? String(settings().trashDays)}
              onChange={(value) => typedDays.set(value)}
              onSubmit={() => void commitDays()}
              onBlur={() => void commitDays()}
              style={{ width: daysFieldWidth }}
            />
          </View>

          <SectionHeader title={uiText("memoryExplorer")} phone={props.phone} />

          <If
            when={targets().length > 0}
            else={
              <View style={rowStyle}>
                <Label tone="muted">{uiText("memoryNoTargets")}</Label>
              </View>
            }
          >
            <View style={rowStyle}>
              <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                <Label>{uiText("memoryScopeTarget")}</Label>
                <If when={stats() !== undefined}>
                  <Label
                    variant="small"
                    tone={stats()?.needsConsolidation ? "warning" : "muted"}
                  >
                    {uiText("memoryHotUsage", {
                      used: stats()!.hotChars,
                      cap: stats()!.hotCap,
                      topics: stats()!.topicCount,
                      archived: stats()!.archivedCount,
                    })}
                    {stats()!.needsConsolidation
                      ? ` · ${uiText("memoryNeedsConsolidation")}`
                      : ""}
                  </Label>
                </If>
              </View>
              <ActionMenu
                label={uiText("memoryScopeTarget")}
                value={currentTarget()?.label ?? ""}
                triggerStyle={{
                  width: targetMenuWidth,
                  height: space[24],
                  paddingLeft: space[12],
                  paddingRight: space[8],
                }}
              >
                <Each of={targets()} key={(item) => item.key}>
                  {(item) => (
                    <ActionItem
                      label={item().label}
                      checked={item().key === currentTarget()?.key}
                      onSelect={() => {
                        selectedKey.set(item().key);
                        submittedQuery.set("");
                        searchInput.set("");
                      }}
                    />
                  )}
                </Each>
              </ActionMenu>
              <Button
                label={uiText(
                  consolidating()
                    ? "memoryConsolidating"
                    : "memoryConsolidateNow",
                )}
                tone="plain"
                busy={consolidating()}
                disabled={consolidating() || loading()}
                onPress={() => void consolidateNow()}
              />
            </View>

            <View style={rowStyle}>
              <Field
                label={uiText("memorySearchPlaceholder")}
                placeholder={uiText("memorySearchPlaceholder")}
                value={searchInput()}
                onChange={(v) => searchInput.set(v)}
                onSubmit={() => submittedQuery.set(searchInput())}
                style={{ flex: 1 }}
              />
              <Button
                label={uiText("memorySearchButton")}
                tone="plain"
                onPress={() => submittedQuery.set(searchInput())}
              />
              <If when={submittedQuery().trim() !== ""}>
                <Button
                  label={uiText("memorySearchClear")}
                  tone="ghost"
                  onPress={() => {
                    searchInput.set("");
                    submittedQuery.set("");
                  }}
                />
              </If>
            </View>

            <If when={submittedQuery().trim() === ""}>
              <View
                style={{
                  ...row,
                  gap: space[4],
                  paddingHorizontal: space[16],
                  paddingVertical: space[8],
                  borderBottomWidth: 1,
                  borderColor: c().border,
                  flexWrap: "wrap",
                }}
              >
                <Each of={TABS}>
                  {(item) => (
                    <Button
                      label={uiText(item()[1])}
                      tone={tab() === item()[0] ? "primary" : "ghost"}
                      selected={tab() === item()[0]}
                      onPress={() => tab.set(item()[0])}
                    />
                  )}
                </Each>
              </View>
            </If>
          </If>
        </View>

        <If when={targets().length > 0}>
          <SmoothScroll style={grow} scrollbar={false}>
            <If
              when={submittedQuery().trim() !== ""}
              else={
                <View>
                  <If when={tab() === "pinned"}>
                    <If
                      when={pinnedLines().length > 0}
                      else={
                        <View style={rowStyle}>
                          <Label variant="small" tone="muted">
                            {uiText("memoryEmptyPinned")}
                          </Label>
                        </View>
                      }
                    >
                      <Each of={pinnedLines()}>
                        {(line) => (
                          <View style={entryRowStyle}>
                            <Label style={{ flex: 1 }}>{line()}</Label>
                          </View>
                        )}
                      </Each>
                    </If>
                  </If>

                  <If when={tab() === "core"}>
                    <If
                      when={coreEntries().length > 0}
                      else={
                        <View style={rowStyle}>
                          <Label variant="small" tone="muted">
                            {uiText("memoryEmptyCore")}
                          </Label>
                        </View>
                      }
                    >
                      <Each of={coreEntries()} key={(item) => item.id}>
                        {(item) => (
                          <View style={entryRowStyle}>
                            <View
                              style={{ flex: 1, minWidth: 0, gap: space[2] }}
                            >
                              <Label>{item().text}</Label>
                              <Label variant="small" tone="muted">
                                {entryMeta(item())}
                              </Label>
                            </View>
                            <Button
                              label={uiText("memoryArchiveAction")}
                              tone="ghost"
                              onPress={() => void archiveEntry(item())}
                            />
                          </View>
                        )}
                      </Each>
                    </If>
                  </If>

                  <If when={tab() === "topics"}>
                    <If
                      when={topicList().length > 0}
                      else={
                        <View style={rowStyle}>
                          <Label variant="small" tone="muted">
                            {uiText("memoryEmptyTopics")}
                          </Label>
                        </View>
                      }
                    >
                      <Each of={topicList()} key={(item) => item.slug}>
                        {(item) => (
                          <View>
                            <View
                              role="button"
                              onPress={() => void toggleTopic(item().slug)}
                              hoverStyle={{ backgroundColor: c().selected }}
                              style={{
                                ...entryRowStyle,
                                cursor: "pointer",
                                backgroundColor:
                                  expandedTopic() === item().slug
                                    ? c().selected
                                    : c().canvas,
                              }}
                            >
                              <View
                                style={{ flex: 1, minWidth: 0, gap: space[2] }}
                              >
                                <Label>
                                  {item().title} ({item().slug}) ·{" "}
                                  {item().count}
                                </Label>
                                <Label variant="small" tone="muted">
                                  {item().summary}
                                </Label>
                              </View>
                            </View>
                            <If when={expandedTopic() === item().slug}>
                              <If
                                when={loadingTopic() === item().slug}
                                else={
                                  <Each
                                    of={topicEntriesBySlug()[item().slug] ?? []}
                                    key={(entry) => entry.id}
                                  >
                                    {(entry) => (
                                      <View style={nestedEntryRowStyle}>
                                        <View
                                          style={{
                                            flex: 1,
                                            minWidth: 0,
                                            gap: space[2],
                                          }}
                                        >
                                          <Label>{entry().text}</Label>
                                          <Label variant="small" tone="muted">
                                            {entryMeta(entry())}
                                          </Label>
                                        </View>
                                        <Button
                                          label={uiText("memoryArchiveAction")}
                                          tone="ghost"
                                          onPress={() =>
                                            void archiveEntry(entry())
                                          }
                                        />
                                      </View>
                                    )}
                                  </Each>
                                }
                              >
                                <View style={nestedEntryRowStyle}>
                                  <Label variant="small" tone="muted">
                                    {uiText("loadingEllipsis")}
                                  </Label>
                                </View>
                              </If>
                            </If>
                          </View>
                        )}
                      </Each>
                    </If>
                  </If>

                  <If when={tab() === "journal"}>
                    <If
                      when={journalMonths().length > 0}
                      else={
                        <View style={rowStyle}>
                          <Label variant="small" tone="muted">
                            {uiText("memoryEmptyJournal")}
                          </Label>
                        </View>
                      }
                    >
                      <Each of={journalMonths()}>
                        {(month) => (
                          <View>
                            <View
                              role="button"
                              onPress={() => void toggleMonth(month())}
                              hoverStyle={{ backgroundColor: c().selected }}
                              style={{
                                ...entryRowStyle,
                                cursor: "pointer",
                                backgroundColor:
                                  expandedMonth() === month()
                                    ? c().selected
                                    : c().canvas,
                              }}
                            >
                              <Label>{month()}</Label>
                            </View>
                            <If when={expandedMonth() === month()}>
                              <If
                                when={loadingMonth() === month()}
                                else={
                                  <Each
                                    of={journalEntriesByMonth()[month()] ?? []}
                                    key={(entry) => entry.id}
                                  >
                                    {(entry) => (
                                      <View style={nestedEntryRowStyle}>
                                        <View
                                          style={{
                                            flex: 1,
                                            minWidth: 0,
                                            gap: space[2],
                                          }}
                                        >
                                          <Label>{entry().text}</Label>
                                          <Label variant="small" tone="muted">
                                            {entryMeta(entry())}
                                          </Label>
                                        </View>
                                        <Button
                                          label={uiText("memoryArchiveAction")}
                                          tone="ghost"
                                          onPress={() =>
                                            void archiveEntry(entry())
                                          }
                                        />
                                      </View>
                                    )}
                                  </Each>
                                }
                              >
                                <View style={nestedEntryRowStyle}>
                                  <Label variant="small" tone="muted">
                                    {uiText("loadingEllipsis")}
                                  </Label>
                                </View>
                              </If>
                            </If>
                          </View>
                        )}
                      </Each>
                    </If>
                  </If>

                  <If when={tab() === "archive"}>
                    <If
                      when={archivedEntries().length > 0}
                      else={
                        <View style={rowStyle}>
                          <Label variant="small" tone="muted">
                            {uiText("memoryEmptyArchive")}
                          </Label>
                        </View>
                      }
                    >
                      <Each of={archivedEntries()} key={(item) => item.id}>
                        {(item) => (
                          <View style={entryRowStyle}>
                            <View
                              style={{ flex: 1, minWidth: 0, gap: space[2] }}
                            >
                              <Label>{item().text}</Label>
                              <Label variant="small" tone="muted">
                                {entryMeta(item())}
                              </Label>
                            </View>
                            <Button
                              label={uiText("memoryRestoreAction")}
                              tone="plain"
                              onPress={() => void restoreEntry(item())}
                            />
                          </View>
                        )}
                      </Each>
                    </If>
                  </If>
                </View>
              }
            >
              <If
                when={searchHits().length > 0}
                else={
                  <View style={rowStyle}>
                    <Label variant="small" tone="muted">
                      {uiText("memorySearchEmpty")}
                    </Label>
                  </View>
                }
              >
                <Each of={searchHits()} key={(item) => item.entry.id}>
                  {(item) => (
                    <View style={entryRowStyle}>
                      <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                        <Label>{item().entry.text}</Label>
                        <Label variant="small" tone="muted">
                          {entryMeta(item().entry)}
                        </Label>
                      </View>
                      <If
                        when={item().entry.tier === "archive"}
                        else={
                          <Button
                            label={uiText("memoryArchiveAction")}
                            tone="ghost"
                            onPress={() => void archiveEntry(item().entry)}
                          />
                        }
                      >
                        <Button
                          label={uiText("memoryRestoreAction")}
                          tone="plain"
                          onPress={() => void restoreEntry(item().entry)}
                        />
                      </If>
                    </View>
                  )}
                </Each>
              </If>
            </If>
          </SmoothScroll>
        </If>
      </If>
    </View>
  );
}
