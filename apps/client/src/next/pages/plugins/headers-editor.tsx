import type { PluginHeaderView, PluginView } from "@eta/client-contracts";
import { effect, signal, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { pluginsApi } from "../../../api/domains/plugins";
import { useSubmit } from "../../../api/use-submit";
import { formatLocale, uiText } from "../../../i18n";
import {
  customHeaderRow,
  defaultHeaderRow,
  hasHeader,
  headerValue,
  incompleteHeaderOrEnvRow,
  looksSecret,
  plainOkLabel,
  secretLabel,
} from "../../../shared/plugins-logic";
import {
  colors,
  focusRing,
  nextElevation,
  nextMonoFont,
  nextShadowFor,
  row,
  textFaces,
  textStyle,
} from "../../../shared/theme";
import {
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { NextChromeText, NextText } from "../../ui";
import { SetInput, SetToggle } from "../settings/settings-primitives";

interface Draft {
  id: number;
  name: string;
  value: string;
  secret: boolean;
  saved: boolean;
  bearer: boolean;
  plainOk: boolean;
  blocked: "plain-http" | null;
  revealed: boolean;
}

const tokenHeaderNameWidth = 160;
const secretColumnWidth = 84; // design-value: fixed Secret SetToggle + label column width

let nextId = 1;

const draftOf = (header: PluginHeaderView): Draft => ({
  id: nextId++,
  name: header.name,
  value: header.secret ? "" : (header.value ?? ""),
  secret: header.secret,
  saved: true,
  bearer: false,
  plainOk: header.plainOk,
  blocked: header.blocked,
  revealed: false,
});

/**
 * Unified 28px mono request headers editor for one remote MCP server.
 * Uses keyboard-focusable SetToggle for Secret and Plain HTTP (zero Unicode checkboxes),
 * surfaces `blocked: "plain-http"` inline, supports `tokenHeaders`, and tracks dirty/saving state.
 */
export function NextPluginHeadersEditor(props: {
  item: PluginView;
  server: string;
  plainHttp: boolean;
  declared: readonly string[];
}) {
  const c = colors();
  const type = textFaces();
  const isZh = () => formatLocale().startsWith("zh");
  const shadowSet = () => nextShadowFor(c());

  const mine = () =>
    (props.item.headers ?? []).filter(
      (header) => header.server === props.server,
    );
  const currentTokenHeader = () =>
    (props.item.tokenHeaders ?? []).find((t) => t.server === props.server);
  const serverView = () =>
    props.item.servers.find((s) => s.name === props.server);

  const snapshot = () =>
    JSON.stringify(
      mine().map((header) => [
        header.name,
        header.secret,
        header.value,
        header.plainOk,
        header.blocked,
      ]),
    );
  const identity = () => `${props.item.name}\n${props.server}`;
  const drafts = signal<Draft[]>(mine().map(draftOf));
  const dirty = signal(false);
  const submit = useSubmit(pluginsApi.mutations.setHeaders, {
    errorPolicy: "banner",
  });
  const tokenHeader = useSubmit(pluginsApi.mutations.setTokenHeader, {
    errorPolicy: "banner",
  });
  const problem = signal("");
  const tokenHeaderName = signal("");
  const note = signal("");
  const off = () => !props.item.enabled;

  let seenIdentity = identity();
  let seenSnapshot = snapshot();
  effect(() => {
    const nextIdentity = identity();
    const nextSnapshot = snapshot();
    if (nextIdentity !== seenIdentity) {
      seenIdentity = nextIdentity;
      seenSnapshot = nextSnapshot;
      untracked(() => {
        drafts.set(mine().map(draftOf));
        dirty.set(false);
        problem.set("");
        note.set("");
      });
      return;
    }
    if (nextSnapshot !== seenSnapshot) {
      seenSnapshot = nextSnapshot;
      if (!untracked(dirty)) untracked(() => drafts.set(mine().map(draftOf)));
    }
  });

  const patch = (id: number, change: Partial<Draft>, markDirty = true) => {
    if (markDirty) {
      dirty.set(true);
      note.set("");
    }
    drafts.update((all) =>
      all.map((draft) => (draft.id === id ? { ...draft, ...change } : draft)),
    );
  };

  const add = (rowDraft: {
    name: string;
    secret: boolean;
    bearer: boolean;
  }) => {
    dirty.set(true);
    note.set("");
    drafts.update((all) => [
      ...all,
      {
        ...rowDraft,
        id: nextId++,
        value: "",
        saved: false,
        plainOk: false,
        blocked: null,
        revealed: false,
      },
    ]);
  };

  const hasAuthorization = () =>
    hasHeader(props.declared, "Authorization") ||
    hasHeader(
      drafts().map((draft) => draft.name.trim()),
      "Authorization",
    );

  function discard() {
    drafts.set(mine().map(draftOf));
    dirty.set(false);
    problem.set("");
    note.set("");
  }

  async function save() {
    if (off() || submit.pending() || !dirty()) return;
    const rows = drafts();
    for (const draft of rows) {
      if (incompleteHeaderOrEnvRow(draft, mine())) {
        problem.set(uiText("headerIncomplete"));
        return;
      }
    }
    problem.set("");
    const headers = rows.map((draft) => ({
      name: draft.name.trim(),
      value: headerValue(draft.value, draft.bearer),
      secret: draft.secret,
      plainOk: draft.plainOk,
    }));
    await submit.run(
      { name: props.item.name, server: props.server, headers },
      {
        onSuccess: () => {
          dirty.set(false);
          note.set(isZh() ? "请求头已保存" : "Headers saved");
          drafts.update((all) =>
            all.map((draft) => ({
              ...draft,
              name: draft.name.trim(),
              value: draft.secret
                ? ""
                : (headerValue(draft.value, draft.bearer) ?? draft.value),
              saved: true,
              bearer: false,
              blocked: props.plainHttp && !draft.plainOk ? "plain-http" : null,
              revealed: false,
            })),
          );
        },
      },
    );
  }

  /** The sign-in already sends the token in Authorization; the host takes any other name. */
  const tokenHeaderReady = () => {
    const name = tokenHeaderName().trim().toLowerCase();
    return name !== "" && name !== "authorization";
  };
  async function toggleTokenHeader(enabled: boolean) {
    if (off() || (enabled && !tokenHeaderReady())) return;
    await tokenHeader.run({
      name: props.item.name,
      server: props.server,
      header: enabled
        ? { name: tokenHeaderName().trim(), format: "bearer" }
        : null,
    });
  }

  const inputStyle = () => ({
    ...textStyle(type("small")),
    fontFamily: nextMonoFont,
    color: c().ink,
    placeholderColor: c().faint,
    caretColor: c().ink,
  });

  return (
    <View
      testID={`next-plugin-headers:${props.server}`}
      style={{
        gap: space[8],
        paddingTop: space[8],
        borderTopWidth: border.hair,
        borderColor: c().border,
        opacity: off() ? opacity.disabled : 1,
      }}
    >
      {/* Token header option when signed in or already configured */}
      <If
        when={
          serverView()?.login === "signed_in" ||
          currentTokenHeader() !== undefined
        }
      >
        <View
          style={{
            ...row,
            justifyContent: "space-between",
            gap: space[8],
            paddingVertical: space[4],
          }}
        >
          <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
            <NextText variant="caption" weight={weight.medium}>
              {isZh()
                ? "以请求头发送 OAuth 令牌"
                : "Send OAuth token as header"}
            </NextText>
            <NextText variant="caption" tone="muted" mono>
              {currentTokenHeader()
                ? `${currentTokenHeader()!.name} (${currentTokenHeader()!.format})`
                : isZh()
                  ? "令牌已在 Authorization 中发送。要同时用另一个请求头，先填写名称。"
                  : "Authorization already carries it. Name another header to send it there too."}
            </NextText>
          </View>
          <If when={currentTokenHeader() === undefined}>
            <View style={{ width: tokenHeaderNameWidth }}>
              <SetInput
                testID={`next-plugin-token-header-name:${props.server}`}
                label={uiText("headerName")}
                value={tokenHeaderName()}
                placeholder="X-Access-Token"
                mono
                onChange={tokenHeaderName.set}
              />
            </View>
          </If>
          <SetToggle
            testID={`next-plugin-token-header:${props.server}`}
            checked={currentTokenHeader() !== undefined}
            label={
              isZh() ? "以请求头发送 OAuth 令牌" : "Send OAuth token as header"
            }
            disabled={
              off() ||
              tokenHeader.pending() ||
              (currentTokenHeader() === undefined && !tokenHeaderReady())
            }
            onChange={(nextVal) => void toggleTokenHeader(nextVal)}
          />
        </View>
      </If>

      {/* Column headers */}
      <If when={drafts().length > 0}>
        <View style={{ ...row, gap: space[8], paddingHorizontal: space[2] }}>
          <View style={{ flex: 2, minWidth: 0 }}>
            <NextText variant="caption" tone="faint" mono>
              {isZh() ? "请求头" : "NAME"}
            </NextText>
          </View>
          <View style={{ flex: 3, minWidth: 0 }}>
            <NextText variant="caption" tone="faint" mono>
              {isZh() ? "值" : "VALUE"}
            </NextText>
          </View>
          <View style={{ width: secretColumnWidth, flexShrink: 0 }}>
            <NextText variant="caption" tone="faint" mono>
              {isZh() ? "密钥" : "SECRET"}
            </NextText>
          </View>
          <View style={{ width: control.sm, flexShrink: 0 }} />
        </View>
      </If>

      {/* 28px Mono Header Rows */}
      <View style={{ gap: space[8] }}>
        <Each of={drafts()} key={(draft) => draft.id}>
          {(draft) => {
            const isBlocked = () =>
              draft().blocked === "plain-http" ||
              (props.plainHttp && !draft().plainOk);
            const canReveal = () => draft().secret && draft().value.length > 0;
            return (
              <View style={{ gap: space[4] }}>
                <View style={{ ...row, gap: space[8], alignItems: "center" }}>
                  {/* NAME */}
                  <View
                    style={{
                      flex: 2,
                      minWidth: 0,
                      height: control.md,
                      paddingHorizontal: space[8],
                      borderRadius: radius.md,
                      backgroundColor: nextElevation(c()).input,
                      borderWidth: border.hair,
                      borderColor: isBlocked()
                        ? c().warningLine
                        : nextElevation(c()).isDark
                          ? nextElevation(c()).cardBorder
                          : c().border,
                      justifyContent: "center",
                    }}
                  >
                    <Input
                      testID={`next-plugin-header-name:${props.server}:${draft().id}`}
                      accessibilityLabel={uiText("headerName")}
                      value={draft().name}
                      placeholder="Authorization"
                      disabled={off()}
                      onChange={({ value }) => {
                        const current = draft();
                        const renamed = current.saved && value !== current.name;
                        patch(current.id, {
                          name: value,
                          ...(renamed ? { saved: false } : {}),
                          ...(!current.saved || renamed
                            ? { secret: looksSecret(value) }
                            : {}),
                        });
                      }}
                      style={inputStyle()}
                    />
                  </View>

                  {/* VALUE + reserved 24px reveal slot */}
                  <View
                    style={{
                      ...row,
                      flex: 3,
                      minWidth: 0,
                      height: control.md,
                      paddingLeft: space[8],
                      paddingRight: space[2],
                      borderRadius: radius.md,
                      backgroundColor: nextElevation(c()).input,
                      borderWidth: border.hair,
                      borderColor: isBlocked()
                        ? c().warningLine
                        : nextElevation(c()).isDark
                          ? nextElevation(c()).cardBorder
                          : c().border,
                      gap: space[4],
                    }}
                  >
                    <Input
                      testID={`next-plugin-header-value:${props.server}:${draft().id}`}
                      accessibilityLabel={uiText("headerValue")}
                      value={draft().value}
                      masked={draft().secret && !draft().revealed}
                      placeholder={
                        draft().secret && draft().saved && draft().value === ""
                          ? isZh()
                            ? "•••• 已保存 · 输入以替换"
                            : "•••• Saved · type to replace"
                          : draft().bearer
                            ? uiText("headerToken")
                            : uiText("headerValue")
                      }
                      disabled={off()}
                      onChange={({ value }) => patch(draft().id, { value })}
                      style={{ flex: 1, minWidth: 0, ...inputStyle() }}
                    />
                    <View
                      style={{
                        width: control.sm,
                        height: control.sm,
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                    >
                      <If when={canReveal()}>
                        <View
                          role="button"
                          focusable
                          accessibilityLabel={
                            draft().revealed
                              ? isZh()
                                ? "隐藏密钥"
                                : "Hide value"
                              : isZh()
                                ? "显示密钥"
                                : "Reveal value"
                          }
                          accessibilityState={{ checked: draft().revealed }}
                          onPress={() =>
                            patch(
                              draft().id,
                              { revealed: !draft().revealed },
                              false,
                            )
                          }
                          hoverStyle={{ backgroundColor: c().selectedSoft }}
                          focusVisibleStyle={focusRing(c())}
                          style={{
                            width: control.sm,
                            height: control.sm,
                            borderRadius: radius.sm,
                            alignItems: "center",
                            justifyContent: "center",
                            cursor: "pointer",
                          }}
                        >
                          <NextChromeText>
                            <NextText variant="caption" tone="muted" mono>
                              {draft().revealed ? "×" : "◉"}
                            </NextText>
                          </NextChromeText>
                        </View>
                      </If>
                    </View>
                  </View>

                  {/* Labeled 34x20 SetToggle for Secret */}
                  <View
                    style={{
                      ...row,
                      width: secretColumnWidth,
                      flexShrink: 0,
                      gap: space[4],
                    }}
                  >
                    <SetToggle
                      testID={`next-plugin-header-secret:${props.server}:${draft().id}`}
                      checked={draft().secret}
                      label={secretLabel(draft().name)}
                      disabled={off()}
                      onChange={(nextSecret) =>
                        patch(draft().id, {
                          secret: nextSecret,
                          revealed: false,
                        })
                      }
                    />
                    <NextText variant="caption" tone="muted" lines={1}>
                      {isZh() ? "密钥" : "Secret"}
                    </NextText>
                  </View>

                  {/* Remove row */}
                  <View
                    testID={`next-plugin-header-remove:${props.server}:${draft().id}`}
                    role="button"
                    focusable={!off()}
                    accessibilityLabel={uiText("remove")}
                    onPress={() => {
                      if (off()) return;
                      dirty.set(true);
                      note.set("");
                      drafts.update((all) =>
                        all.filter((rowItem) => rowItem.id !== draft().id),
                      );
                    }}
                    hoverStyle={
                      off() ? undefined : { backgroundColor: c().redFill }
                    }
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      width: control.sm,
                      height: control.sm,
                      borderRadius: radius.sm,
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                      cursor: off() ? "default" : "pointer",
                    }}
                  >
                    <NextChromeText>
                      <NextText variant="caption" tone="muted">
                        ×
                      </NextText>
                    </NextChromeText>
                  </View>
                </View>

                {/* Plain HTTP blocked notice & keyboard-focusable SetToggle */}
                <If when={props.plainHttp}>
                  <View
                    style={{
                      ...row,
                      justifyContent: "space-between",
                      gap: space[8],
                      paddingLeft: space[4],
                    }}
                  >
                    <View
                      style={{ ...row, gap: space[8], flex: 1, minWidth: 0 }}
                    >
                      <If when={isBlocked()}>
                        <View
                          testID={`next-plugin-header-blocked:${props.server}:${draft().id}`}
                          style={{
                            paddingHorizontal: space[4],
                            paddingVertical: space[1],
                            borderRadius: radius.sm,
                            backgroundColor: c().warningFill,
                          }}
                        >
                          <NextText variant="caption" tone="warningInk" mono>
                            {isZh()
                              ? "明文 HTTP 已拦截"
                              : "Blocked · plain HTTP"}
                          </NextText>
                        </View>
                      </If>
                      <NextText variant="caption" tone="muted" lines={1}>
                        {isZh()
                          ? "允许通过非加密 HTTP 发送此请求头"
                          : "Allow sending over unencrypted HTTP"}
                      </NextText>
                    </View>
                    <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
                      <SetToggle
                        testID={`next-plugin-header-plain:${props.server}:${draft().id}`}
                        checked={draft().plainOk}
                        label={plainOkLabel(draft().name)}
                        disabled={off()}
                        onChange={(nextPlainOk) =>
                          patch(draft().id, { plainOk: nextPlainOk })
                        }
                      />
                      <NextText variant="caption" tone="muted">
                        {isZh() ? "明文" : "Plain HTTP"}
                      </NextText>
                    </View>
                  </View>
                </If>
              </View>
            );
          }}
        </Each>
      </View>

      <If when={problem()}>
        <NextText variant="caption" tone="red">
          {problem()}
        </NextText>
      </If>

      <If when={note()}>
        <NextText variant="caption" tone="green">
          {note()}
        </NextText>
      </If>

      {/* Action footer */}
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[8],
          flexWrap: "wrap",
          paddingTop: space[4],
        }}
      >
        <View style={{ ...row, gap: space[8] }}>
          <View
            testID={`next-plugin-header-add:${props.server}`}
            role="button"
            focusable={!off()}
            accessibilityLabel={
              hasAuthorization()
                ? uiText("headerAddCustom")
                : uiText("headerAddBearer")
            }
            onPress={() => {
              if (!off())
                add(
                  hasAuthorization() ? customHeaderRow() : defaultHeaderRow(),
                );
            }}
            hoverStyle={
              off() ? undefined : { backgroundColor: c().selectedSoft }
            }
            focusVisibleStyle={focusRing(c())}
            style={{
              height: control.sm,
              paddingHorizontal: space[8],
              borderRadius: radius.md,
              backgroundColor: c().canvas,
              boxShadow: [...shadowSet().btn],
              justifyContent: "center",
              cursor: off() ? "default" : "pointer",
            }}
          >
            <NextChromeText>
              <NextText variant="caption" weight={weight.medium}>
                {`+ ${hasAuthorization() ? uiText("headerAddCustom") : uiText("headerAddBearer")}`}
              </NextText>
            </NextChromeText>
          </View>
          <If when={!hasAuthorization()}>
            <View
              role="button"
              focusable={!off()}
              accessibilityLabel={uiText("headerAddCustom")}
              onPress={() => {
                if (!off()) add(customHeaderRow());
              }}
              hoverStyle={
                off() ? undefined : { backgroundColor: c().selectedSoft }
              }
              focusVisibleStyle={focusRing(c())}
              style={{
                height: control.sm,
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                justifyContent: "center",
                cursor: off() ? "default" : "pointer",
              }}
            >
              <NextChromeText>
                <NextText variant="caption" tone="muted" weight={weight.medium}>
                  {uiText("headerAddCustom")}
                </NextText>
              </NextChromeText>
            </View>
          </If>
        </View>

        <View style={{ ...row, gap: space[8] }}>
          <If when={dirty()}>
            <View
              role="button"
              focusable
              accessibilityLabel={isZh() ? "放弃更改" : "Discard"}
              onPress={discard}
              hoverStyle={{ backgroundColor: c().selectedSoft }}
              focusVisibleStyle={focusRing(c())}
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
                  {isZh() ? "放弃" : "Discard"}
                </NextText>
              </NextChromeText>
            </View>
          </If>

          <View
            testID={`next-plugin-header-save:${props.server}`}
            role="button"
            focusable={!off() && dirty() && !submit.pending()}
            accessibilityLabel={uiText("headerSave")}
            accessibilityState={{
              disabled: off() || !dirty() || submit.pending(),
            }}
            onPress={() => void save()}
            hoverStyle={
              off() || !dirty() || submit.pending()
                ? undefined
                : { opacity: opacity.muted }
            }
            focusVisibleStyle={focusRing(c())}
            style={{
              height: control.sm,
              paddingHorizontal: space[12],
              borderRadius: radius.md,
              backgroundColor: c().button,
              opacity:
                off() || !dirty() || submit.pending() ? opacity.disabled : 1,
              justifyContent: "center",
              cursor:
                off() || !dirty() || submit.pending() ? "default" : "pointer",
            }}
          >
            <NextChromeText>
              <NextText
                variant="caption"
                tone="buttonInk"
                weight={weight.strong}
              >
                {submit.pending()
                  ? isZh()
                    ? "保存中…"
                    : "Saving…"
                  : uiText("headerSave")}
              </NextText>
            </NextChromeText>
          </View>
        </View>
      </View>
    </View>
  );
}
