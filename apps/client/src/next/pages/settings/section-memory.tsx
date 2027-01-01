import type { MemoryTab } from "../../../api/domains/memory";
import { MEMORY_AGENT_HOT_CAP, MEMORY_TRASH_DAYS } from "@eta/client-contracts";
import { signal, View, windowSize } from "nsh";
import { useMemoryGovernance } from "../../../api/domains/memory";
import { formatLocale, uiText, useText } from "../../../i18n";
import { NEXT_PHONE_WIDTH } from "../../../shared/next-responsive";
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

const daysFieldWidth = 72;

export function MemorySection() {
  const text = useText();
  const lang = () => (formatLocale().startsWith("zh") ? "zh" : "en");
  const notice = signal<{ tone: "green" | "red"; text: string } | undefined>(
    undefined,
  );

  const mem = useMemoryGovernance({
    errorPolicy: "inline",
    onFeedback: (fb) => notice.set(fb),
  });

  const {
    host,
    settingsSub,
    settings,
    saving,
    consolidating,
    loading,
    tab,
    searchInput,
    submittedQuery,
    typedBudget,
    budgetInvalid,
    commitBudget,
    typedDays,
    daysInvalid,
    targets,
    currentTarget,
    stats,
    pinnedLines,
    coreEntries,
    topicList,
    topicEntriesFor,
    expandedTopic,
    emptyText,
    loadingTopic,
    journalMonths,
    journalEntriesFor,
    expandedMonth,
    loadingMonth,
    archivedEntries,
    searchHits,
    saveSettings,
    commitDays,
    selectTarget,
    toggleTopic,
    toggleMonth,
    consolidateNow,
    archiveEntry,
    restoreEntry,
  } = mem;

  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;
  /** Which memory is shown and its button: beside the usage, or under it on a phone. */
  const targetControls = () => (
    <View style={{ ...row, gap: space[8], flex: isPhone() ? 1 : undefined }}>
      <View style={{ flex: isPhone() ? 1 : undefined, minWidth: 0 }}>
        <SetSelect
          testID="next-memory-target-select"
          label={uiText("memoryScopeTarget")}
          value={currentTarget()?.key ?? ""}
          options={targets().map((t) => ({
            value: t.key,
            label: t.label,
          }))}
          onChange={selectTarget}
          fullWidth={isPhone()}
        />
      </View>
      <If when={host.can("memory.consolidate")}>
        <SetButton
          testID="next-memory-consolidate-btn"
          label={uiText(
            consolidating() ? "memoryConsolidating" : "memoryConsolidateNow",
          )}
          disabled={consolidating() || loading()}
          onPress={() => {
            notice.set(undefined);
            void consolidateNow();
          }}
        />
      </If>
    </View>
  );

  return (
    <View testID="next-settings-memory" style={{ gap: space[24] }}>
      <If
        when={host.can("memory.setSettings")}
        else={
          <SetSection searchRowId="memory-governance" title={text("memory")}>
            <SetRow
              title={uiText("memorySettingsUnsupported")}
              description={uiText("loadFailedUnsupported")}
            />
          </SetSection>
        }
      >
        <SetSection
          searchRowId="memory-governance"
          title={lang() === "zh" ? "记忆治理" : "Memory Governance"}
        >
          <SetRow
            title={uiText("memoryAutoConsolidate")}
            description={uiText("memoryAutoConsolidateHint")}
            trailing={
              <SetToggle
                testID="next-memory-auto-consolidate-toggle"
                label={uiText("memoryAutoConsolidate")}
                checked={settings().autoConsolidate}
                disabled={saving()}
                onChange={(checked) => {
                  notice.set(undefined);
                  void saveSettings({ autoConsolidate: checked });
                }}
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
                onBlur={() => {
                  notice.set(undefined);
                  void commitDays();
                }}
                onSubmit={() => {
                  notice.set(undefined);
                  void commitDays();
                }}
                style={{ width: daysFieldWidth }}
              />
            }
          />
          <If when={settings().agentHotCap !== undefined}>
            <SetRow
              divider
              title={uiText("memoryAgentBudget")}
              description={uiText(
                budgetInvalid()
                  ? "memoryTrashDaysInvalid"
                  : "memoryAgentBudgetHint",
                {
                  min: MEMORY_AGENT_HOT_CAP.min,
                  max: MEMORY_AGENT_HOT_CAP.max,
                },
              )}
              trailing={
                <SetInput
                  testID="next-memory-agent-budget-input"
                  label={uiText("memoryAgentBudget")}
                  value={typedBudget() ?? String(settings().agentHotCap)}
                  mono
                  invalid={budgetInvalid()}
                  onChange={typedBudget.set}
                  onBlur={() => {
                    notice.set(undefined);
                    void commitBudget();
                  }}
                  onSubmit={() => {
                    notice.set(undefined);
                    void commitBudget();
                  }}
                  style={{ width: daysFieldWidth }}
                />
              }
            />
          </If>
        </SetSection>

        <SetSection title={uiText("memoryExplorer")}>
          <If
            when={targets().length > 0}
            else={
              <NextEmptyState
                testID="next-settings-memory-empty"
                size="card"
                load={settingsSub}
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
              description={stats() !== undefined ? stats()!.usage : undefined}
              trailing={isPhone() ? undefined : targetControls()}
            />
            <If when={isPhone()}>
              <SetRow style={{ paddingTop: 0 }}>{targetControls()}</SetRow>
            </If>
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
              <SetRow
                divider
                style={isPhone() ? { paddingHorizontal: space[12] } : undefined}
              >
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
                  style={isPhone() ? { flexWrap: "wrap", gap: 0 } : undefined}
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
                          description={emptyText("memoryEmptyPinned")}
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
                          description={emptyText("memoryEmptyCore")}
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
                          description={emptyText("memoryEmptyTopics")}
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
                              onPress={() => toggleTopic(item().slug)}
                            />
                            <If when={expandedTopic() === item().slug}>
                              <If
                                when={loadingTopic() === item().slug}
                                else={
                                  <Each
                                    of={topicEntriesFor(item().slug)}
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
                          description={emptyText("memoryEmptyJournal")}
                        />
                      }
                    >
                      <Each of={journalMonths()}>
                        {(month) => (
                          <View>
                            <SetRow
                              divider
                              title={month()}
                              onPress={() => toggleMonth(month())}
                            />
                            <If when={expandedMonth() === month()}>
                              <If
                                when={loadingMonth() === month()}
                                else={
                                  <Each
                                    of={journalEntriesFor(month())}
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
                          description={emptyText("memoryEmptyArchive")}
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
                  <SetRow
                    divider
                    description={emptyText("memorySearchEmpty")}
                  />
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
