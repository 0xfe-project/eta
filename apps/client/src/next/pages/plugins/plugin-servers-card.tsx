import type {
  PluginServerView,
  PluginTestResult,
  PluginView,
} from "@eta/client-contracts";
import { openUrl, signal, View } from "nsh";
import { Input } from "nsh/base";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { foldNext, nextTransition } from "../../../shared/motion";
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
  nextElevation,
  nextMonoFont,
  row,
  textFaces,
  textStyle,
} from "../../../shared/theme";
import { border, control, radius, space, weight } from "../../../shared/tokens";
import { NextButton, NextCollapsible, NextText } from "../../ui";

const COLLAPSED_TOOLS = 5;

function ServerRow(props: {
  item: PluginView;
  server: PluginServerView;
  divider?: boolean;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const type = textFaces();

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
      envNote.set(uiText("nextPluginsEnvSaved"));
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
    <View
      testID={`next-plugin-server:${props.server.name}`}
      style={{
        padding: space[12],
        gap: space[8],
        ...(props.divider
          ? { borderTopWidth: border.hair, borderColor: el().railBorder }
          : {}),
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

        <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
          <If when={props.item.enabled && props.server.login === "signed_in"}>
            <NextButton
              testID={`next-plugin-server-logout:${props.server.name}`}
              size="xs"
              tone="secondary"
              label={uiText("logoutButton")}
              disabled={authBusy()}
              onPress={() => void callAuth("logoutServer")}
            />
          </If>

          <If
            when={
              props.item.enabled &&
              props.server.login !== "signed_in" &&
              needsLogin()
            }
          >
            <NextButton
              testID={`next-plugin-server-login:${props.server.name}`}
              size="xs"
              tone="primary"
              label={uiText("loginButton")}
              busy={authBusy()}
              onPress={() => void callAuth("loginServer")}
            />
          </If>

          <NextButton
            testID={`next-plugin-server-test:${props.server.name}`}
            size="xs"
            tone="secondary"
            accessibilityLabel={uiText("testConnection")}
            label={
              testing()
                ? uiText("nextPluginsTestingShort")
                : uiText("testConnection")
            }
            disabled={testing()}
            onPress={() => void runTest()}
          />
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
            backgroundColor: el().recessed,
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
                    backgroundColor: el().isDark ? el().input : el().canvas,
                    ...(el().isDark
                      ? {
                          borderWidth: border.hair,
                          borderColor: el().cardBorder,
                        }
                      : { boxShadow: [...el().shadow.btn] }),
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
            <NextButton
              testID={`next-plugin-env-save:${props.server.name}`}
              size="xs"
              tone="primary"
              label={uiText("envSave")}
              busy={envSaving()}
              onPress={() => void saveMissingEnv()}
            />
          </View>
        </View>
      </If>

      {/* Test result details */}
      <NextCollapsible open={Boolean(testResult())}>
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
                  backgroundColor: el().recessed,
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
                  <View style={{ gap: space[2] }}>
                    <Each of={visibleTools()} key={(t) => t.name}>
                      {(tool, idx) => (
                        <View
                          style={{
                            paddingVertical: space[4],
                            paddingHorizontal: space[4],
                            gap: space[2],
                            ...(idx() > 0
                              ? {
                                  borderTopWidth: border.hair,
                                  borderColor: el().railBorder,
                                }
                              : {}),
                          }}
                        >
                          <NextText
                            variant="caption"
                            weight={weight.strong}
                            mono
                          >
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
                        onPress={() => {
                          foldNext();
                          showAllTools.set(!showAllTools());
                        }}
                        hoverStyle={{ backgroundColor: el().cardHover }}
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          alignSelf: "flex-end",
                          paddingVertical: space[2],
                          paddingHorizontal: space[8],
                          borderRadius: radius.sm,
                          ...nextTransition("hover"),
                          cursor: "pointer",
                        }}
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
      </NextCollapsible>
    </View>
  );
}

export function PluginServersCard(props: { item: PluginView }) {
  const c = colors();
  const el = () => nextElevation(c());
  return (
    <If when={props.item.servers.length > 0}>
      <View style={{ gap: space[8] }}>
        <View
          style={{
            ...row,
            justifyContent: "space-between",
          }}
        >
          <NextText variant="small" tone="mutedInk" weight={weight.strong}>
            {uiText("nextPluginsServersHeading")}
          </NextText>
          <NextText variant="caption" tone="faint" mono tabular>
            {props.item.servers.length}
          </NextText>
        </View>
        <View
          style={{
            ...el().surfaceStyle,
            borderRadius: radius.lg,
            overflow: "hidden",
          }}
        >
          <Each
            of={props.item.servers}
            key={(srv) => `${props.item.name}\n${srv.name}`}
          >
            {(srv, idx) => (
              <ServerRow item={props.item} server={srv()} divider={idx() > 0} />
            )}
          </Each>
        </View>
      </View>
    </If>
  );
}
