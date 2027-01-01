import type { MemoryTab } from "../../api/domains/memory";
import { MEMORY_AGENT_HOT_CAP, MEMORY_TRASH_DAYS } from "@eta/client-contracts";
import { View } from "nsh";
import { useMemoryGovernance } from "../../api/domains/memory";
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
import { formatMemoryEntryMeta } from "../../shared/settings-builders";
import { emptyStyle, SectionHeader } from "./section";

const daysFieldWidth = 72;
const targetMenuWidth = 220;
/** Leaves the button its place beside the menu on the narrowest phones. */
const phoneTargetMenuWidth = 180;
/** Narrower than this, the menu and the button go under the text. */
const targetTextWidth = 200;

const TABS: readonly (readonly [MemoryTab, Parameters<typeof uiText>[0]])[] = [
  ["pinned", "memoryTabPinned"],
  ["core", "memoryTabCore"],
  ["topics", "memoryTabTopics"],
  ["journal", "memoryTabJournal"],
  ["archive", "memoryTabArchive"],
];

const entryMeta = formatMemoryEntryMeta;

export function MemorySettings(props: { phone?: boolean }) {
  const c = colors();
  const mem = useMemoryGovernance({
    errorPolicy: "global",
    onFeedback: (fb) => showToast({ title: fb.text, tone: fb.tone }),
  });

  const {
    host,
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
    <SmoothScroll style={grow} scrollbar={false}>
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
        <View>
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
          <If when={settings().agentHotCap !== undefined}>
            <View style={rowStyle}>
              <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                <Label>{uiText("memoryAgentBudget")}</Label>
                <Label variant="small" tone={budgetInvalid() ? "red" : "muted"}>
                  {uiText(
                    budgetInvalid()
                      ? "memoryTrashDaysInvalid"
                      : "memoryAgentBudgetHint",
                    {
                      min: MEMORY_AGENT_HOT_CAP.min,
                      max: MEMORY_AGENT_HOT_CAP.max,
                    },
                  )}
                </Label>
              </View>
              <Field
                label={uiText("memoryAgentBudget")}
                value={typedBudget() ?? String(settings().agentHotCap)}
                onChange={(value) => typedBudget.set(value)}
                onSubmit={() => void commitBudget()}
                onBlur={() => void commitBudget()}
                style={{ width: daysFieldWidth }}
              />
            </View>
          </If>

          <SectionHeader title={uiText("memoryExplorer")} phone={props.phone} />

          <If
            when={targets().length > 0}
            else={
              <View style={rowStyle}>
                <Label tone="muted">{uiText("memoryNoTargets")}</Label>
              </View>
            }
          >
            <View style={{ ...rowStyle, flexWrap: "wrap" }}>
              <View
                style={{
                  flexGrow: 1,
                  flexShrink: 1,
                  flexBasis: targetTextWidth,
                  minWidth: 0,
                  gap: space[2],
                }}
              >
                <Label>{uiText("memoryScopeTarget")}</Label>
                <If when={stats() !== undefined}>
                  <Label
                    variant="small"
                    tone={stats()?.needsConsolidation ? "warning" : "muted"}
                  >
                    {stats()!.usage}
                    {stats()!.needsConsolidation
                      ? ` · ${uiText("memoryNeedsConsolidation")}`
                      : ""}
                  </Label>
                </If>
              </View>
              <View style={{ ...row, gap: space[16] }}>
                <ActionMenu
                  label={uiText("memoryScopeTarget")}
                  value={currentTarget()?.label ?? ""}
                  triggerStyle={{
                    width: props.phone ? phoneTargetMenuWidth : targetMenuWidth,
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
                        onSelect={() => selectTarget(item().key)}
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
          <View>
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
                            {emptyText("memoryEmptyPinned")}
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
                            {emptyText("memoryEmptyCore")}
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
                            {emptyText("memoryEmptyTopics")}
                          </Label>
                        </View>
                      }
                    >
                      <Each of={topicList()} key={(item) => item.slug}>
                        {(item) => (
                          <View>
                            <View
                              role="button"
                              onPress={() => toggleTopic(item().slug)}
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
                                    of={topicEntriesFor(item().slug)}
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
                            {emptyText("memoryEmptyJournal")}
                          </Label>
                        </View>
                      }
                    >
                      <Each of={journalMonths()}>
                        {(month) => (
                          <View>
                            <View
                              role="button"
                              onPress={() => toggleMonth(month())}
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
                                    of={journalEntriesFor(month())}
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
                            {emptyText("memoryEmptyArchive")}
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
                      {emptyText("memorySearchEmpty")}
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
          </View>
        </If>
      </If>
    </SmoothScroll>
  );
}
