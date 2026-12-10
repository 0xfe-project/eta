import type {
  MemoryConsolidateResultView,
  MemoryEntryView,
  MemoryGovernanceScope,
  MemoryGovernanceSettings,
  MemoryInspectResult,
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
  const activeTopic = signal<string | undefined>(undefined);
  const activeMonth = signal<string | undefined>(undefined);
  const searchInput = signal("");
  const submittedQuery = signal("");
  const inspected = signal<MemoryInspectResult | undefined>(undefined);
  const typedDays = signal<string | undefined>(undefined);
  const daysInvalid = signal(false);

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

  async function refresh() {
    const target = currentTarget();
    if (!target || !host.can("memory.inspect")) {
      inspected.set(undefined);
      return;
    }
    loading.set(true);
    try {
      const args: Record<string, unknown> = {
        scope: target.scope,
        ...(target.scope === "project"
          ? { projectId: target.id }
          : { agentId: target.id }),
        ...(activeTopic() === undefined ? {} : { topic: activeTopic() }),
        ...(activeMonth() === undefined ? {} : { month: activeMonth() }),
        ...(submittedQuery().trim() === ""
          ? {}
          : { query: submittedQuery().trim() }),
        includeArchived: tab() === "archive" || submittedQuery().trim() !== "",
      };
      const res = await host.call<MemoryInspectResult>(
        "memory",
        "inspect",
        args,
      );
      inspected.set(res);
    } catch {
      // Errors are surfaced by host.call when not silent.
    } finally {
      loading.set(false);
    }
  }

  effect(() => {
    const target = currentTarget();
    if (target && selectedKey() !== target.key) {
      selectedKey.set(target.key);
    }
  });

  effect(() => {
    // Track reactive dependencies and re-inspect whenever selection changes.
    void currentTarget()?.key;
    void tab();
    void activeTopic();
    void activeMonth();
    void submittedQuery();
    if (host.can("memory.inspect")) void refresh();
  });

  async function consolidateNow() {
    const target = currentTarget();
    if (!target || consolidating()) return;
    consolidating.set(true);
    const res = await host.action(() =>
      host.call<MemoryConsolidateResultView>("memory", "consolidate", {
        scope: target.scope,
        ...(target.scope === "project"
          ? { projectId: target.id }
          : { agentId: target.id }),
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
      await refresh();
    }
  }

  async function archiveEntry(id: string) {
    const target = currentTarget();
    if (!target) return;
    const ok = await host.action(() =>
      host.call("memory", "archive", {
        scope: target.scope,
        ...(target.scope === "project"
          ? { projectId: target.id }
          : { agentId: target.id }),
        id,
      }),
    );
    if (ok) {
      showToast({ title: uiText("memoryArchivedToast"), tone: "green" });
      await refresh();
    }
  }

  async function restoreEntry(id: string) {
    const target = currentTarget();
    if (!target) return;
    const ok = await host.action(() =>
      host.call("memory", "restore", {
        scope: target.scope,
        ...(target.scope === "project"
          ? { projectId: target.id }
          : { agentId: target.id }),
        id,
      }),
    );
    if (ok) {
      showToast({ title: uiText("memoryRestoredToast"), tone: "green" });
      await refresh();
    }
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

  const overview = () => inspected()?.overview;
  const searchHits = () => inspected()?.searchHits;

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
        <SectionHeader title={uiText("memoryGovernance")} phone={props.phone} />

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
              <If when={overview() !== undefined}>
                <Label
                  variant="small"
                  tone={overview()?.needsConsolidation ? "warning" : "muted"}
                >
                  {uiText("memoryHotUsage", {
                    used: overview()!.hotChars,
                    cap: overview()!.hotCap,
                    topics: overview()!.topics.length,
                    archived: overview()!.archivedCount,
                  })}
                  {overview()!.needsConsolidation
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
                      activeTopic.set(undefined);
                      activeMonth.set(undefined);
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

          <If
            when={submittedQuery().trim() !== ""}
            else={
              <View>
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
                        onPress={() => {
                          tab.set(item()[0]);
                          activeTopic.set(undefined);
                          activeMonth.set(undefined);
                        }}
                      />
                    )}
                  </Each>
                </View>

                <If when={tab() === "pinned"}>
                  <If
                    when={(overview()?.pinned.length ?? 0) > 0}
                    else={
                      <View style={rowStyle}>
                        <Label variant="small" tone="muted">
                          {uiText("memoryEmptyPinned")}
                        </Label>
                      </View>
                    }
                  >
                    <Each of={overview()?.pinned ?? []}>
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
                    when={(overview()?.core.length ?? 0) > 0}
                    else={
                      <View style={rowStyle}>
                        <Label variant="small" tone="muted">
                          {uiText("memoryEmptyCore")}
                        </Label>
                      </View>
                    }
                  >
                    <Each of={overview()?.core ?? []} key={(item) => item.id}>
                      {(item) => (
                        <View style={entryRowStyle}>
                          <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                            <Label>{item().text}</Label>
                            <Label variant="small" tone="muted">
                              {entryMeta(item())}
                            </Label>
                          </View>
                          <Button
                            label={uiText("memoryArchiveAction")}
                            tone="ghost"
                            onPress={() => void archiveEntry(item().id)}
                          />
                        </View>
                      )}
                    </Each>
                  </If>
                </If>

                <If when={tab() === "topics"}>
                  <If
                    when={activeTopic() !== undefined}
                    else={
                      <If
                        when={(overview()?.topics.length ?? 0) > 0}
                        else={
                          <View style={rowStyle}>
                            <Label variant="small" tone="muted">
                              {uiText("memoryEmptyTopics")}
                            </Label>
                          </View>
                        }
                      >
                        <Each
                          of={overview()?.topics ?? []}
                          key={(item) => item.slug}
                        >
                          {(item) => (
                            <View
                              role="button"
                              onPress={() => activeTopic.set(item().slug)}
                              hoverStyle={{ backgroundColor: c().selected }}
                              style={{ ...entryRowStyle, cursor: "pointer" }}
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
                          )}
                        </Each>
                      </If>
                    }
                  >
                    <View style={rowStyle}>
                      <Button
                        label={uiText("memoryBackToList")}
                        tone="ghost"
                        onPress={() => activeTopic.set(undefined)}
                      />
                      <Label>{activeTopic()}</Label>
                    </View>
                    <Each
                      of={inspected()?.topicEntries ?? []}
                      key={(item) => item.id}
                    >
                      {(item) => (
                        <View style={entryRowStyle}>
                          <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                            <Label>{item().text}</Label>
                            <Label variant="small" tone="muted">
                              {entryMeta(item())}
                            </Label>
                          </View>
                          <Button
                            label={uiText("memoryArchiveAction")}
                            tone="ghost"
                            onPress={() => void archiveEntry(item().id)}
                          />
                        </View>
                      )}
                    </Each>
                  </If>
                </If>

                <If when={tab() === "journal"}>
                  <If
                    when={activeMonth() !== undefined}
                    else={
                      <If
                        when={(overview()?.journalMonths.length ?? 0) > 0}
                        else={
                          <View style={rowStyle}>
                            <Label variant="small" tone="muted">
                              {uiText("memoryEmptyJournal")}
                            </Label>
                          </View>
                        }
                      >
                        <Each of={overview()?.journalMonths ?? []}>
                          {(month) => (
                            <View
                              role="button"
                              onPress={() => activeMonth.set(month())}
                              hoverStyle={{ backgroundColor: c().selected }}
                              style={{ ...entryRowStyle, cursor: "pointer" }}
                            >
                              <Label>{month()}</Label>
                            </View>
                          )}
                        </Each>
                      </If>
                    }
                  >
                    <View style={rowStyle}>
                      <Button
                        label={uiText("memoryBackToList")}
                        tone="ghost"
                        onPress={() => activeMonth.set(undefined)}
                      />
                      <Label>{activeMonth()}</Label>
                    </View>
                    <Each
                      of={inspected()?.journalEntries ?? []}
                      key={(item) => item.id}
                    >
                      {(item) => (
                        <View style={entryRowStyle}>
                          <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                            <Label>{item().text}</Label>
                            <Label variant="small" tone="muted">
                              {entryMeta(item())}
                            </Label>
                          </View>
                          <Button
                            label={uiText("memoryArchiveAction")}
                            tone="ghost"
                            onPress={() => void archiveEntry(item().id)}
                          />
                        </View>
                      )}
                    </Each>
                  </If>
                </If>

                <If when={tab() === "archive"}>
                  <If
                    when={(inspected()?.archived?.length ?? 0) > 0}
                    else={
                      <View style={rowStyle}>
                        <Label variant="small" tone="muted">
                          {uiText("memoryEmptyArchive")}
                        </Label>
                      </View>
                    }
                  >
                    <Each
                      of={inspected()?.archived ?? []}
                      key={(item) => item.id}
                    >
                      {(item) => (
                        <View style={entryRowStyle}>
                          <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                            <Label>{item().text}</Label>
                            <Label variant="small" tone="muted">
                              {entryMeta(item())}
                            </Label>
                          </View>
                          <Button
                            label={uiText("memoryRestoreAction")}
                            tone="plain"
                            onPress={() => void restoreEntry(item().id)}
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
              when={(searchHits()?.length ?? 0) > 0}
              else={
                <View style={rowStyle}>
                  <Label variant="small" tone="muted">
                    {uiText("memorySearchEmpty")}
                  </Label>
                </View>
              }
            >
              <Each of={searchHits() ?? []} key={(item) => item.entry.id}>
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
                          onPress={() => void archiveEntry(item().entry.id)}
                        />
                      }
                    >
                      <Button
                        label={uiText("memoryRestoreAction")}
                        tone="plain"
                        onPress={() => void restoreEntry(item().entry.id)}
                      />
                    </If>
                  </View>
                )}
              </Each>
            </If>
          </If>
        </If>
      </If>
    </SmoothScroll>
  );
}
