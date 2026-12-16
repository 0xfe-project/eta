import type {
  PluginServerView,
  PluginTestResult,
  PluginView,
} from "@eta/client-contracts";
import { openUrl, signal, View } from "nsh";
import { Input } from "nsh/base";
import { formatLocale, uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import {
  formatServerCount,
  formatServerIdentity,
  looksSecret,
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
  nextMonoFont,
  row,
  textFaces,
  textStyle,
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

const COLLAPSED_TOOLS = 5;

function ServerRow(props: { item: PluginView; server: PluginServerView }) {
  const host = useHost();
  const c = colors();
  const type = textFaces();
  const isZh = () => formatLocale().startsWith("zh");
  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  const testing = signal(false);
  const testResult = signal<PluginTestResult | undefined>(undefined);
  const testedAt = signal<number | undefined>(undefined);
  const authBusy = signal(false);
  const showAllTools = signal(false);
  const envDrafts = signal<Record<string, string>>({});
  const envSaving = signal(false);
  const envNote = signal("");

  const badge = () =>
    serverStatusBadge(props.item, props.server, testResult(), testedAt());
  const needsLogin = () => serverNeedsLogin(props.server, testResult());
  const missingEnv = () => props.server.missingEnv ?? [];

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

  async function saveMissingEnv() {
    if (envSaving()) return;
    const entries = missingEnv()
      .map((name) => [name, (envDrafts()[name] ?? "").trim()] as const)
      .filter(([, val]) => val !== "");
    if (entries.length === 0) return;
    envSaving.set(true);
    envNote.set("");
    try {
      const existing = (props.item.env ?? []).filter(
        (one) => one.server === props.server.name,
      );
      const merged = new Map<
        string,
        { name: string; value: string | null; secret: boolean }
      >();
      for (const one of existing) {
        merged.set(one.name, {
          name: one.name,
          value: one.secret ? null : (one.value ?? null),
          secret: one.secret,
        });
      }
      for (const [envName, val] of entries) {
        merged.set(envName, {
          name: envName,
          value: val,
          secret: looksSecret(envName),
        });
      }
      await host.action(() =>
        host.call("plugins", "setEnv", {
          name: props.item.name,
          server: props.server.name,
          env: [...merged.values()],
        }),
      );
      envDrafts.set({});
      envNote.set(isZh() ? "环境变量已保存" : "Environment saved");
    } finally {
      envSaving.set(false);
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
        paddingVertical: space[12],
        paddingHorizontal: space[16],
        gap: space[8],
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
                height: control.md,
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

          <View
            style={{
              ...row,
              padding: space[2],
              gap: space[2],
              borderRadius: radius.lg,
              backgroundColor: nextElevation(c()).isDark
                ? nextElevation(c()).canvas
                : c().selectedSoft,
              flexShrink: 0,
            }}
          >
            <If when={props.item.enabled && props.server.login === "signed_in"}>
              <View
                testID={`next-plugin-server-logout:${props.server.name}`}
                role="button"
                focusable
                accessibilityLabel={uiText("logoutButton")}
                onPress={() => void callAuth("logoutServer")}
                hoverStyle={{
                  backgroundColor: nextElevation(c()).isDark
                    ? nextElevation(c()).cardHover
                    : c().selected,
                }}
                focusVisibleStyle={focusRing(c(), "inset")}
                style={{
                  ...row,
                  height: control.sm,
                  paddingHorizontal: space[8],
                  borderRadius: radius.md,
                  opacity: authBusy() ? opacity.disabled : 1,
                  cursor: "pointer",
                }}
              >
                <NextText
                  variant="caption"
                  tone="mutedInk"
                  weight={weight.medium}
                >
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
              hoverStyle={{
                backgroundColor: nextElevation(c()).isDark
                  ? nextElevation(c()).cardHover
                  : c().selected,
              }}
              focusVisibleStyle={focusRing(c(), "inset")}
              style={{
                ...row,
                height: control.sm,
                paddingHorizontal: space[8],
                borderRadius: radius.md,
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
      </View>

      <If when={endpoint()}>
        <NextText variant="caption" tone="muted" mono lines={2}>
          {endpoint()}
        </NextText>
      </If>

      <If when={props.server.problem}>
        <NextText variant="caption" tone="red">
          {props.server.problem}
        </NextText>
      </If>

      {/* Missing stdio env quick-fill */}
      <If when={missingEnv().length > 0}>
        <View
          testID={`next-plugin-server-missing-env:${props.server.name}`}
          style={{
            gap: space[8],
            padding: space[8],
            borderRadius: radius.md,
            ...nextElevation(c()).surfaceStyle,
          }}
        >
          <NextText variant="caption" tone="warningInk" weight={weight.strong}>
            {`${uiText("envRequired")}: ${missingEnv().join(", ")}`}
          </NextText>
          <Each of={missingEnv()} key={(envName) => envName}>
            {(envName) => (
              <View style={{ gap: space[2] }}>
                <NextText variant="caption" tone="mutedInk" mono>
                  {envName()}
                </NextText>
                <View
                  style={{
                    height: control.sm,
                    paddingHorizontal: space[8],
                    borderRadius: radius.md,
                    backgroundColor: c().canvas,
                    boxShadow: [...shadowSet().btn],
                    justifyContent: "center",
                  }}
                >
                  <Input
                    testID={`next-plugin-env-input:${props.server.name}:${envName()}`}
                    accessibilityLabel={envName()}
                    placeholder={envName()}
                    masked={looksSecret(envName())}
                    value={envDrafts()[envName()] ?? ""}
                    onChange={({ value }) =>
                      envDrafts.update((prev) => ({
                        ...prev,
                        [envName()]: value,
                      }))
                    }
                    style={{
                      ...textStyle(type("caption")),
                      fontFamily: nextMonoFont,
                      color: c().ink,
                      placeholderColor: c().faint,
                    }}
                  />
                </View>
              </View>
            )}
          </Each>
          <View
            style={{
              ...row,
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <NextText variant="caption" tone="green">
              {envNote()}
            </NextText>
            <View
              testID={`next-plugin-env-save:${props.server.name}`}
              role="button"
              focusable
              accessibilityLabel={uiText("envSave")}
              onPress={() => void saveMissingEnv()}
              hoverStyle={{ opacity: opacity.muted }}
              focusVisibleStyle={focusRing(c())}
              style={{
                paddingVertical: space[2],
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                backgroundColor: c().button,
                opacity: envSaving() ? opacity.disabled : 1,
                cursor: "pointer",
              }}
            >
              <NextText
                variant="caption"
                tone="buttonInk"
                weight={weight.strong}
              >
                {uiText("envSave")}
              </NextText>
            </View>
          </View>
        </View>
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
            justifyContent: "space-between",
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
