import type {
  MemoryConsolidateResultView,
  MemoryEntryView,
  MemoryGovernanceScope,
  MemoryGovernanceSettings,
  MemoryTargetArgs,
} from "@eta/client-contracts";
import type { ErrorPolicy, EtaMutationOptions } from "../eta-query";
import type { ApiTransport } from "../transport";
import { MEMORY_AGENT_HOT_CAP, MEMORY_TRASH_DAYS } from "@eta/client-contracts";
import { computed, effect, signal } from "nsh";
import {
  queryOptions,
  skipToken,
  useMutation,
  useQuery,
} from "tanstack-query-nsh";
import { uiText } from "../../i18n";
import { problemText } from "../../services/problem-text";
import { etaMutationOptions } from "../eta-query";
import { queryKeys } from "../keys";
import { useTransport } from "../transport";
import { useSubscription } from "../use-subscription";

export type MemoryTab = "pinned" | "core" | "topics" | "journal" | "archive";

export interface MemoryTargetOption {
  key: string;
  scope: MemoryGovernanceScope;
  id: string;
  label: string;
}

export interface MemoryScopeVars {
  scope: MemoryGovernanceScope;
  id: string;
}

interface MemoryEntryVars extends MemoryScopeVars {
  entryId: string;
}

export interface MemoryFeedback {
  tone: "green" | "red";
  text: string;
}

function memoryTargetArgs(
  scope: MemoryGovernanceScope,
  id: string,
): MemoryTargetArgs {
  return scope === "project"
    ? { scope: "project", projectId: id }
    : { scope: "agent", agentId: id };
}

/** Keeps the last answer on screen while the next one is read, but only for the same target. */
const keepSameTarget =
  (target: MemoryScopeVars | undefined) =>
  <TData>(
    previous: TData | undefined,
    query: { queryKey: readonly unknown[] } | undefined,
  ): TData | undefined =>
    query?.queryKey[1] === target?.scope && query?.queryKey[2] === target?.id
      ? previous
      : undefined;

const memoryApi = {
  subscriptions: {
    settings: () => ({
      target: "memory",
      op: "memory.setSettings",
      ready: (reader: { section: <T>(key: string) => T | undefined }) =>
        reader.section<MemoryGovernanceSettings>("settings") !== undefined,
      select: (reader: { section: <T>(key: string) => T | undefined }) =>
        reader.section<MemoryGovernanceSettings>("settings"),
    }),
  },

  queries: {
    overview: (
      transport: ApiTransport,
      target: MemoryScopeVars | undefined,
      includeArchived: boolean,
      agentHotCap: number | undefined,
      errorPolicy: ErrorPolicy,
    ) =>
      queryOptions({
        queryKey: target
          ? queryKeys.memory.overview(
              target.scope,
              target.id,
              includeArchived,
              target.scope === "agent" ? agentHotCap : undefined,
            )
          : (["memory", "overview", "none"] as const),
        queryFn:
          target && transport.host.can("memory.inspect")
            ? () =>
                transport.trpc.memory.inspect.query({
                  ...memoryTargetArgs(target.scope, target.id),
                  includeArchived,
                })
            : skipToken,
        placeholderData: keepSameTarget(target),
        meta: { errorPolicy },
      }),

    search: (
      transport: ApiTransport,
      target: MemoryScopeVars | undefined,
      query: string,
      errorPolicy: ErrorPolicy,
    ) => {
      const trimmed = query.trim();
      return queryOptions({
        queryKey: target
          ? queryKeys.memory.search(target.scope, target.id, trimmed)
          : (["memory", "search", "none"] as const),
        queryFn:
          target && trimmed !== "" && transport.host.can("memory.inspect")
            ? () =>
                transport.trpc.memory.inspect.query({
                  ...memoryTargetArgs(target.scope, target.id),
                  query: trimmed,
                  includeArchived: true,
                })
            : skipToken,
        placeholderData: keepSameTarget(target),
        meta: { errorPolicy },
      });
    },

    topic: (
      transport: ApiTransport,
      target: MemoryScopeVars | undefined,
      slug: string | undefined,
      errorPolicy: ErrorPolicy,
    ) =>
      queryOptions({
        queryKey:
          target && slug
            ? queryKeys.memory.topic(target.scope, target.id, slug)
            : (["memory", "topic", "none"] as const),
        queryFn:
          target && slug && transport.host.can("memory.inspect")
            ? () =>
                transport.trpc.memory.inspect.query({
                  ...memoryTargetArgs(target.scope, target.id),
                  topic: slug,
                })
            : skipToken,
        meta: { errorPolicy },
      }),

    month: (
      transport: ApiTransport,
      target: MemoryScopeVars | undefined,
      month: string | undefined,
      errorPolicy: ErrorPolicy,
    ) =>
      queryOptions({
        queryKey:
          target && month
            ? queryKeys.memory.month(target.scope, target.id, month)
            : (["memory", "month", "none"] as const),
        queryFn:
          target && month && transport.host.can("memory.inspect")
            ? () =>
                transport.trpc.memory.inspect.query({
                  ...memoryTargetArgs(target.scope, target.id),
                  month,
                })
            : skipToken,
        meta: { errorPolicy },
      }),
  },

  mutations: {
    setSettings: (
      transport: ApiTransport,
      errorPolicy: ErrorPolicy,
      callbacks?: Pick<
        EtaMutationOptions<unknown, Error, Partial<MemoryGovernanceSettings>>,
        "onSuccess" | "onError"
      >,
    ) =>
      etaMutationOptions(transport, {
        // Keep edits in submission order even when a previous save is slow.
        scope: { id: "memory.setSettings" },
        mutationFn: (patch: Partial<MemoryGovernanceSettings>) =>
          transport.trpc.memory.setSettings.mutate(patch),
        errorPolicy,
        ...callbacks,
      }),

    consolidate: (
      transport: ApiTransport,
      errorPolicy: ErrorPolicy,
      callbacks?: Pick<
        EtaMutationOptions<MemoryConsolidateResultView, Error, MemoryScopeVars>,
        "onSuccess" | "onError"
      >,
    ) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: MemoryScopeVars) =>
          transport.trpc.memory.consolidate.mutate({
            ...memoryTargetArgs(vars.scope, vars.id),
            force: true,
          }),
        invalidates: (
          _res: MemoryConsolidateResultView,
          vars: MemoryScopeVars,
        ) => [queryKeys.memory.scope(vars.scope, vars.id)],
        errorPolicy,
        ...callbacks,
      }),

    archive: (
      transport: ApiTransport,
      errorPolicy: ErrorPolicy,
      callbacks?: Pick<
        EtaMutationOptions<{ entry: MemoryEntryView }, Error, MemoryEntryVars>,
        "onSuccess" | "onError"
      >,
    ) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: MemoryEntryVars) =>
          transport.trpc.memory.archive.mutate({
            ...memoryTargetArgs(vars.scope, vars.id),
            id: vars.entryId,
          }),
        invalidates: (
          _res: { entry: MemoryEntryView },
          vars: MemoryEntryVars,
        ) => [queryKeys.memory.scope(vars.scope, vars.id)],
        errorPolicy,
        ...callbacks,
      }),

    restore: (
      transport: ApiTransport,
      errorPolicy: ErrorPolicy,
      callbacks?: Pick<
        EtaMutationOptions<{ entry: MemoryEntryView }, Error, MemoryEntryVars>,
        "onSuccess" | "onError"
      >,
    ) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: MemoryEntryVars) =>
          transport.trpc.memory.restore.mutate({
            ...memoryTargetArgs(vars.scope, vars.id),
            id: vars.entryId,
          }),
        invalidates: (
          _res: { entry: MemoryEntryView },
          vars: MemoryEntryVars,
        ) => [queryKeys.memory.scope(vars.scope, vars.id)],
        errorPolicy,
        ...callbacks,
      }),
  },
};

/**
 * Shared reactive controller for both Legacy (`pages/settings/memory.tsx`)
 * and Next (`next/pages/settings/section-memory.tsx`) Memory Governance UIs.
 */
export function useMemoryGovernance(options: {
  errorPolicy: ErrorPolicy;
  onFeedback?: (feedback: MemoryFeedback) => void;
}) {
  const transport = useTransport();
  const { host } = transport;
  const queryErrorPolicy: ErrorPolicy =
    options.errorPolicy === "inline" ? "inline" : "inline";

  const settingsSub = useSubscription(() => memoryApi.subscriptions.settings());

  const tab = signal<MemoryTab>("core");
  const selectedKey = signal("");
  const searchInput = signal("");
  const submittedQuery = signal("");
  const typedBudget = signal<string | undefined>(undefined);
  const budgetInvalid = signal(false);
  const typedDays = signal<string | undefined>(undefined);
  const daysInvalid = signal(false);
  const expandedTopic = signal<string | undefined>(undefined);
  const expandedMonth = signal<string | undefined>(undefined);

  const settings = (): MemoryGovernanceSettings =>
    settingsSub.data() ?? {
      autoConsolidate: true,
      trashDays: MEMORY_TRASH_DAYS.default,
    };

  const targets = (): MemoryTargetOption[] => {
    const projectTargets: MemoryTargetOption[] = host
      .projects()
      .filter((p) => p.kind !== "agent_home" && !p.archived)
      .map((p) => ({
        key: `project:${p.id}`,
        scope: "project",
        id: p.id,
        label: `[${uiText("memoryProjectTag")}] ${p.name}`,
      }));
    const agentTargets: MemoryTargetOption[] = host.people().map((a) => ({
      key: `agent:${a.id}`,
      scope: "agent",
      id: a.id,
      label: `[${uiText("memoryAgentTag")}] ${a.name}`,
    }));
    return [...projectTargets, ...agentTargets];
  };

  const currentTarget = (): MemoryTargetOption | undefined => {
    const all = targets();
    const chosen = selectedKey();
    return all.find((t) => t.key === chosen) ?? all[0];
  };

  const scopeTarget = computed<MemoryScopeVars | undefined>(() => {
    const t = currentTarget();
    return t ? { scope: t.scope, id: t.id } : undefined;
  });

  effect(() => {
    const t = currentTarget();
    if (t && selectedKey() !== t.key) {
      selectedKey.set(t.key);
    }
  });

  const overviewQuery = useQuery(() =>
    memoryApi.queries.overview(
      transport,
      scopeTarget(),
      tab() === "archive",
      settings().agentHotCap,
      queryErrorPolicy,
    ),
  );

  const searchQuery = useQuery(() =>
    memoryApi.queries.search(
      transport,
      scopeTarget(),
      submittedQuery(),
      queryErrorPolicy,
    ),
  );

  const topicQuery = useQuery(() =>
    memoryApi.queries.topic(
      transport,
      scopeTarget(),
      expandedTopic(),
      queryErrorPolicy,
    ),
  );

  const monthQuery = useQuery(() =>
    memoryApi.queries.month(
      transport,
      scopeTarget(),
      expandedMonth(),
      queryErrorPolicy,
    ),
  );

  if (options.errorPolicy === "inline" && options.onFeedback) {
    const notify = options.onFeedback;
    const reportQueryError = (err: unknown) => {
      if (err) notify({ tone: "red", text: problemText(err) });
    };
    effect(() => reportQueryError(overviewQuery.error()));
    effect(() => reportQueryError(searchQuery.error()));
    effect(() => reportQueryError(topicQuery.error()));
    effect(() => reportQueryError(monthQuery.error()));
  }

  const saveSettingsMutation = useMutation(() =>
    memoryApi.mutations.setSettings(transport, options.errorPolicy, {
      onError: (err) => {
        if (options.errorPolicy === "inline") {
          options.onFeedback?.({ tone: "red", text: problemText(err) });
        }
      },
    }),
  );

  const consolidateMutation = useMutation(() =>
    memoryApi.mutations.consolidate(transport, options.errorPolicy, {
      onSuccess: (res) => {
        options.onFeedback?.({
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
      },
      onError: (err) => {
        if (options.errorPolicy === "inline") {
          options.onFeedback?.({ tone: "red", text: problemText(err) });
        }
      },
    }),
  );

  const archiveMutation = useMutation(() =>
    memoryApi.mutations.archive(transport, options.errorPolicy, {
      onSuccess: () => {
        options.onFeedback?.({
          tone: "green",
          text: uiText("memoryArchivedToast"),
        });
      },
      onError: (err) => {
        if (options.errorPolicy === "inline") {
          options.onFeedback?.({ tone: "red", text: problemText(err) });
        }
      },
    }),
  );

  const restoreMutation = useMutation(() =>
    memoryApi.mutations.restore(transport, options.errorPolicy, {
      onSuccess: () => {
        options.onFeedback?.({
          tone: "green",
          text: uiText("memoryRestoredToast"),
        });
      },
      onError: (err) => {
        if (options.errorPolicy === "inline") {
          options.onFeedback?.({ tone: "red", text: problemText(err) });
        }
      },
    }),
  );

  const overview = () => overviewQuery.data()?.overview;
  const stats = () => {
    const ov = overview();
    if (!ov) return undefined;
    const usage = ov.prompt
      ? uiText("memoryPromptUsage", {
          used: ov.prompt.chars,
          cap: ov.hotCap,
          omitted: ov.prompt.omittedEntries,
        })
      : uiText("memoryHotUsage", {
          used: ov.hotChars,
          cap: ov.hotCap,
          topics: ov.topics.length,
          archived: ov.archivedCount,
        });
    const parts = [usage];
    if (ov.prompt?.omittedPinned)
      parts.push(
        uiText("memoryPinnedOmitted", { count: ov.prompt.omittedPinned }),
      );
    if (ov.prompt?.omittedIndex)
      parts.push(
        uiText("memoryIndexOmitted", { count: ov.prompt.omittedIndex }),
      );
    return {
      usage: parts.join(" · "),
      needsConsolidation: ov.needsConsolidation,
    };
  };
  const pinnedLines = () => overview()?.pinned ?? [];
  const coreEntries = () => overview()?.core ?? [];
  const topicList = () => overview()?.topics ?? [];
  const journalMonths = () => overview()?.journalMonths ?? [];
  const archivedEntries = () => overviewQuery.data()?.archived ?? [];
  const searchHits = () =>
    submittedQuery().trim() ? (searchQuery.data()?.searchHits ?? []) : [];
  const topicEntriesFor = (slug: string) =>
    expandedTopic() === slug ? (topicQuery.data()?.topicEntries ?? []) : [];
  const journalEntriesFor = (month: string) =>
    expandedMonth() === month ? (monthQuery.data()?.journalEntries ?? []) : [];
  /** What an empty list says: that it is still being read, or could not be, before "nothing yet". */
  const emptyText = (
    empty:
      | "memoryEmptyPinned"
      | "memoryEmptyCore"
      | "memoryEmptyTopics"
      | "memoryEmptyJournal"
      | "memoryEmptyArchive"
      | "memorySearchEmpty",
  ): string => {
    const query = empty === "memorySearchEmpty" ? searchQuery : overviewQuery;
    if (query.isError()) return uiText("memoryReadFailed");
    return uiText(
      query.data() === undefined || query.isPlaceholderData()
        ? "loadingEllipsis"
        : empty,
    );
  };
  const loadingTopic = () =>
    topicQuery.isLoading() ? expandedTopic() : undefined;
  const loadingMonth = () =>
    monthQuery.isLoading() ? expandedMonth() : undefined;

  async function saveSettings(patch: Partial<MemoryGovernanceSettings>) {
    await saveSettingsMutation.mutateAsync(patch).catch(() => {});
  }

  async function commitBudget() {
    const raw = typedBudget()?.trim();
    const current = settings().agentHotCap;
    if (raw === undefined || current === undefined) return;
    const cap = Number(raw);
    if (
      !/^\d+$/.test(raw) ||
      cap < MEMORY_AGENT_HOT_CAP.min ||
      cap > MEMORY_AGENT_HOT_CAP.max
    ) {
      budgetInvalid.set(true);
      return;
    }
    budgetInvalid.set(false);
    typedBudget.set(undefined);
    // A change back to the last acknowledged value must also supersede a pending edit.
    if (cap !== current || saveSettingsMutation.isPending())
      await saveSettings({ agentHotCap: cap });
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
    if (parsed !== settings().trashDays || saveSettingsMutation.isPending()) {
      await saveSettings({ trashDays: parsed });
    }
  }

  function selectTarget(key: string) {
    selectedKey.set(key);
    expandedTopic.set(undefined);
    expandedMonth.set(undefined);
    submittedQuery.set("");
    searchInput.set("");
  }

  function toggleTopic(slug: string) {
    expandedTopic.set(expandedTopic() === slug ? undefined : slug);
  }

  function toggleMonth(month: string) {
    expandedMonth.set(expandedMonth() === month ? undefined : month);
  }

  async function consolidateNow() {
    const t = scopeTarget();
    if (!t || consolidateMutation.isPending()) return;
    await consolidateMutation.mutateAsync(t).catch(() => {});
  }

  async function archiveEntry(entry: MemoryEntryView) {
    const t = scopeTarget();
    if (!t) return;
    await archiveMutation
      .mutateAsync({ ...t, entryId: entry.id })
      .catch(() => {});
  }

  async function restoreEntry(entry: MemoryEntryView) {
    const t = scopeTarget();
    if (!t) return;
    await restoreMutation
      .mutateAsync({ ...t, entryId: entry.id })
      .catch(() => {});
  }

  return {
    host,
    settingsSub,
    settings,
    saving: saveSettingsMutation.isPending,
    consolidating: consolidateMutation.isPending,
    loading: computed(
      () => overviewQuery.isFetching() || searchQuery.isFetching(),
    ),
    tab,
    selectedKey,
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
  };
}
