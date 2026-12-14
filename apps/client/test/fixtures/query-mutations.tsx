import type { BoardTaskDetail } from "@eta/client-contracts";
import { WireError } from "@eta/client-contracts/wire";
import { mount, signal, Text, View } from "nsh";
import { useMutation, useQuery } from "tanstack-query-nsh";
import { tasksApi } from "../../src/api/domains/tasks";
import { etaMutationOptions, queryErrorText } from "../../src/api/eta-query";
import { useTransport } from "../../src/api/transport";
import { useSubscription } from "../../src/api/use-subscription";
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

function MutationsHarness(props: {
  attempts: () => number;
  armDeferredReject: () => void;
  rejectDeferred: () => void;
  setOffline: () => void;
  setOnline: () => void;
  setErrorKind: (kind: "ok" | "inline" | "silentWire") => void;
}) {
  const host = useHost();
  const transport = useTransport();

  const countCalls = signal(0);
  const scopedCalls = signal(0);

  const countQuery = useQuery(() => ({
    queryKey: ["counter"],
    queryFn: async () => {
      countCalls.update((n) => n + 1);
      return countCalls();
    },
    staleTime: 0,
  }));

  const scopedQuery = useQuery(() => ({
    queryKey: ["scoped", "t1"],
    queryFn: async () => {
      scopedCalls.update((n) => n + 1);
      return scopedCalls();
    },
    staleTime: 0,
  }));

  const taskSub = useSubscription(() => tasksApi.subscriptions.detail("t1"));

  const globalUpdateMutation = useMutation(() =>
    etaMutationOptions(transport, {
      ...tasksApi.mutations.update(transport),
      invalidates: (_data, vars) => [["counter"], ["scoped", vars.taskId]],
    }),
  );

  const arrayInvalidateMutation = useMutation(() =>
    etaMutationOptions(transport, {
      mutationFn: async () =>
        transport.trpc.tasks.cancelWatch.mutate({ taskId: "t1" }),
      invalidates: [["counter"]],
      errorPolicy: "inline",
    }),
  );

  const inlineMutation = useMutation(() =>
    etaMutationOptions(transport, {
      mutationFn: async () => {
        props.setErrorKind("inline");
        return transport.trpc.tasks.cancelWatch.mutate({ taskId: "t1" });
      },
      errorPolicy: "inline",
    }),
  );

  const silentMutation = useMutation(() =>
    etaMutationOptions(transport, {
      mutationFn: async () => {
        props.setErrorKind("silentWire");
        return transport.trpc.tasks.cancelWatch.mutate({ taskId: "t1" });
      },
      errorPolicy: "silent",
    }),
  );

  const detail = () => taskSub.data()?.detail as BoardTaskDetail | undefined;

  return (
    <View>
      <Text>{`attempts:${props.attempts()}`}</Text>
      <Text>{`rowStatus:${detail()?.status ?? "none"}`}</Text>
      <Text>{`counter:${countQuery.data() ?? 0}`}</Text>
      <Text>{`scoped:${scopedQuery.data() ?? 0}`}</Text>
      <Text>{`disconnected:${host.disconnected()}`}</Text>
      <Text>{`hostError:${host.error()}`}</Text>
      <Text>{`globalPending:${globalUpdateMutation.isPending()}`}</Text>
      <Text>{`globalError:${globalUpdateMutation.isError()}`}</Text>
      <Text>{`inlineError:${queryErrorText(inlineMutation.error())}`}</Text>
      <Text>{`silentError:${queryErrorText(silentMutation.error())}`}</Text>

      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        <Btn
          label="Arm offline deferred"
          onPress={() => {
            props.setOffline();
            props.armDeferredReject();
          }}
        />
        <Btn
          label="Update status global"
          onPress={() => {
            globalUpdateMutation.mutate({
              taskId: "t1",
              status: "in_progress",
            });
          }}
        />
        <Btn label="Reject pending" onPress={props.rejectDeferred} />
        <Btn label="Restore WS" onPress={props.setOnline} />
        <Btn
          label="Trigger inline error"
          onPress={() => {
            inlineMutation.mutate();
          }}
        />
        <Btn
          label="Trigger silent wire error"
          onPress={() => {
            silentMutation.mutate();
          }}
        />
        <Btn
          label="Run success update"
          onPress={() => {
            globalUpdateMutation.mutate({ taskId: "t1", status: "done" });
          }}
        />
        <Btn
          label="Run array invalidate"
          onPress={() => {
            arrayInvalidateMutation.mutate();
          }}
        />
      </View>
    </View>
  );
}

function Fixture() {
  const host = createHost();
  const attempts = signal(0);
  let deferredReject: ((err: Error) => void) | undefined;
  let armDeferred = false;
  let errorKind: "ok" | "inline" | "silentWire" = "ok";

  host.address.set({ origin: "http://example.invalid" });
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
      "tasks.t1": {
        version: 1,
        revisions: { detail: "d1" },
        sections: {
          detail: { id: "t1", number: 1, title: "Task One", status: "todo" },
          activity: [],
        },
      },
    },
  }));

  host.call = async <T,>() => {
    attempts.update((n) => n + 1);
    if (armDeferred) {
      armDeferred = false;
      return new Promise<T>((_resolve, reject) => {
        deferredReject = reject;
      });
    }
    if (errorKind === "inline") {
      errorKind = "ok";
      throw new Error("Inline validation issue");
    }
    if (errorKind === "silentWire") {
      errorKind = "ok";
      throw new WireError("disconnected", "Silent wire drop");
    }
    return {} as T;
  };

  return (
    <Host.Provider value={host}>
      <MutationsHarness
        attempts={attempts}
        armDeferredReject={() => {
          armDeferred = true;
        }}
        rejectDeferred={() => {
          deferredReject?.(new WireError("disconnected", "Connection lost"));
          deferredReject = undefined;
        }}
        setOffline={() => {
          host.state.update((prev) => ({ ...prev, status: "reconnecting" }));
        }}
        setOnline={() => {
          host.state.update((prev) => ({ ...prev, status: "open" }));
        }}
        setErrorKind={(kind) => {
          errorKind = kind;
        }}
      />
    </Host.Provider>
  );
}

mount(Fixture);
