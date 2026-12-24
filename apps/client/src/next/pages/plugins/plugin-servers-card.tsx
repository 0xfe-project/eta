import type {
  PluginServerView,
  PluginTestResult,
  PluginView,
} from "@eta/client-contracts";
import { CURSOR_AUTH_HEADER } from "@eta/client-contracts";
import { cleanup, effect, openUrl, signal, untracked, View } from "nsh";
import { pluginsApi } from "../../../api/domains/plugins";
import { createSubmitLock, useSubmit } from "../../../api/use-submit";
import { formatLocale, uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import { openExternalLink } from "../../../shared/browsers";
import {
  formatServerIdentity,
  serverNeedsLogin,
  serverStatusBadge,
  testResultHasTiming,
  testResultLabel,
} from "../../../shared/plugins-logic";
import { colors, focusRing, nextShadowFor, row } from "../../../shared/theme";
import {
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { KubaiIcon, NextChromeText, NextText } from "../../ui";
import { NextPluginEnvEditor } from "./env-editor";
import { NextPluginHeadersEditor } from "./headers-editor";

const COLLAPSED_ITEMS = 6;
const statusDotSize = 6; // design-value: 6px MCP server health indicator dot

type TestInspectorTab = "tools" | "resources" | "prompts";

function ServerRow(props: {
  item: PluginView;
  server: PluginServerView;
  divider?: boolean;
  testAllTick?: number;
}) {
  const host = useHost();
  const c = colors();
  const isZh = () => formatLocale().startsWith("zh");
  const shadowSet = () => nextShadowFor(c());

  const test = useSubmit(pluginsApi.mutations.testServer, {
    errorPolicy: "banner",
  });
  const testResult = signal<PluginTestResult | undefined>(undefined);
  const testedAt = signal<number | undefined>(undefined);
  const authChange = createSubmitLock();
  const login = useSubmit(pluginsApi.mutations.loginServer, {
    errorPolicy: "banner",
    lock: authChange,
  });
  const logout = useSubmit(pluginsApi.mutations.logoutServer, {
    errorPolicy: "banner",
    lock: authChange,
  });
  const cursorStart = useSubmit(pluginsApi.mutations.cursorLoginStart, {
    errorPolicy: "banner",
    lock: "open",
  });
  const serverRef = () => ({
    name: props.item.name,
    server: props.server.name,
  });
  const inspectorTab = signal<TestInspectorTab>("tools");
  const showAllItems = signal(false);

  const serverHeaders = () =>
    (props.item.headers ?? []).filter((h) => h.server === props.server.name);
  const serverEnvCount = () =>
    (props.item.env ?? []).filter((e) => e.server === props.server.name)
      .length + (props.server.missingEnv?.length ?? 0);
  const hasPlainHttpBlocked = () =>
    serverHeaders().some((h) => h.blocked === "plain-http") ||
    (props.server.plainHttp && serverHeaders().some((h) => !h.plainOk));
  const needsDrawerAttention = () =>
    (props.server.missingEnv?.length ?? 0) > 0 ||
    hasPlainHttpBlocked() ||
    Boolean(props.server.problem);

  // Collapsible Env/Headers drawer: closed when healthy, auto-open on missingEnv/blocked/problem
  const drawerOpen = signal(needsDrawerAttention());
  let lastServerKey = `${props.item.name}\n${props.server.name}`;
  effect(() => {
    const key = `${props.item.name}\n${props.server.name}`;
    const attn = needsDrawerAttention();
    if (key !== lastServerKey) {
      lastServerKey = key;
      untracked(() => drawerOpen.set(attn));
    } else if (attn && !untracked(drawerOpen)) {
      untracked(() => drawerOpen.set(true));
    }
  });

  // Trigger test when parent clicks "Test connection"
  let seenTick = 0;
  effect(() => {
    const tick = props.testAllTick ?? 0;
    if (tick > seenTick && tick > 0) {
      seenTick = tick;
      untracked(() => void runTest());
    }
  });

  // Cursor account sign-in
  const cursorId = signal<string | undefined>(undefined);
  const cursorNote = signal<string | undefined>(undefined);
  let disposed = false;
  let cursorTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => {
    disposed = true;
    clearTimeout(cursorTimer);
  });

  function followCursorLogin(id: string) {
    const poll = async () => {
      if (disposed || cursorId() !== id) return;
      const status: {
        state: string;
        reason?: string;
        validForSeconds?: number;
      } = await host
        .call<{
          state: string;
          reason?: string;
          validForSeconds?: number;
        }>("plugins", "cursorLoginStatus", { id })
        .catch((error: unknown) => ({
          state: "failed",
          reason: problemText(error),
        }));
      if (disposed || cursorId() !== id) return;
      if (status.state !== "waiting") {
        cursorId.set(undefined);
        if (status.state === "done") {
          cursorNote.set(
            status.validForSeconds === undefined
              ? uiText("cursorLoginDone")
              : `${uiText("cursorLoginDone")} · ${uiText("cursorLoginValid", { days: String(Math.round(status.validForSeconds / 86400)) })}`,
          );
          void runTest();
        } else if (status.state === "failed" || status.state === "expired")
          cursorNote.set(
            uiText("cursorLoginFailed", { reason: status.reason ?? "" }),
          );
        return;
      }
      cursorTimer = setTimeout(() => void poll(), 1000);
    };
    void poll();
  }

  async function cursorLogin(header: string) {
    cursorNote.set(undefined);
    await cursorStart.run(
      { ...serverRef(), header },
      {
        onSuccess: (started) => {
          if (disposed) return;
          cursorId.set(started.id);
          void openExternalLink(started.url).catch(() => undefined);
          followCursorLogin(started.id);
        },
      },
    );
  }

  function cursorCancel() {
    const id = cursorId();
    cursorId.set(undefined);
    if (id !== undefined)
      void host.action(async () => {
        await host.call("plugins", "cursorLoginCancel", { id });
      });
  }

  const isCursor = () =>
    props.server.cursorServer === true || testResult()?.cursorServer === true;
  const cursorSignedIn = () => props.server.cursorSignedIn === true;
  const cursorRejected = () =>
    testResult()?.status === "needs_login" || testResult()?.status === "failed";
  const cursorOffered = () =>
    props.item.enabled &&
    isCursor() &&
    cursorId() === undefined &&
    (!cursorSignedIn() || cursorRejected());

  const badge = () =>
    serverStatusBadge(props.item, props.server, testResult(), testedAt());
  const needsLogin = () => serverNeedsLogin(props.server, testResult());

  const dotColor = () => {
    const t = badge().tone;
    if (t === "green") return c().green;
    if (t === "red") return c().red;
    if (t === "warningInk") return c().warning;
    return c().faint;
  };

  async function runTest() {
    await test.run(serverRef(), {
      onSuccess: (result) => {
        testResult.set(result);
        testedAt.set(Date.now());
        inspectorTab.set("tools");
        showAllItems.set(false);
      },
    });
  }

  const signIn = () =>
    login.run({
      ...serverRef(),
      redirectOrigin: host.address()?.origin,
      open: openUrl,
    });
  const signOut = () => logout.run(serverRef());

  const endpoint = () =>
    props.server.transport === "stdio"
      ? (props.server.command ?? []).join(" ")
      : (props.server.url ?? "");

  const isStdio = () => props.server.transport === "stdio";
  const isHttp = () => props.server.transport === "streamable-http";
  const hasDrawer = () => isStdio() || isHttp();

  const drawerLabel = () => {
    if (isStdio()) {
      const count = serverEnvCount();
      return count > 0
        ? `${isZh() ? "环境变量" : "Env"} · ${count}`
        : isZh()
          ? "环境变量"
          : "Env";
    }
    const count = serverHeaders().length;
    return count > 0
      ? `${isZh() ? "请求头" : "Headers"} · ${count}`
      : isZh()
        ? "请求头"
        : "Headers";
  };

  const activeInspectorList = () => {
    const res = testResult();
    if (!res) return [];
    const list =
      inspectorTab() === "tools"
        ? res.tools
        : inspectorTab() === "resources"
          ? (res.resources ?? [])
          : (res.prompts ?? []);
    return showAllItems() ? list : list.slice(0, COLLAPSED_ITEMS);
  };

  const activeInspectorTotal = () => {
    const res = testResult();
    if (!res) return 0;
    if (inspectorTab() === "tools") return res.tools.length;
    if (inspectorTab() === "resources") return (res.resources ?? []).length;
    return (res.prompts ?? []).length;
  };

  return (
    <View
      testID={`next-plugin-server:${props.server.name}`}
      style={{
        paddingVertical: space[8],
        borderTopWidth: props.divider ? border.hair : 0,
        borderColor: c().border,
        gap: space[8],
      }}
    >
      {/* Top row: 6px dot + name + transport + status + actions */}
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[8],
          flexWrap: "wrap",
        }}
      >
        <View style={{ ...row, gap: space[8], flex: 1, minWidth: 0 }}>
          <View
            style={{
              width: statusDotSize,
              height: statusDotSize,
              borderRadius: radius.pill,
              backgroundColor: dotColor(),
              flexShrink: 0,
            }}
          />
          <NextText variant="small" weight={weight.strong} lines={1}>
            {props.server.name}
          </NextText>
          <View
            style={{
              paddingHorizontal: space[4],
              paddingVertical: space[1],
              borderRadius: radius.sm,
              backgroundColor: c().selected,
              flexShrink: 0,
            }}
          >
            <NextText variant="caption" tone="mutedInk" mono>
              {props.server.transport}
            </NextText>
          </View>
          <NextText
            variant="caption"
            tone={badge().tone}
            lines={1}
            style={{ flexShrink: 1, minWidth: 0 }}
          >
            {badge().text}
          </NextText>
        </View>

        <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
          <If
            when={
              props.item.enabled &&
              props.server.login !== "signed_in" &&
              needsLogin()
            }
          >
            <View
              testID={`next-plugin-server-login:${props.server.name}`}
              role="button"
              focusable
              accessibilityLabel={uiText("loginButton")}
              onPress={() => void signIn()}
              hoverStyle={{ opacity: opacity.muted }}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                height: control.sm,
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                backgroundColor: c().button,
                opacity: authChange.pending() ? opacity.disabled : 1,
                cursor: "pointer",
              }}
            >
              <NextChromeText>
                <NextText
                  variant="caption"
                  tone="buttonInk"
                  weight={weight.strong}
                >
                  {uiText("loginButton")}
                </NextText>
              </NextChromeText>
            </View>
          </If>

          <If when={props.item.enabled && props.server.login === "signed_in"}>
            <View
              testID={`next-plugin-server-logout:${props.server.name}`}
              role="button"
              focusable
              accessibilityLabel={uiText("logoutButton")}
              onPress={() => void signOut()}
              hoverStyle={{ backgroundColor: c().selectedSoft }}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                height: control.sm,
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                opacity: authChange.pending() ? opacity.disabled : 1,
                cursor: "pointer",
              }}
            >
              <NextChromeText>
                <NextText variant="caption" tone="muted" weight={weight.medium}>
                  {uiText("logoutButton")}
                </NextText>
              </NextChromeText>
            </View>
          </If>

          {/* APG Disclosure button for Env / Headers */}
          <If when={hasDrawer()}>
            <View
              testID={`next-plugin-server-drawer:${props.server.name}`}
              role="button"
              focusable
              accessibilityLabel={drawerLabel()}
              accessibilityState={{ expanded: drawerOpen() }}
              onPress={() => drawerOpen.update((v) => !v)}
              hoverStyle={{ backgroundColor: c().selectedSoft }}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                height: control.sm,
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                backgroundColor: drawerOpen()
                  ? c().selected
                  : needsDrawerAttention()
                    ? c().warningFill
                    : "transparent",
                gap: space[4],
                cursor: "pointer",
              }}
            >
              <NextChromeText>
                <NextText
                  variant="caption"
                  tone={
                    needsDrawerAttention() && !drawerOpen()
                      ? "warningInk"
                      : "mutedInk"
                  }
                  weight={weight.medium}
                  mono
                >
                  {drawerLabel()}
                </NextText>
                <KubaiIcon
                  name={drawerOpen() ? "down" : "right"}
                  sm
                  tone="muted"
                />
              </NextChromeText>
            </View>
          </If>

          <View
            testID={`next-plugin-server-test:${props.server.name}`}
            role="button"
            focusable
            accessibilityLabel={uiText("testConnection")}
            onPress={() => void runTest()}
            hoverStyle={{ backgroundColor: c().selected }}
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              height: control.sm,
              paddingHorizontal: space[8],
              borderRadius: radius.md,
              backgroundColor: c().canvas,
              boxShadow: [...shadowSet().btn],
              opacity: test.pending() ? opacity.disabled : 1,
              cursor: "pointer",
            }}
          >
            <NextChromeText>
              <NextText variant="caption" weight={weight.medium}>
                {test.pending() ? uiText("testing") : isZh() ? "测试" : "Test"}
              </NextText>
            </NextChromeText>
          </View>
        </View>
      </View>

      {/* Endpoint / Command */}
      <If when={endpoint()}>
        <NextText variant="caption" tone="muted" mono lines={1}>
          {endpoint()}
        </NextText>
      </If>

      {/* Server-level problem */}
      <If when={props.server.problem}>
        <NextText variant="caption" tone="warningInk">
          {props.server.problem}
        </NextText>
      </If>

      {/* Cursor sign-in bar */}
      <If when={cursorOffered() || cursorId() !== undefined || cursorNote()}>
        <View
          testID={`next-plugin-cursor-login:${props.server.name}`}
          style={{ ...row, gap: space[8], flexWrap: "wrap" }}
        >
          <If when={cursorOffered()}>
            <View
              testID={`next-plugin-cursor-login-btn:${props.server.name}`}
              role="button"
              focusable
              accessibilityLabel={uiText("cursorLogin")}
              onPress={() => void cursorLogin(CURSOR_AUTH_HEADER)}
              hoverStyle={{ backgroundColor: c().selected }}
              focusVisibleStyle={focusRing(c())}
              style={{
                height: control.sm,
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                backgroundColor: c().canvas,
                boxShadow: [...shadowSet().btn],
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <NextChromeText>
                <NextText variant="caption" weight={weight.medium}>
                  {uiText("cursorLogin")}
                </NextText>
              </NextChromeText>
            </View>
          </If>
          <If when={cursorId() !== undefined}>
            <NextText variant="caption" tone="muted">
              {uiText("cursorLoginWaiting")}
            </NextText>
            <View
              testID={`next-plugin-cursor-cancel:${props.server.name}`}
              role="button"
              focusable
              onPress={cursorCancel}
              style={{
                height: control.sm,
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <NextChromeText>
                <NextText variant="caption" tone="muted">
                  {uiText("cancel")}
                </NextText>
              </NextChromeText>
            </View>
          </If>
          <If when={cursorNote()}>
            <NextText variant="caption" tone="muted">
              {cursorNote()}
            </NextText>
          </If>
        </View>
      </If>

      {/* Inline Test Result + Tools / Resources / Prompts Inspector with params */}
      <If when={testResult()}>
        {(res) => {
          const identity = () =>
            formatServerIdentity(res().serverName, res().serverVersion);
          const ok = () => res().status === "ok";
          const tabs: () => {
            key: TestInspectorTab;
            label: string;
            count: number;
          }[] = () => [
            {
              key: "tools",
              label: isZh() ? "工具" : "Tools",
              count: res().toolCount ?? res().tools.length,
            },
            {
              key: "resources",
              label: isZh() ? "资源" : "Resources",
              count: res().resourceCount ?? res().resources?.length ?? 0,
            },
            {
              key: "prompts",
              label: isZh() ? "提示词" : "Prompts",
              count: res().promptCount ?? res().prompts?.length ?? 0,
            },
          ];

          return (
            <View
              testID={`next-plugin-server-result:${props.server.name}`}
              style={{
                gap: space[8],
                paddingTop: space[8],
                borderTopWidth: border.hair,
                borderColor: c().border,
              }}
            >
              <View
                style={{
                  ...row,
                  justifyContent: "space-between",
                  gap: space[8],
                  flexWrap: "wrap",
                }}
              >
                <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
                  <NextText
                    variant="caption"
                    tone={ok() ? "green" : "red"}
                    weight={weight.strong}
                    mono
                  >
                    {testResultLabel(res())}
                  </NextText>
                  <If when={testResultHasTiming(res())}>
                    <NextText variant="caption" tone="muted" mono tabular>
                      {`${res().ms} ms`}
                    </NextText>
                  </If>
                  <If when={identity().text}>
                    <NextText variant="caption" tone="mutedInk" mono>
                      {identity().text}
                    </NextText>
                  </If>
                </View>

                <If when={ok()}>
                  <View style={{ ...row, gap: space[4] }}>
                    <Each of={tabs()} key={(t) => t.key}>
                      {(tab) => {
                        const active = () => inspectorTab() === tab().key;
                        return (
                          <View
                            role="button"
                            focusable
                            onPress={() => {
                              inspectorTab.set(tab().key);
                              showAllItems.set(false);
                            }}
                            hoverStyle={{ backgroundColor: c().selectedSoft }}
                            style={{
                              height: control.sm,
                              paddingHorizontal: space[8],
                              borderRadius: radius.sm,
                              backgroundColor: active()
                                ? c().selected
                                : "transparent",
                              justifyContent: "center",
                              cursor: "pointer",
                            }}
                          >
                            <NextChromeText>
                              <NextText
                                variant="caption"
                                tone={active() ? "ink" : "muted"}
                                weight={
                                  active() ? weight.strong : weight.medium
                                }
                                mono
                                tabular
                              >
                                {`${tab().label} (${tab().count})`}
                              </NextText>
                            </NextChromeText>
                          </View>
                        );
                      }}
                    </Each>
                  </View>
                </If>
              </View>

              <If when={res().message}>
                <NextText variant="caption" tone={ok() ? "muted" : "red"}>
                  {res().message}
                </NextText>
              </If>

              <If when={ok() && activeInspectorList().length > 0}>
                <View style={{ gap: space[4] }}>
                  <Each of={activeInspectorList()} key={(it) => it.name}>
                    {(it) => (
                      <View
                        style={{
                          paddingVertical: space[4],
                          borderTopWidth: border.hair,
                          borderColor: c().border,
                          gap: space[2],
                        }}
                      >
                        <View
                          style={{
                            ...row,
                            gap: space[4],
                            flexWrap: "wrap",
                          }}
                        >
                          <NextText
                            variant="caption"
                            tone="ink"
                            weight={weight.strong}
                            mono
                          >
                            {it().name}
                          </NextText>
                          <Each of={it().params ?? []} key={(p) => p}>
                            {(param) => (
                              <View
                                style={{
                                  paddingHorizontal: space[4],
                                  paddingVertical: space[1],
                                  borderRadius: radius.sm,
                                  backgroundColor: c().selected,
                                }}
                              >
                                <NextText
                                  variant="caption"
                                  tone="mutedInk"
                                  mono
                                >
                                  {param()}
                                </NextText>
                              </View>
                            )}
                          </Each>
                        </View>
                        <If when={it().description}>
                          <NextText variant="caption" tone="muted" lines={2}>
                            {it().description}
                          </NextText>
                        </If>
                      </View>
                    )}
                  </Each>

                  <If when={activeInspectorTotal() > COLLAPSED_ITEMS}>
                    <View
                      role="button"
                      focusable
                      onPress={() => showAllItems.update((v) => !v)}
                      style={{ alignSelf: "flex-start", cursor: "pointer" }}
                    >
                      <NextChromeText>
                        <NextText variant="caption" tone="blue">
                          {showAllItems()
                            ? isZh()
                              ? "收起"
                              : "Show fewer"
                            : isZh()
                              ? `显示全部 ${activeInspectorTotal()} 项`
                              : `Show all ${activeInspectorTotal()}`}
                        </NextText>
                      </NextChromeText>
                    </View>
                  </If>
                </View>
              </If>
            </View>
          );
        }}
      </If>

      {/* Collapsible Env / Headers Editor Drawer */}
      <If when={drawerOpen() && isStdio()}>
        <NextPluginEnvEditor item={props.item} server={props.server.name} />
      </If>

      <If when={drawerOpen() && isHttp()}>
        <NextPluginHeadersEditor
          item={props.item}
          server={props.server.name}
          plainHttp={props.server.plainHttp}
          declared={props.server.headers}
        />
      </If>
    </View>
  );
}

export function PluginServersCard(props: {
  item: PluginView;
  testAllTick?: number;
}) {
  return (
    <View>
      <Each of={props.item.servers} key={(s) => s.name}>
        {(server, idx) => (
          <ServerRow
            item={props.item}
            server={server()}
            divider={idx() > 0}
            testAllTick={props.testAllTick}
          />
        )}
      </Each>
    </View>
  );
}
