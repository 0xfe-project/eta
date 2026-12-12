import type { MemoryInspectResult } from "@eta/client-contracts";
import { keepPreviousData } from "@tanstack/query-core";
import { mount, signal, Text, View } from "nsh";
import { memoryApi } from "../../src/api/domains/memory";
import { tasksApi } from "../../src/api/domains/tasks";
import { useTransport } from "../../src/api/transport";
import { QueryClientCtx, useQueryClient } from "../../src/query/client";
import { QueryProvider } from "../../src/query/provider";
import { useInfiniteQuery } from "../../src/query/use-infinite-query";
import { useQueries } from "../../src/query/use-queries";
import { useQuery } from "../../src/query/use-query";
import { useSubscription } from "../../src/query/use-subscription";
import { createHost, Host, useHost } from "../../src/services/host";

function Btn(props: { label: string; onPress: () => void }) {
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
    >
      <Text>{props.label}</Text>
    </View>
  );
}

function SiblingItemObserver(props: {
  name: string;
  itemKey: () => string;
  fetchItem: (key: string) => Promise<string>;
}) {
  const query = useQuery(() => ({
    queryKey: ["item", props.itemKey()],
    queryFn: () => props.fetchItem(props.itemKey()),
    staleTime: 10_000,
    placeholderData: keepPreviousData<string>,
  }));
  return <Text>{`${props.name}:${query.data() ?? "empty"}`}</Text>;
}

function OfflineProbe(props: { fetchProbe: () => Promise<string> }) {
  const probe = useQuery(() => ({
    queryKey: ["offline-probe"],
    queryFn: props.fetchProbe,
    staleTime: 0,
  }));
  return (
    <View>
      <Text>{`probePaused:${probe.fetchStatus() === "paused"}`}</Text>
      <Text>{`probeData:${probe.data() ?? "none"}`}</Text>
    </View>
  );
}

function HarnessBody(props: {
  originLabel: () => string;
  onOriginSwitch: () => void;
  onReconnectSameOrigin: () => void;
  onDropOffline: () => void;
  onOpenConnection: () => void;
  onToggleProvider: () => void;
}) {
  const host = useHost();
  const transport = useTransport();
  const ctxAccessor = QueryClientCtx();
  const hookClient = useQueryClient();

  const itemKey = signal("alpha");
  const itemFetchCount = signal(0);
  const showThird = signal(false);
  const showFourth = signal(false);
  const deferBeta = signal(false);
  let betaResolve: ((value: string) => void) | undefined;

  const showOfflineProbe = signal(false);
  const probeFetchCount = signal(0);

  const queryIds = signal(["q1", "q2"]);

  async function fetchItem(key: string): Promise<string> {
    itemFetchCount.update((n) => n + 1);
    const prefix = host.address()?.origin.includes("beta.invalid")
      ? "beta-host:"
      : "";
    if (key === "beta" && deferBeta()) {
      return new Promise<string>((resolve) => {
        betaResolve = resolve;
      });
    }
    return `${prefix}val:${key}`;
  }

  async function fetchProbe(): Promise<string> {
    probeFetchCount.update((n) => n + 1);
    return "online-ok";
  }

  const primary = useQuery(() => ({
    queryKey: ["item", itemKey()],
    queryFn: () => fetchItem(itemKey()),
    staleTime: 10_000,
    placeholderData: keepPreviousData<string>,
  }));

  const inf = useInfiniteQuery(() => ({
    queryKey: ["infinite", "pages"],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) =>
      pageParam === 0
        ? { items: ["p0-a", "p0-b"], nextCursor: 1 as number | undefined }
        : { items: ["p1-c"], nextCursor: undefined as number | undefined },
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    staleTime: 60_000,
  }));

  const combined = useQueries(() => ({
    queries: queryIds().map((id) => ({
      queryKey: ["multi", id],
      queryFn: async () => id,
      staleTime: 60_000,
    })),
    combine: (results) =>
      results.map((r) => (r.data as string | undefined) ?? "?").join("+"),
  }));

  const taskSub = useSubscription(() => tasksApi.subscriptions.detail("t1"));
  const memSub = useSubscription(() => memoryApi.subscriptions.settings());
  const memOverview = useQuery(() =>
    memoryApi.queries.overview(
      transport,
      { scope: "agent", id: "agent-1" },
      false,
      "inline",
    ),
  );

  let releaseOptimistic: (() => void) | undefined;

  return (
    <View>
      <Text>{`ctxPresent:${ctxAccessor !== undefined}`}</Text>
      <Text>{`origin:${props.originLabel()}`}</Text>
      <Text>{`itemFetches:${itemFetchCount()}`}</Text>
      <Text>{`q1:${primary.data() ?? "empty"}`}</Text>
      <Text>{`q1Settled:${primary.settledStatus()}`}</Text>
      <Text>{`q1Placeholder:${primary.isPlaceholderData()}`}</Text>
      <Text>{`q1Fetching:${primary.isFetching()}`}</Text>
      <SiblingItemObserver name="q2" itemKey={itemKey} fetchItem={fetchItem} />
      <If when={showThird()}>
        <SiblingItemObserver
          name="q3"
          itemKey={itemKey}
          fetchItem={fetchItem}
        />
      </If>
      <If when={showFourth()}>
        <SiblingItemObserver
          name="q4"
          itemKey={itemKey}
          fetchItem={fetchItem}
        />
      </If>
      <Text>
        {`inf:${
          inf
            .data()
            ?.pages.map((p) => p.items.join(","))
            .join("|") ?? "none"
        }`}
      </Text>
      <Text>{`infHasNext:${inf.hasNextPage()}`}</Text>
      <Text>{`combined:${combined()}`}</Text>
      <Text>{`taskStatus:${taskSub.status()}`}</Text>
      <Text>{`taskTitle:${taskSub.data()?.detail.title ?? "none"}`}</Text>
      <Text>{`memSub:${memSub.status()}`}</Text>
      <Text>{`memEntries:${memOverview.data()?.overview.core.length ?? -1}`}</Text>
      <Text>{`probeFetches:${probeFetchCount()}`}</Text>
      <If when={showOfflineProbe()}>
        <OfflineProbe fetchProbe={fetchProbe} />
      </If>

      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        <Btn label="Mount third observer" onPress={() => showThird.set(true)} />
        <Btn
          label="Mount fourth observer"
          onPress={() => showFourth.set(true)}
        />
        <Btn
          label="Switch to beta deferred"
          onPress={() => {
            deferBeta.set(true);
            itemKey.set("beta");
          }}
        />
        <Btn
          label="Resolve beta"
          onPress={() => {
            deferBeta.set(false);
            betaResolve?.("val:beta");
            betaResolve = undefined;
          }}
        />
        <Btn
          label="Fetch next infinite page"
          onPress={() => {
            void inf.fetchNextPage();
          }}
        />
        <Btn
          label="Add query q3"
          onPress={() => queryIds.set(["q1", "q2", "q3"])}
        />
        <Btn
          label="Push task detail"
          onPress={() => {
            host.state.update((prev) => ({
              ...prev,
              targets: {
                ...prev.targets,
                "tasks.t1": {
                  version: 2,
                  revisions: { detail: "r2" },
                  sections: {
                    detail: {
                      id: "t1",
                      number: 1,
                      title: "Real Detail",
                      status: "todo",
                    },
                    activity: [],
                  },
                },
              },
            }));
          }}
        />
        <Btn
          label="Patch optimistic task"
          onPress={() => {
            void host
              .optimistic(
                "t1",
                { title: "Optimistic Detail" },
                () =>
                  new Promise<void>((_resolve, reject) => {
                    releaseOptimistic = () => reject(new Error("revert"));
                  }),
              )
              .catch(() => {});
          }}
        />
        <Btn
          label="Release optimistic"
          onPress={() => {
            releaseOptimistic?.();
            releaseOptimistic = undefined;
          }}
        />
        <Btn
          label="Invalidate item"
          onPress={() => {
            void hookClient().invalidateQueries({ queryKey: ["item"] });
          }}
        />
        <Btn
          label="Reconnect same origin"
          onPress={props.onReconnectSameOrigin}
        />
        <Btn label="Switch origin" onPress={props.onOriginSwitch} />
        <Btn
          label="Drop offline and mount probe"
          onPress={() => {
            props.onDropOffline();
            showOfflineProbe.set(true);
          }}
        />
        <Btn label="Open connection" onPress={props.onOpenConnection} />
        <Btn label="Toggle QueryProvider" onPress={props.onToggleProvider} />
      </View>
    </View>
  );
}

function Fixture() {
  const host = createHost();
  const originLabel = signal("http://alpha.invalid");
  const useExplicitProvider = signal(false);

  host.address.set({ origin: "http://alpha.invalid" });
  host.state.update((prev) => ({
    ...prev,
    status: "open",
    ops: ["memory.inspect", "memory.setSettings"],
    targets: {
      ...prev.targets,
      tasks: {
        version: 1,
        revisions: { list: "r1" },
        sections: {
          list: [
            { id: "t1", number: 1, title: "Board Summary", status: "todo" },
          ],
        },
      },
      // Exists with empty sections: domain-locked ready predicate must remain loading.
      "tasks.t1": {
        version: 1,
        revisions: {},
        sections: {},
      },
      memory: {
        version: 1,
        revisions: { settings: "m1" },
        sections: {
          settings: {
            autoConsolidate: true,
            trashDays: 30,
          },
        },
      },
    },
  }));

  host.call = async <T,>(target: string, action: string): Promise<T> => {
    if (target === "memory" && action === "inspect") {
      const result: MemoryInspectResult = {
        overview: {
          scope: "agent",
          id: "agent-1",
          name: "Agent 1",
          mainPath: "/tmp/MEMORY.md",
          isV2: true,
          hotChars: 0,
          hotCap: 12_000,
          softCap: 8_000,
          needsConsolidation: false,
          pinned: [],
          core: [],
          topics: [],
          journalMonths: [],
          archivedCount: 0,
        },
      };
      return result as T;
    }
    return {} as T;
  };

  const body = () => (
    <HarnessBody
      originLabel={originLabel}
      onReconnectSameOrigin={() => {
        host.state.update((prev) => ({ ...prev, status: "reconnecting" }));
        host.state.update((prev) => ({ ...prev, status: "open" }));
      }}
      onOriginSwitch={() => {
        originLabel.set("http://beta.invalid");
        host.address.set({ origin: "http://beta.invalid" });
      }}
      onDropOffline={() => {
        host.state.update((prev) => ({ ...prev, status: "connecting" }));
      }}
      onOpenConnection={() => {
        host.state.update((prev) => ({ ...prev, status: "open" }));
      }}
      onToggleProvider={() => {
        useExplicitProvider.update((v) => !v);
      }}
    />
  );

  return (
    <Host.Provider value={host}>
      <If when={!useExplicitProvider()}>{() => body()}</If>
      <If when={useExplicitProvider()}>
        {() => <QueryProvider host={host}>{body()}</QueryProvider>}
      </If>
    </Host.Provider>
  );
}

mount(Fixture);
