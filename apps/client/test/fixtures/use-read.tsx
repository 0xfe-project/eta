import type { WebhookTriggerInfo } from "@eta/client-contracts";
import { WireError } from "@eta/client-contracts/wire";
import { batch, effect, mount, signal, Text, untracked, View } from "nsh";
import { useQueryClientAccessor } from "tanstack-query-nsh";
import { routinesApi } from "../../src/api/domains/routines";
import { useRead } from "../../src/api/use-read";
import { createHost, Host, useHost } from "../../src/services/host";
import { activeToasts } from "../../src/shared/toast-store";

const calls = signal<string[]>([]);
const waiting: {
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
}[] = [];
let thrown: unknown;

function describe(error: unknown): string {
  if (error === undefined) return "none";
  const wire = error instanceof WireError ? error : undefined;
  return `${wire ? "wire" : "plain"}|${error === thrown ? "same" : "other"}|${(error as Error).message}`;
}

const answer = (name: string): WebhookTriggerInfo => ({
  routineId: name,
  publicUrl: null,
  hasSecret: false,
  path: `/hooks/${name}`,
  authMode: "none",
  secret: null,
  headerName: null,
});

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

const target = signal<string | undefined>(undefined);
const offline = signal(false);
const shown = signal(true);
const catalog = signal(false);
const twin = signal(false);
const policy = signal<"inline" | "banner">("inline");
let handle: { reload: () => void; set: (next: WebhookTriggerInfo) => void };
let frames: string[] = [];

const webhookVars = () => {
  const routineId = target();
  return routineId === undefined ? undefined : { routineId };
};

function Twin() {
  const read = useRead(routinesApi.queries.webhookInfo, {
    vars: webhookVars,
    errorPolicy: "inline",
  });
  return <Text>{`twin:${read.data()?.path ?? "-"}`}</Text>;
}

function Reader() {
  const read = useRead(routinesApi.queries.webhookInfo, {
    vars: webhookVars,
    errorPolicy: untracked(policy),
  });
  handle = read;
  const peeked = signal("");
  const shownFrames = signal("");
  const watching = signal(false);
  effect(() => {
    const error = read.error() === undefined ? "ok" : "err";
    frames.push(`${read.data()?.path ?? "-"},${read.loading()},${error}`);
  });
  effect(() => {
    if (!watching()) return;
    read.drop();
    read.set(answer("watched"));
    read.reload();
  });
  return (
    <View>
      <Text>{`data:${read.data()?.path ?? "-"}`}</Text>
      <Text>{`loading:${read.loading()}`}</Text>
      <Text>{`error:${describe(read.error())}`}</Text>
      <Text>{peeked()}</Text>
      <Btn
        label="switch to b and look"
        onPress={() =>
          batch(() => {
            target.set("b");
            peeked.set(
              `peek:${read.data()?.path ?? "-"}|${describe(read.error())}`,
            );
          })
        }
      />
      <Btn label="reload" onPress={() => read.reload()} />
      <Btn label="set" onPress={() => read.set(answer("written"))} />
      <Btn label="drop ask" onPress={() => read.drop()} />
      <Btn label="watch" onPress={() => watching.set(true)} />
      <Btn
        label="mark"
        onPress={() => {
          frames = [];
          shownFrames.set("");
        }}
      />
      <Btn
        label="show frames"
        onPress={() => shownFrames.set(`frames:${frames.join(" ")}`)}
      />
      <Text>{shownFrames()}</Text>
    </View>
  );
}

function Unparametrised() {
  const read = useRead(
    (transport) => ({
      queryKey: ["catalog"],
      queryFn: () => transport.trpc.routines.triggers.query({}),
    }),
    { errorPolicy: "inline" },
  );
  return <Text>{`providers:${read.data()?.triggers.length ?? "-"}`}</Text>;
}

function Page() {
  const host = useHost();
  const client = useQueryClientAccessor();
  const cached = signal("");
  return (
    <View>
      <Text>{`calls:${calls().join(",") || "none"}`}</Text>
      <Text>{`banner:${host.error()}`}</Text>
      <Text>{`toasts:${activeToasts().length}`}</Text>
      <Text>{cached()}</Text>
      <Btn label="a" onPress={() => target.set("a")} />
      <Btn label="b" onPress={() => target.set("b")} />
      <Btn label="none" onPress={() => target.set(undefined)} />
      <Btn label="close" onPress={() => shown.set(false)} />
      <Btn label="open" onPress={() => shown.set(true)} />
      <Btn
        label="cache"
        onPress={() =>
          cached.set(`cached:${client().getQueryCache().getAll().length}`)
        }
      />
      <Btn
        label="drop"
        onPress={() => {
          offline.set(true);
          host.state.update((state) => ({ ...state, status: "reconnecting" }));
        }}
      />
      <Btn
        label="reconnect"
        onPress={() => {
          offline.set(false);
          host.state.update((state) => ({ ...state, status: "open" }));
        }}
      />
      <Btn label="catalog" onPress={() => catalog.set(true)} />
      <Btn label="banner policy" onPress={() => policy.set("banner")} />
      <Btn label="twin" onPress={() => twin.set(true)} />
      <Btn
        label="write late"
        onPress={() => {
          handle.set(answer("late"));
          handle.reload();
        }}
      />
      <If when={twin()}>
        <Twin />
      </If>
      <If when={catalog()}>
        <Unparametrised />
      </If>
      <If when={shown()}>
        <Reader />
      </If>
    </View>
  );
}

function Fixture() {
  const host = createHost();
  host.state.update((state) => ({ ...state, status: "open" }));
  host.call = (<T,>(
    _target: string,
    action: string,
    args: { routineId: string },
  ): Promise<T> => {
    calls.update((all) => [...all, `${action}:${args.routineId}`]);
    if (action === "triggers") return Promise.resolve({ triggers: [] } as T);
    if (offline()) {
      thrown = new WireError("disconnected", "not connected");
      return Promise.reject(thrown);
    }
    return new Promise((resolve, reject) => {
      waiting.push({
        resolve: resolve as (value: unknown) => void,
        reject,
      });
    });
  }) as typeof host.call;
  const settle = (index: number, name?: string) => {
    const call = waiting[index];
    if (!call) return;
    if (name) call.resolve(answer(name));
    else {
      thrown = new WireError("server", "the routine is gone");
      call.reject(thrown);
    }
  };
  return (
    <Host.Provider value={host}>
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        {[0, 1, 2, 3].map((index) => (
          <View>
            <Btn
              label={`resolve ${index}`}
              onPress={() => settle(index, `answer${index}`)}
            />
            <Btn label={`fail ${index}`} onPress={() => settle(index)} />
          </View>
        ))}
        <Page />
      </View>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
