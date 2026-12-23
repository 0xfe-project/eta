import { WireError } from "@eta/client-contracts/wire";
import { effect, mount, signal, Text, View } from "nsh";
import {
  useMutation,
  useQuery,
  useQueryClientAccessor,
} from "tanstack-query-nsh";
import { tasksApi } from "../../src/api/domains/tasks";
import { etaMutationOptions } from "../../src/api/eta-query";
import { useTransport } from "../../src/api/transport";
import type { ApiTransport } from "../../src/api/transport";
import { createSubmitLock, useSubmit } from "../../src/api/use-submit";
import { createHost, Host, useHost } from "../../src/services/host";
import { activeToasts } from "../../src/shared/toast-store";

const fetches = signal(0);
globalThis.fetch = async () => {
  fetches.update((n) => n + 1);
  return new Response(JSON.stringify({ result: { data: {} } }), {
    headers: { "content-type": "application/json" },
  });
};

const calls = signal<string[]>([]);
const events = signal<string[]>([]);
const waiting: {
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
}[] = [];
let thrown: unknown;

const note = (event: string) => events.update((all) => [...all, event]);

function describe(error: unknown): string {
  if (error === undefined) return "none";
  const wire = error instanceof WireError ? error : undefined;
  return [
    wire ? "wire" : "plain",
    error === thrown ? "same" : "other",
    (error as Error).message,
    wire?.problem?.code ?? "-",
  ].join("|");
}

function handlers(name: string) {
  return {
    onSuccess: () => note(`${name}:ok`),
    onError: (error: unknown) => note(`${name}:fail:${describe(error)}`),
  };
}

function reported(name: string, outcome: Promise<boolean>) {
  void outcome.then((ok) => note(`${name}=${ok}`));
}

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

const voidOp = (transport: ApiTransport) =>
  etaMutationOptions(transport, {
    mutationFn: () => transport.trpc.tasks.cancelWatch.mutate({ taskId: "v" }),
  });

const countedOp = (transport: ApiTransport) =>
  etaMutationOptions(transport, {
    mutationFn: () =>
      transport.trpc.tasks.cancelWatch.mutate({ taskId: "counted" }),
    invalidates: [["counted"]],
  });

function useHandles() {
  const lock = createSubmitLock();
  return {
    lock,
    one: useSubmit(tasksApi.mutations.rerun, { errorPolicy: "banner" }),
    loud: useSubmit(tasksApi.mutations.rerun, { errorPolicy: "global" }),
    each: useSubmit(tasksApi.mutations.rerun, {
      errorPolicy: "silent",
      lock: "each",
      key: (vars) => vars.taskId,
    }),
    open: useSubmit(tasksApi.mutations.rerun, {
      errorPolicy: "inline",
      lock: "open",
    }),
    first: useSubmit(tasksApi.mutations.rerun, {
      errorPolicy: "banner",
      lock,
    }),
    second: useSubmit(tasksApi.mutations.rerun, {
      errorPolicy: "banner",
      lock,
    }),
    update: useSubmit(tasksApi.mutations.update, { errorPolicy: "banner" }),
    nothing: useSubmit(voidOp, { errorPolicy: "banner" }),
    counted: useSubmit(countedOp, { errorPolicy: "silent" }),
    gap: useSubmit(tasksApi.mutations.rerun, { errorPolicy: "silent" }),
    ownKey: useSubmit(tasksApi.mutations.rerun, {
      errorPolicy: "silent",
      key: (vars) => vars.taskId,
    }),
    sharedKey: useSubmit(tasksApi.mutations.rerun, {
      errorPolicy: "silent",
      lock,
      key: (vars) => vars.taskId,
    }),
  };
}

let handles: ReturnType<typeof useHandles>;

function Page() {
  handles = useHandles();
  const h = handles;
  const transport = useTransport();
  const raw = useMutation(() => tasksApi.mutations.rerun(transport));
  const frames: string[] = [];
  const shownFrames = signal("");
  effect(() => {
    frames.push(`${h.one.pending()},${h.one.error() !== undefined}`);
  });
  let reads = 0;
  const counted = useQuery(() => ({
    queryKey: ["counted"],
    queryFn: async () => ++reads,
  }));
  let wasPending = false;
  effect(() => {
    const now = h.gap.pending();
    if (wasPending && !now) void Promise.resolve().then(() => note("micro"));
    wasPending = now;
  });
  const a = { taskId: "a" };
  const b = { taskId: "b" };
  const settling = (name: string) => ({
    ...handlers(name),
    onSettled: () => note(`${name}:settled`),
  });
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
      <Text>{`one:${h.one.pending()}:${describe(h.one.error())}`}</Text>
      <Text>{`each:${h.each.pending("a")},${h.each.pending("b")},${h.each.pending()}`}</Text>
      <Text>{`open:${h.open.pending()}`}</Text>
      <Text>{`shared:${h.first.pending()},${h.second.pending()},${h.lock.pending()}`}</Text>
      <Text>{`second:${describe(h.second.error())}`}</Text>
      <Text>{`update:${h.update.pending()}`}</Text>
      <Text>{`counted:${counted.data() ?? 0}`}</Text>
      <Text>{`own key:${h.ownKey.pending("a")},${h.ownKey.pending("b")},${h.ownKey.pending()}`}</Text>
      <Text>{`shared key:${h.sharedKey.pending("a")},${h.sharedKey.pending("b")},${h.lock.pending()}`}</Text>
      <Text>{`frames:${shownFrames()}`}</Text>
      <Btn
        label="one twice"
        onPress={() => {
          reported("one#1", h.one.run(a, handlers("one#1")));
          note(`now:${h.one.pending()}`);
          reported("one#2", h.one.run(b, handlers("one#2")));
        }}
      />
      <Btn
        label="one"
        onPress={() => reported("one", h.one.run(a, handlers("one")))}
      />
      <Btn label="one clear" onPress={() => h.one.clearError()} />
      <Btn label="loud" onPress={() => void h.loud.run(a)} />
      <Btn
        label="each"
        onPress={() => {
          reported("a1", h.each.run(a));
          reported("a2", h.each.run(a));
          reported("b1", h.each.run(b));
        }}
      />
      <Btn
        label="open"
        onPress={() => {
          reported("o1", h.open.run(a));
          reported("o2", h.open.run(a));
        }}
      />
      <Btn
        label="first then chain"
        onPress={() =>
          reported(
            "first",
            h.first.run(a, {
              onSuccess: () => {
                note("first:ok");
                reported("chained", h.second.run(b));
              },
            }),
          )
        }
      />
      <Btn
        label="second"
        onPress={() => reported("second", h.second.run(b, handlers("second")))}
      />
      <Btn
        label="update"
        onPress={() =>
          void h.update.run({ taskId: "t1", status: "in_progress" })
        }
      />
      <Btn
        label="void"
        onPress={() => {
          reported("void", h.nothing.run());
        }}
      />
      <Btn
        label="void with handlers"
        onPress={() => {
          reported("void", h.nothing.run(undefined, handlers("void")));
        }}
      />
      <Btn label="raw" onPress={() => raw.mutate(a)} />
      <Btn
        label="open a b"
        onPress={() => {
          reported("oa", h.open.run(a, handlers("oa")));
          reported("ob", h.open.run(b, handlers("ob")));
        }}
      />
      <Btn label="counted" onPress={() => void h.counted.run()} />
      <Btn label="gap" onPress={() => void h.gap.run(a, handlers("gap"))} />
      <Btn
        label="own key"
        onPress={() => {
          reported("k1", h.ownKey.run(a));
          reported("k2", h.ownKey.run(b));
        }}
      />
      <Btn
        label="shared key"
        onPress={() => {
          reported("s1", h.sharedKey.run(a));
          reported("s2", h.sharedKey.run(b));
        }}
      />
      <Btn
        label="settle twice"
        onPress={() => {
          reported("t1", h.one.run(a, settling("t1")));
          reported("t2", h.one.run(b, settling("t2")));
        }}
      />
      <Btn
        label="show frames"
        onPress={() => shownFrames.set(frames.join(" "))}
      />
    </View>
  );
}

function Shell() {
  const host = useHost();
  const client = useQueryClientAccessor();
  const mounted = signal(true);
  const cached = signal("?");
  const held = signal("?");
  const keptFor = signal("?");
  return (
    <View>
      <Text>{`calls:${calls().join(",")}`}</Text>
      <Text>{`attempts:${calls().length}`}</Text>
      <Text>{`fetches:${fetches()}`}</Text>
      <Text>{`log:${events().join(" ")}`}</Text>
      <Text>{`banner:${host.error()}`}</Text>
      <Text>{`detail:${host.errorDetail()}`}</Text>
      <Text>{`toasts:${activeToasts().length}`}</Text>
      <Text>{`disconnected:${host.disconnected()}`}</Text>
      <Text>{`row:${host.tasks()[0]?.status}`}</Text>
      <Text>{`cached:${cached()}`}</Text>
      <Text>{`held:${held()}`}</Text>
      <Text>{`kept for:${keptFor()}`}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        <Btn label="resolve" onPress={() => waiting.shift()?.resolve({})} />
        <Btn
          label="refuse"
          onPress={() => {
            thrown = new WireError("server", "the task is archived", {
              code: "task_archived",
            });
            waiting.shift()?.reject(thrown);
          }}
        />
        <Btn
          label="drop"
          onPress={() => {
            thrown = new WireError("disconnected", "Connection lost");
            waiting.shift()?.reject(thrown);
          }}
        />
        <Btn
          label="break"
          onPress={() => {
            thrown = new Error("Connect to an Eta host first.");
            waiting.shift()?.reject(thrown);
          }}
        />
        <Btn
          label="offline"
          onPress={() =>
            host.state.update((prev) => ({ ...prev, status: "reconnecting" }))
          }
        />
        <Btn
          label="online"
          onPress={() =>
            host.state.update((prev) => ({ ...prev, status: "open" }))
          }
        />
        <Btn
          label="other wire"
          onPress={() => host.subscriptionWire.set({} as never)}
        />
        <Btn
          label="http"
          onPress={() =>
            host.state.update((prev) => ({ ...prev, supportsTrpc: true }))
          }
        />
        <Btn label="banner stays" onPress={() => host.error.set("stays")} />
        <Btn
          label="other host"
          onPress={() => host.address.set({ origin: "http://other.invalid" })}
        />
        <Btn label="unmount" onPress={() => mounted.set(false)} />
        <Btn
          label="late twice"
          onPress={() => {
            const a = { taskId: "late" };
            reported("late#1", handles.one.run(a, handlers("late#1")));
            reported("late#2", handles.one.run(a, handlers("late#2")));
          }}
        />
        <Btn
          label="count cache"
          onPress={() =>
            cached.set(String(client().getMutationCache().getAll().length))
          }
        />
        <Btn
          label="time in cache"
          onPress={() =>
            keptFor.set(
              client()
                .getMutationCache()
                .getAll()
                .map(({ gcTime }) => gcTime)
                .join(","),
            )
          }
        />
        <Btn
          label="list cache"
          onPress={() =>
            held.set(
              client()
                .getMutationCache()
                .getAll()
                .map(({ state }) => {
                  const vars = state.variables as { taskId?: string };
                  return `${state.status}:${vars.taskId}`;
                })
                .join(","),
            )
          }
        />
      </View>
      {mounted() ? <Page /> : null}
    </View>
  );
}

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://example.invalid" });
  host.subscriptionWire.set({} as never);
  host.state.update((prev) => ({
    ...prev,
    status: "open",
    targets: {
      ...prev.targets,
      tasks: {
        version: 1,
        revisions: { list: "r1" },
        sections: {
          list: [{ id: "t1", number: 1, title: "Task One", status: "todo" }],
        },
      },
    },
  }));
  host.call = <T,>(target: string, action: string, args?: unknown) => {
    const id = (args as { taskId?: string } | undefined)?.taskId ?? "";
    calls.update((all) => [...all, `${target}.${action}:${id}`]);
    return new Promise<T>((resolve, reject) => {
      waiting.push({ resolve: resolve as (value: unknown) => void, reject });
    });
  };
  return (
    <Host.Provider value={host}>
      <Shell />
    </Host.Provider>
  );
}

mount(Fixture);
