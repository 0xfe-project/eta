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
import { formatLocale, uiText, useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import { problemText } from "../../../services/problem-text";
import { formatMemoryEntryMeta } from "../../../shared/settings-builders";
import { row } from "../../../shared/theme";
import { space } from "../../../shared/tokens";
import { NextEmptyState, NextListSkeleton, SegControl } from "../../ui";
import {
  SetButton,
  SetInput,
  SetPill,
  SetRow,
  SetSection,
  SetSelect,
  SetStatusBanner,
  SetToggle,
} from "./settings-primitives";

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

export function MemorySection() {
  const host = useHost();
  const text = useText();
  const lang = () => (formatLocale().startsWith("zh") ? "zh" : "en");
  const memoryLoad = useLoadState({
    targets: () => ["memory"],
    op: "memory.setSettings",
  });

  const saving = signal(false);
  const consolidating = signal(false);
  const loading = signal(false);
  const tab = signal<MemoryTab>("core");
  const selectedKey = signal("");
  const searchInput = signal("");
  const submittedQuery = signal("");
  const typedDays = signal<string | undefined>(undefined);
  const daysInvalid = signal(false);
  const notice = signal<{ tone: "green" | "red"; text: string } | undefined>(
    undefined,
  );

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
    notice.set(undefined);
    try {
      await host.call("memory", "setSettings", patch);
    } catch (cause) {
      notice.set({ tone: "red", text: problemText(cause) });
    } finally {
      saving.set(false);
    }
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
    } catch (cause) {
      notice.set({ tone: "red", text: problemText(cause) });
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
    } catch (cause) {
      notice.set({ tone: "red", text: problemText(cause) });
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
    } catch (cause) {
      notice.set({ tone: "red", text: problemText(cause) });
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
    } catch (cause) {
      notice.set({ tone: "red", text: problemText(cause) });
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

  effect(() => {
    if (tab() !== "archive" || archivedLoaded()) return;
    if (host.can("memory.inspect")) {
      void loadOverview({ includeArchived: true });
    }
  });

  effect(() => {
    const q = submittedQuery();
    if (q.trim() !== "") void runSearch(q);
  });

  async function consolidateNow() {
    const target = currentTarget();
    if (!target || consolidating()) return;
    consolidating.set(true);
    notice.set(undefined);
    try {
      const res = await host.call<MemoryConsolidateResultView>(
        "memory",
        "consolidate",
        {
          ...targetArgs(target),
          force: true,
        },
      );
      notice.set({
        tone: "green",
        text: res.ran
          ? uiText("memoryConsolidatedToast", {
              before: res.beforeChars,
              after: res.afterChars,
              topics: res.movedToTopics,
              journal: res.movedToJournal,
            })
          : uiText("memoryAlreadyCompactToast"),
      });
      topicEntriesBySlug.set({});
      journalEntriesByMonth.set({});
      await loadOverview({ includeArchived: tab() === "archive" });
    } catch (cause) {
      notice.set({ tone: "red", text: problemText(cause) });
    } finally {
      consolidating.set(false);
    }
  }

  async function archiveEntry(entry: MemoryEntryView) {
    const target = currentTarget();
    if (!target) return;
    try {
      const res = await host.call<{ entry: MemoryEntryView }>(
        "memory",
        "archive",
        {
          ...targetArgs(target),
          id: entry.id,
        },
      );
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
      notice.set({ tone: "green", text: uiText("memoryArchivedToast") });
    } catch (cause) {
      notice.set({ tone: "red", text: problemText(cause) });
    }
  }

  async function restoreEntry(entry: MemoryEntryView) {
    const target = currentTarget();
    if (!target) return;
    try {
      const res = await host.call<{ entry: MemoryEntryView }>(
        "memory",
        "restore",
        {
          ...targetArgs(target),
          id: entry.id,
        },
      );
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
      notice.set({ tone: "green", text: uiText("memoryRestoredToast") });
    } catch (cause) {
      notice.set({ tone: "red", text: problemText(cause) });
    }
  }

  return (
    <View testID="next-settings-memory" style={{ gap: space[24] }}>
      <If
        when={host.can("memory.setSettings")}
        else={
          <SetSection title={text("memory")}>
            <SetRow
              title={uiText("memorySettingsUnsupported")}
              description={uiText("loadFailedUnsupported")}
            />
          </SetSection>
        }
      >
        <SetSection title={lang() === "zh" ? "记忆治理" : "Memory Governance"}>
          <SetRow
            title={uiText("memoryAutoConsolidate")}
            description={uiText("memoryAutoConsolidateHint")}
            trailing={
              <SetToggle
                testID="next-memory-auto-consolidate-toggle"
                label={uiText("memoryAutoConsolidate")}
                checked={settings().autoConsolidate}
                disabled={saving()}
                onChange={(checked) =>
                  void saveSettings({ autoConsolidate: checked })
                }
              />
            }
          />
          <SetRow
            divider
            title={uiText("memoryTrashDays")}
            description={uiText(
              daysInvalid() ? "memoryTrashDaysInvalid" : "memoryTrashDaysHint",
              { min: MEMORY_TRASH_DAYS.min, max: MEMORY_TRASH_DAYS.max },
            )}
            trailing={
              <SetInput
                testID="next-memory-trash-days-input"
                label={uiText("memoryTrashDays")}
                value={typedDays() ?? String(settings().trashDays)}
                mono
                invalid={daysInvalid()}
                onChange={typedDays.set}
                onBlur={() => void commitDays()}
                onSubmit={() => void commitDays()}
                style={{ width: daysFieldWidth }}
              />
            }
          />
        </SetSection>

        <SetSection title={uiText("memoryExplorer")}>
          <If
            when={targets().length > 0}
            else={
              <NextEmptyState
                testID="next-settings-memory-empty"
                size="card"
                load={memoryLoad}
                loading={
                  <NextListSkeleton
                    label={text("nextLoadingSettings")}
                    compact
                    rows={3}
                  />
                }
                empty={{ title: uiText("memoryNoTargets") }}
              />
            }
          >
            <SetRow
              title={uiText("memoryScopeTarget")}
              titleBadge={
                stats()?.needsConsolidation ? (
                  <SetPill
                    label={uiText("memoryNeedsConsolidation")}
                    tone="warning"
                  />
                ) : undefined
              }
              description={
                stats() !== undefined
                  ? uiText("memoryHotUsage", {
                      used: stats()!.hotChars,
                      cap: stats()!.hotCap,
                      topics: stats()!.topicCount,
                      archived: stats()!.archivedCount,
                    })
                  : undefined
              }
              trailing={
                <View style={{ ...row, gap: space[8] }}>
                  <SetSelect
                    testID="next-memory-target-select"
                    label={uiText("memoryScopeTarget")}
                    value={currentTarget()?.key ?? ""}
                    options={targets().map((t) => ({
                      value: t.key,
                      label: t.label,
                    }))}
                    onChange={(key) => {
                      selectedKey.set(key);
                      submittedQuery.set("");
                      searchInput.set("");
                    }}
                  />
                  <If when={host.can("memory.consolidate")}>
                    <SetButton
                      testID="next-memory-consolidate-btn"
                      label={uiText(
                        consolidating()
                          ? "memoryConsolidating"
                          : "memoryConsolidateNow",
                      )}
                      disabled={consolidating() || loading()}
                      onPress={() => void consolidateNow()}
                    />
                  </If>
                </View>
              }
            />
            <SetRow divider>
              <View style={{ ...row, gap: space[8], flex: 1 }}>
                <SetInput
                  testID="next-memory-search-input"
                  label={uiText("memorySearchPlaceholder")}
                  placeholder={uiText("memorySearchPlaceholder")}
                  value={searchInput()}
                  onChange={searchInput.set}
                  onSubmit={() => submittedQuery.set(searchInput())}
                  style={{ flex: 1, minWidth: 0 }}
                />
                <SetButton
                  label={uiText("memorySearchButton")}
                  onPress={() => submittedQuery.set(searchInput())}
                />
                <If when={submittedQuery().trim() !== ""}>
                  <SetButton
                    label={uiText("memorySearchClear")}
                    tone="quiet"
                    onPress={() => {
                      searchInput.set("");
                      submittedQuery.set("");
                    }}
                  />
                </If>
              </View>
            </SetRow>

            <If when={submittedQuery().trim() === ""}>
              <SetRow divider>
                <SegControl
                  testID="next-memory-tabs"
                  value={tab()}
                  options={[
                    { value: "pinned", label: uiText("memoryTabPinned") },
                    { value: "core", label: uiText("memoryTabCore") },
                    { value: "topics", label: uiText("memoryTabTopics") },
                    { value: "journal", label: uiText("memoryTabJournal") },
                    { value: "archive", label: uiText("memoryTabArchive") },
                  ]}
                  onChange={(next) => tab.set(next as MemoryTab)}
                />
              </SetRow>
            </If>

            <If
              when={submittedQuery().trim() !== ""}
              else={
                <View>
                  <If when={tab() === "pinned"}>
                    <If
                      when={pinnedLines().length > 0}
                      else={
                        <SetRow
                          divider
                          description={uiText("memoryEmptyPinned")}
                        />
                      }
                    >
                      <Each of={pinnedLines()}>
                        {(line) => <SetRow divider title={line()} />}
                      </Each>
                    </If>
                  </If>

                  <If when={tab() === "core"}>
                    <If
                      when={coreEntries().length > 0}
                      else={
                        <SetRow
                          divider
                          description={uiText("memoryEmptyCore")}
                        />
                      }
                    >
                      <Each of={coreEntries()} key={(item) => item.id}>
                        {(item) => (
                          <SetRow
                            divider
                            title={item().text}
                            description={formatMemoryEntryMeta(item())}
                            descriptionMono
                            trailing={
                              <SetButton
                                label={uiText("memoryArchiveAction")}
                                tone="quiet"
                                onPress={() => void archiveEntry(item())}
                              />
                            }
                          />
                        )}
                      </Each>
                    </If>
                  </If>

                  <If when={tab() === "topics"}>
                    <If
                      when={topicList().length > 0}
                      else={
                        <SetRow
                          divider
                          description={uiText("memoryEmptyTopics")}
                        />
                      }
                    >
                      <Each of={topicList()} key={(item) => item.slug}>
                        {(item) => (
                          <View>
                            <SetRow
                              divider
                              title={`${item().title} (${item().slug}) · ${item().count}`}
                              description={item().summary}
                              onPress={() => void toggleTopic(item().slug)}
                            />
                            <If when={expandedTopic() === item().slug}>
                              <If
                                when={loadingTopic() === item().slug}
                                else={
                                  <Each
                                    of={topicEntriesBySlug()[item().slug] ?? []}
                                    key={(entry) => entry.id}
                                  >
                                    {(entry) => (
                                      <SetRow
                                        divider
                                        title={entry().text}
                                        description={formatMemoryEntryMeta(
                                          entry(),
                                        )}
                                        descriptionMono
                                        style={{ paddingLeft: space[32] }}
                                        trailing={
                                          <SetButton
                                            label={uiText(
                                              "memoryArchiveAction",
                                            )}
                                            tone="quiet"
                                            onPress={() =>
                                              void archiveEntry(entry())
                                            }
                                          />
                                        }
                                      />
                                    )}
                                  </Each>
                                }
                              >
                                <SetRow
                                  divider
                                  description={uiText("loadingEllipsis")}
                                  style={{ paddingLeft: space[32] }}
                                />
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
                        <SetRow
                          divider
                          description={uiText("memoryEmptyJournal")}
                        />
                      }
                    >
                      <Each of={journalMonths()}>
                        {(month) => (
                          <View>
                            <SetRow
                              divider
                              title={month()}
                              onPress={() => void toggleMonth(month())}
                            />
                            <If when={expandedMonth() === month()}>
                              <If
                                when={loadingMonth() === month()}
                                else={
                                  <Each
                                    of={journalEntriesByMonth()[month()] ?? []}
                                    key={(entry) => entry.id}
                                  >
                                    {(entry) => (
                                      <SetRow
                                        divider
                                        title={entry().text}
                                        description={formatMemoryEntryMeta(
                                          entry(),
                                        )}
                                        descriptionMono
                                        style={{ paddingLeft: space[32] }}
                                        trailing={
                                          <SetButton
                                            label={uiText(
                                              "memoryArchiveAction",
                                            )}
                                            tone="quiet"
                                            onPress={() =>
                                              void archiveEntry(entry())
                                            }
                                          />
                                        }
                                      />
                                    )}
                                  </Each>
                                }
                              >
                                <SetRow
                                  divider
                                  description={uiText("loadingEllipsis")}
                                  style={{ paddingLeft: space[32] }}
                                />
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
                        <SetRow
                          divider
                          description={uiText("memoryEmptyArchive")}
                        />
                      }
                    >
                      <Each of={archivedEntries()} key={(item) => item.id}>
                        {(item) => (
                          <SetRow
                            divider
                            title={item().text}
                            description={formatMemoryEntryMeta(item())}
                            descriptionMono
                            trailing={
                              <SetButton
                                label={uiText("memoryRestoreAction")}
                                onPress={() => void restoreEntry(item())}
                              />
                            }
                          />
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
                  <SetRow divider description={uiText("memorySearchEmpty")} />
                }
              >
                <Each of={searchHits()} key={(hit) => hit.entry.id}>
                  {(hit) => (
                    <SetRow
                      divider
                      title={hit().entry.text}
                      description={formatMemoryEntryMeta(hit().entry)}
                      descriptionMono
                      trailing={
                        hit().entry.tier === "archive" ? (
                          <SetButton
                            label={uiText("memoryRestoreAction")}
                            onPress={() => void restoreEntry(hit().entry)}
                          />
                        ) : (
                          <SetButton
                            label={uiText("memoryArchiveAction")}
                            tone="quiet"
                            onPress={() => void archiveEntry(hit().entry)}
                          />
                        )
                      }
                    />
                  )}
                </Each>
              </If>
            </If>
          </If>
        </SetSection>

        <If when={notice()}>
          {(msg) => <SetStatusBanner tone={msg().tone} text={msg().text} />}
        </If>
      </If>
    </View>
  );
}
