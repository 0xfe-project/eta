import type {
  LlmAccounts,
  LlmLogin,
  ProviderInput,
  ProvidersView,
} from "@eta/client-contracts";
import { WireError } from "@eta/client-contracts/wire";
import { keymap, mount, Overlay, signal, Text, View } from "nsh";
import { EtaQueryProvider } from "../../src/api/eta-query";
import { Button } from "../../src/components";
import { NotificationHost } from "../../src/components/notifications";
import { ModelServicesSection } from "../../src/next/pages/settings/crud-models";
import { NextAddSourceModal } from "../../src/next/pages/settings/model-add-wizard";
import { AddSource } from "../../src/pages/settings/models/add-source";
import { ProviderDetail } from "../../src/pages/settings/models/provider-detail";
import { ModelSourceList } from "../../src/pages/settings/models/source-list";
import { SubscriptionDetail } from "../../src/pages/settings/models/subscription-detail";
import { createHost, Host } from "../../src/services/host";
import { activeToasts } from "../../src/shared/toast-store";

const config: ProvidersView = {
  revision: "rev-1",
  providers: [
    {
      id: "source",
      kind: "deepseek",
      name: "Source",
      baseUrl: "https://api.deepseek.com",
      hasApiKey: true,
      models: [
        { id: "model-a", name: "Model A" },
        { id: "model-b", name: "Model B" },
      ],
    },
    {
      id: "single",
      kind: "deepseek",
      name: "Single",
      baseUrl: "https://api.deepseek.com",
      hasApiKey: true,
      models: [{ id: "only", name: "Only" }],
    },
    {
      id: "deepseek",
      kind: "deepseek",
      name: "DeepSeek",
      baseUrl: "https://api.deepseek.com",
      hasApiKey: true,
      models: [],
    },
  ],
};

const accounts: LlmAccounts = {
  ready: true,
  connections: [
    {
      id: "one",
      label: "Lab",
      connector: "codex",
      state: "active",
      createdAt: "2026-01-01",
    },
    {
      id: "two",
      label: "Home",
      connector: "codex",
      state: "active",
      createdAt: "2026-01-02",
    },
    {
      id: "key",
      label: "Studio",
      connector: "gemini",
      state: "active",
      createdAt: "2026-01-03",
    },
  ],
  connectors: [
    { id: "codex", name: "Codex", flow: "oauth_device" },
    { id: "gemini", name: "Google AI Studio", flow: "api_key" },
  ],
};

interface Pending {
  op: string;
  args: unknown;
  resolve: (value: never) => void;
  reject: (error: Error) => void;
}

function login(connector: string, status: LlmLogin["status"]): LlmLogin {
  return {
    id: `login-${connector}`,
    connector,
    flow: connector === "gemini" ? "api_key" : "oauth_device",
    status,
    url: "https://example.com/device",
    userCode: "ABCD-1234",
    expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
  };
}

function answer({ op, args }: Pending): unknown {
  const input = (args ?? {}) as { connector?: string; id?: string };
  if (op === "providers.check")
    return { checks: { source: { state: "ok", checkedAt: "2026-01-01" } } };
  if (op === "providers.refresh")
    return {
      revision: "rev-2",
      models: [{ id: "model-new", name: "Model New" }],
    };
  if (op === "providers.discover")
    return {
      models: [{ id: "alpha", name: "Alpha", contextWindow: 128000 }],
    };
  if (op === "providers.save" || op === "providers.delete")
    return { revision: "rev-2" };
  if (op === "llm.loginStart")
    return { login: login(input.connector!, "pending") };
  if (op === "llm.loginSubmit") return { login: login("gemini", "succeeded") };
  return {};
}

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://127.0.0.1:4242" });
  const view = signal("none");
  const calls = signal<string[]>([]);
  const queue: Pending[] = [];
  let deletes = 0;
  let pollFails = false;
  const controls = signal(true);
  // A dialog opens above everything mounted before it: the answer buttons mount again on each call.
  const raise = () => {
    controls.set(false);
    setTimeout(() => controls.set(true), 50);
  };

  host.state.update((state) => ({
    ...state,
    status: "open",
    ops: [
      "llm.refresh",
      "llm.setEnabled",
      "llm.remove",
      "llm.loginStart",
      "providers.discover",
    ],
    targets: {
      ...state.targets,
      providers: { version: 1, revisions: {}, sections: { config } },
      llm: {
        version: 1,
        revisions: {},
        sections: {
          accounts,
          quota: [],
          models: [],
        },
      },
    },
  }));

  host.call = ((
    target: string,
    action: string,
    args?: unknown,
    options?: { timeoutMs?: number },
  ) => {
    const op = `${target}.${action}`;
    if (target === "billing") return Promise.resolve({} as never);
    if (op === "providers.logos")
      return Promise.resolve({ logos: {} } as never);
    raise();
    const timeout = options?.timeoutMs ? `@${options.timeoutMs}` : "";
    calls.update((all) => [
      ...all,
      `${op}${JSON.stringify(args ?? {})}${timeout}`,
    ]);
    const recheck =
      op === "providers.check" &&
      (args as { id?: string }).id !== config.providers[0]!.id;
    if (op === "llm.loginPoll" && pollFails)
      return Promise.reject(new WireError("server", "Poll refused"));
    if (
      recheck ||
      op === "providers.reload" ||
      op === "llm.loginCancel" ||
      op === "llm.loginPoll"
    )
      return Promise.resolve(
        (op === "llm.loginPoll"
          ? { login: login("codex", "pending") }
          : {}) as never,
      );
    return new Promise((resolve, reject) => {
      const call = { op, args, resolve, reject };
      // The removal dialog stays above the answer buttons: the host answers by itself, and
      // refuses the first one.
      if (op === "providers.delete" && view() === "detail") {
        const refuse = deletes++ === 0;
        setTimeout(
          () => answerWith(call, refuse ? "Host said no" : undefined),
          600,
        );
        return;
      }
      queue.push(call);
    });
  }) as typeof host.call;

  function settle(problem?: string) {
    const next = queue.shift();
    if (next) answerWith(next, problem);
  }

  function refuseKey() {
    const next = queue.shift();
    next?.resolve({
      login: {
        ...login("gemini", "failed"),
        error: { code: "invalid_api_key", message: "refused" },
      },
    } as never);
  }

  function answerWith(next: Pending, problem?: string) {
    if (problem === undefined) next.resolve(answer(next) as never);
    else next.reject(new WireError("server", problem));
  }

  keymap.bind(
    {
      f6: () => {
        pollFails = true;
      },
    },
    { when: "always" },
  );

  const nothing = () => {};

  return (
    <Host.Provider value={host}>
      <EtaQueryProvider host={host}>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
            {[
              "none",
              "next-models",
              "next-add",
              "add",
              "detail",
              "last-model",
              "subscription",
              "list",
            ].map((name) => (
              <Button label={`show ${name}`} onPress={() => view.set(name)} />
            ))}
          </View>
          <Text>{`calls: ${calls().join(" ; ")}`}</Text>
          <Text>{`banner: ${host.error()}`}</Text>
          <Text>{`toasts: ${activeToasts()
            .map((toast) => toast.title)
            .join("|")}`}</Text>
          <View style={{ flex: 1, minHeight: 0 }}>
            <If when={view() === "next-models"}>
              <ModelServicesSection />
            </If>
            <If when={view() === "next-add"}>
              <NextAddSourceModal onClose={() => view.set("none")} />
            </If>
            <If when={view() === "add"}>
              <AddSource phone={false} onClose={() => view.set("none")} />
            </If>
            <If when={view() === "detail"}>
              <ProviderDetail
                id="source"
                phone={false}
                onClose={() => view.set("none")}
              />
            </If>
            <If when={view() === "last-model"}>
              <ProviderDetail
                id="single"
                phone={false}
                onClose={() => view.set("none")}
              />
            </If>
            <If when={view() === "subscription"}>
              <SubscriptionDetail
                connector="codex"
                phone={false}
                onClose={() => view.set("none")}
              />
            </If>
            <If when={view() === "list"}>
              <ModelSourceList
                phone={false}
                summaries={[]}
                onProvider={nothing}
                onAccount={nothing}
                onRef={nothing}
              />
            </If>
          </View>
          <Text>{`view: ${view()}`}</Text>
          <NotificationHost />
        </View>
        <If when={controls()}>
          {() => (
            <Overlay
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                pointerEvents: "box-none",
              }}
            >
              <View
                style={{
                  position: "absolute",
                  left: 0,
                  bottom: 0,
                  flexDirection: "row",
                  zIndex: 10000,
                }}
              >
                <Button label="resolve" onPress={() => settle()} />
                <Button label="refuse key" onPress={refuseKey} />

                <Button label="refuse" onPress={() => settle("Host said no")} />
                <Button
                  label="moved"
                  onPress={() => settle("config_changed")}
                />
              </View>
            </Overlay>
          )}
        </If>
      </EtaQueryProvider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
