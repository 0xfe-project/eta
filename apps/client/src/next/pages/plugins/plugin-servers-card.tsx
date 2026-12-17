import type {
  PluginServerView,
  PluginTestResult,
  PluginView,
} from "@eta/client-contracts";
import { CURSOR_AUTH_HEADER } from "@eta/client-contracts";
import { cleanup, openUrl, signal, View } from "nsh";
import { formatLocale, uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import { openExternalLink } from "../../../shared/browsers";
import {
  formatServerCount,
  formatServerIdentity,
  serverNeedsLogin,
  serverStatusBadge,
  testResultHasTiming,
  testResultLabel,
} from "../../../shared/plugins-logic";
import {
  colors,
  focusRing,
  isDarkCanvas,
  nextElevation,
  row,
} from "../../../shared/theme";
import {
  control,
  nextShadow,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { NextText, TonalCard } from "../../ui";
import { NextPluginEnvEditor } from "./env-editor";
import { NextPluginHeadersEditor } from "./headers-editor";

const COLLAPSED_TOOLS = 5;

function ServerRow(props: { item: PluginView; server: PluginServerView }) {
  const host = useHost();
  const c = colors();
  const isZh = () => formatLocale().startsWith("zh");
  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  const testing = signal(false);
  const testResult = signal<PluginTestResult | undefined>(undefined);
  const testedAt = signal<number | undefined>(undefined);
  const authBusy = signal(false);
  const showAllTools = signal(false);

  // Cursor account sign-in: the host starts it, the browser comes back, the host saves the
  // credential; a poll follows the session until it is done, failed or cancelled.
  const cursorId = signal<string | undefined>(undefined);
  const cursorNote = signal<string | undefined>(undefined);
  let disposed = false;
  let cursorTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => {
    disposed = true;
    clearTimeout(cursorTimer);
  });
  async function cursorLogin(header: string) {
    await host.action(async () => {
      cursorNote.set(undefined);
      const started = await host.call<{ id: string; url: string }>(
        "plugins",
        "cursorLoginStart",
        { name: props.item.name, server: props.server.name, header },
      );
      if (disposed) return;
      cursorId.set(started.id);
      // The page opens on its own; the wait below does not depend on it.
      void openExternalLink(started.url).catch(() => undefined);
      const poll = async () => {
        if (disposed || cursorId() !== started.id) return;
        const status: {
          state: string;
          reason?: string;
          validForSeconds?: number;
        } = await host
          .call<{
            state: string;
            reason?: string;
            validForSeconds?: number;
          }>("plugins", "cursorLoginStatus", { id: started.id })
          .catch((error: unknown) => ({
            state: "failed",
            reason: problemText(error),
          }));
        if (disposed || cursorId() !== started.id) return;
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
    });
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

  async function runTest() {
    if (testing()) return;
    testing.set(true);
    try {
      const res = await host.action(() =>
        host.call<PluginTestResult>("plugins", "testServer", {
          name: props.item.name,
          server: props.server.name,
        }),
      );
      if (res) {
        testResult.set(res);
        testedAt.set(Date.now());
      }
    } finally {
      testing.set(false);
    }
  }

  async function callAuth(method: "loginServer" | "logoutServer") {
    if (authBusy()) return;
    authBusy.set(true);
    try {
      await host.action(async () => {
        const out = await host.call<{ authorizationUrl?: string }>(
          "plugins",
          method,
          {
            name: props.item.name,
            server: props.server.name,
            ...(method === "loginServer"
              ? { redirectOrigin: host.address()?.origin }
              : {}),
          },
        );
        if (out?.authorizationUrl) await openUrl(out.authorizationUrl);
      });
    } finally {
      authBusy.set(false);
    }
  }

  const endpoint = () =>
    props.server.transport === "stdio"
      ? (props.server.command ?? []).join(" ")
      : (props.server.url ?? "");

  const visibleTools = () => {
    const tools = testResult()?.tools ?? [];
    return showAllTools() ? tools : tools.slice(0, COLLAPSED_TOOLS);
  };

  return (
    <TonalCard
      testID={`next-plugin-server:${props.server.name}`}
      variant="elevated"
      style={{
        padding: space[16],
        gap: space[12],
      }}
    >
      {/* Top row: name + transport + badge + actions */}
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[8],
          flexWrap: "wrap",
        }}
      >
        <View style={{ ...row, gap: space[8], flex: 1, minWidth: 0 }}>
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

        <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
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
              onPress={() => void callAuth("loginServer")}
              hoverStyle={{ opacity: opacity.muted }}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                height: control.sm,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                backgroundColor: c().button,
                opacity: authBusy() ? opacity.disabled : 1,
                cursor: "pointer",
              }}
            >
              <NextText
                variant="caption"
                tone="buttonInk"
                weight={weight.strong}
              >
                {uiText("loginButton")}
              </NextText>
            </View>
          </If>

          <If when={props.item.enabled && props.server.login === "signed_in"}>
            <View
              testID={`next-plugin-server-logout:${props.server.name}`}
              role="button"
              focusable
              accessibilityLabel={uiText("logoutButton")}
              onPress={() => void callAuth("logoutServer")}
              hoverStyle={{ backgroundColor: c().selectedSoft }}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                height: control.sm,
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                opacity: authBusy() ? opacity.disabled : 1,
                cursor: "pointer",
              }}
            >
              <NextText variant="caption" tone="muted" weight={weight.medium}>
                {uiText("logoutButton")}
              </NextText>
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
              paddingHorizontal: space[12],
              borderRadius: radius.md,
              ...nextElevation(c()).surfaceStyle,
              opacity: testing() ? opacity.disabled : 1,
              cursor: "pointer",
            }}
          >
            <NextText variant="caption" tone="ink" weight={weight.medium}>
              {testing()
                ? isZh()
                  ? "测试中…"
                  : "Testing…"
                : uiText("testConnection")}
            </NextText>
          </View>
        </View>
      </View>

      <If when={endpoint()}>
        <View
          style={{
            paddingVertical: space[8],
            paddingHorizontal: space[12],
            borderRadius: radius.md,
            backgroundColor: nextElevation(c()).isDark
              ? nextElevation(c()).canvas
              : c().selectedSoft,
          }}
        >
          <NextText variant="caption" tone="mutedInk" mono lines={2}>
            {endpoint()}
          </NextText>
        </View>
      </If>

      <If when={props.server.problem}>
        <NextText variant="caption" tone="red">
          {props.server.problem}
        </NextText>
      </If>

      {/* Cursor account sign-in, offered from the host's evidence or the last test */}
      <If when={cursorOffered()}>
        <View
          testID={`next-plugin-cursor-login:${props.server.name}`}
          style={{ gap: space[8] }}
        >
          <NextText variant="caption" tone="muted" lines={2}>
            {cursorSignedIn()
              ? uiText("cursorReloginNote")
              : uiText("cursorLoginNote")}
          </NextText>
          <View style={{ ...row, gap: space[8] }}>
            <View
              testID={`next-plugin-cursor-login-btn:${props.server.name}`}
              role="button"
              focusable
              accessibilityLabel={
                cursorSignedIn()
                  ? uiText("cursorRelogin")
                  : uiText("cursorLogin")
              }
              onPress={() =>
                void cursorLogin(
                  testResult()?.requiredHeader ?? CURSOR_AUTH_HEADER,
                )
              }
              hoverStyle={{ backgroundColor: c().selected }}
              focusVisibleStyle={focusRing(c())}
              style={{
                paddingVertical: space[2],
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                backgroundColor: c().canvas,
                boxShadow: [...shadowSet().btn],
                opacity: testing() ? opacity.disabled : 1,
                cursor: "pointer",
              }}
            >
              <NextText variant="caption" weight={weight.medium}>
                {cursorSignedIn()
                  ? uiText("cursorRelogin")
                  : uiText("cursorLogin")}
              </NextText>
            </View>
          </View>
        </View>
      </If>
      <If when={cursorId() !== undefined}>
        <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
          <NextText variant="caption" tone="muted">
            {uiText("cursorLoginWaiting")}
          </NextText>
          <View
            testID={`next-plugin-cursor-cancel:${props.server.name}`}
            role="button"
            focusable
            accessibilityLabel={uiText("cursorLoginCancel")}
            onPress={cursorCancel}
            hoverStyle={{ backgroundColor: c().selected }}
            focusVisibleStyle={focusRing(c())}
            style={{
              paddingVertical: space[2],
              paddingHorizontal: space[8],
              borderRadius: radius.md,
              backgroundColor: c().canvas,
              boxShadow: [...shadowSet().btn],
              cursor: "pointer",
            }}
          >
            <NextText variant="caption" weight={weight.medium}>
              {uiText("cursorLoginCancel")}
            </NextText>
          </View>
        </View>
      </If>
      <If when={cursorNote()}>
        {(note) => (
          <NextText variant="caption" tone="muted">
            {note()}
          </NextText>
        )}
      </If>

      {/* Full environment editor: saved rows, the missing ones, and any row the user adds */}
      <If
        when={
          props.server.transport === "stdio" && props.item.env !== undefined
        }
      >
        <NextPluginEnvEditor item={props.item} server={props.server.name} />
      </If>

      <If
        when={
          props.server.transport !== "stdio" &&
          Array.isArray(props.item.headers) &&
          Array.isArray(props.server.headers)
        }
      >
        <NextPluginHeadersEditor
          item={props.item}
          server={props.server.name}
          plainHttp={props.server.plainHttp}
          declared={props.server.headers}
        />
      </If>

      {/* Test result details */}
      <If when={testResult()}>
        {(res) => {
          const identity = () =>
            formatServerIdentity(res().serverName, res().serverVersion);
          return (
            <View
              testID={`next-plugin-server-result:${props.server.name}`}
              style={{
                gap: space[8],
                padding: space[8],
                borderRadius: radius.md,
                ...nextElevation(c()).surfaceStyle,
              }}
            >
              <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
                <NextText
                  variant="caption"
                  tone={res().status === "ok" ? "green" : "red"}
                  weight={weight.strong}
                >
                  {testResultLabel(res()) +
                    (testResultHasTiming(res()) ? ` · ${res().ms} ms` : "")}
                </NextText>
                <If when={identity().text}>
                  <NextText variant="caption" tone="mutedInk" mono>
                    {identity().text}
                  </NextText>
                </If>
                <If when={res().status === "ok"}>
                  <NextText variant="caption" tone="muted" mono>
                    {[
                      res().toolCount != null
                        ? formatServerCount("countTool", res().toolCount)
                        : null,
                      res().resourceCount != null
                        ? formatServerCount(
                            "countResource",
                            res().resourceCount,
                          )
                        : null,
                      res().promptCount != null
                        ? formatServerCount("countPrompt", res().promptCount)
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </NextText>
                </If>
              </View>
              <If when={res().message}>
                <NextText variant="caption" tone="muted">
                  {res().message}
                </NextText>
              </If>
              <If when={res().status === "ok" && res().tools.length > 0}>
                <View style={{ gap: space[4] }}>
                  <Each of={visibleTools()} key={(t) => t.name}>
                    {(tool) => (
                      <View
                        style={{
                          paddingVertical: space[4],
                          paddingHorizontal: space[8],
                          borderRadius: radius.sm,
                          backgroundColor: c().canvas,
                          gap: space[2],
                        }}
                      >
                        <NextText variant="caption" weight={weight.strong} mono>
                          {tool().name}
                        </NextText>
                        <If when={tool().description}>
                          <NextText variant="caption" tone="muted" lines={2}>
                            {tool().description}
                          </NextText>
                        </If>
                      </View>
                    )}
                  </Each>
                  <If when={res().tools.length > COLLAPSED_TOOLS}>
                    <View
                      role="button"
                      focusable
                      accessibilityLabel={
                        showAllTools()
                          ? uiText("showFewerItems")
                          : uiText("showAllItems", {
                              count: String(res().tools.length),
                            })
                      }
                      onPress={() => showAllTools.set(!showAllTools())}
                      style={{ alignSelf: "flex-end", cursor: "pointer" }}
                    >
                      <NextText variant="caption" tone="mutedInk">
                        {showAllTools()
                          ? uiText("showFewerItems")
                          : uiText("showAllItems", {
                              count: String(res().tools.length),
                            })}
                      </NextText>
                    </View>
                  </If>
                </View>
              </If>
            </View>
          );
        }}
      </If>
    </TonalCard>
  );
}

export function PluginServersCard(props: { item: PluginView }) {
  const isZh = () => formatLocale().startsWith("zh");
  return (
    <If when={props.item.servers.length > 0}>
      <View style={{ gap: space[8] }}>
        <View
          style={{
            ...row,
            gap: space[8],
            paddingHorizontal: space[2],
          }}
        >
          <NextText variant="small" tone="mutedInk" weight={weight.strong}>
            {isZh() ? "MCP 服务器" : "MCP Servers"}
          </NextText>
          <NextText variant="caption" tone="faint" mono tabular>
            {props.item.servers.length}
          </NextText>
        </View>
        <View style={{ gap: space[8] }}>
          <Each
            of={props.item.servers}
            key={(srv) => `${props.item.name}\n${srv.name}`}
          >
            {(srv) => <ServerRow item={props.item} server={srv()} />}
          </Each>
        </View>
      </View>
    </If>
  );
}
