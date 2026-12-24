import type { PluginEnvView, PluginView } from "@eta/client-contracts";
import { effect, signal, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { pluginsApi } from "../../../api/domains/plugins";
import { useSubmit } from "../../../api/use-submit";
import { formatLocale, uiText } from "../../../i18n";
import {
  incompleteHeaderOrEnvRow,
  looksSecret,
  parseDotEnvBlock,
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
import { SetToggle } from "../settings/settings-primitives";

interface Draft {
  id: number;
  name: string;
  /** What was typed; empty for a secret that is saved and left alone. */
  value: string;
  secret: boolean;
  saved: boolean;
  revealed: boolean;
}

const secretColumnWidth = 84; // design-value: fixed Secret SetToggle + label column width
const pasteTextareaMinHeight = 68; // design-value: compact multi-line .env paste textarea height

let next = 1;
const draftOf = (one: PluginEnvView): Draft => ({
  id: next++,
  name: one.name,
  value: one.secret ? "" : (one.value ?? ""),
  secret: one.secret,
  saved: true,
  revealed: false,
});

const missingDraftOf = (name: string): Draft => ({
  id: next++,
  name,
  value: "",
  secret: looksSecret(name),
  saved: false,
  revealed: false,
});

function buildDrafts(saved: PluginEnvView[], missing: string[]): Draft[] {
  const present = new Set(saved.map((one) => one.name));
  return [
    ...saved.map(draftOf),
    ...missing.filter((name) => !present.has(name)).map(missingDraftOf),
  ];
}

/**
 * Unified 28px mono credential row editor for one stdio MCP server's environment variables.
 * Supports write-only saved secret lock state, reserved-width reveal toggle (0px reflow),
 * multi-line `.env` paste import, labeled 34x20 SetToggle, and dirty-only Save/Discard.
 */
export function NextPluginEnvEditor(props: {
  item: PluginView;
  server: string;
}) {
  const c = colors();
  const type = textFaces();
  const isZh = () => formatLocale().startsWith("zh");
  const shadowSet = () => nextShadowFor(c());

  const mine = () =>
    (props.item.env ?? []).filter((one) => one.server === props.server);
  const serverView = () =>
    props.item.servers.find((one) => one.name === props.server);
  const locked = () => serverView()?.lockedEnv ?? [];
  const missing = () => serverView()?.missingEnv ?? [];
  const off = () => !props.item.enabled;

  const drafts = signal<Draft[]>(buildDrafts(mine(), missing()));
  const dirty = signal(false);
  const problem = signal("");
  const submit = useSubmit(pluginsApi.mutations.setEnv, {
    errorPolicy: "banner",
  });
  const note = signal("");
  const pasteOpen = signal(false);
  const pasteText = signal("");

  const snapshot = () =>
    JSON.stringify([
      mine().map((one) => [one.name, one.secret, one.value]),
      missing(),
    ]);
  const identity = () => `${props.item.name}\n${props.server}`;
  let seenIdentity = identity();
  let seenSnapshot = snapshot();
  effect(() => {
    const nextIdentity = identity();
    const nextSnapshot = snapshot();
    if (nextIdentity !== seenIdentity) {
      seenIdentity = nextIdentity;
      seenSnapshot = nextSnapshot;
      untracked(() => {
        drafts.set(buildDrafts(mine(), missing()));
        dirty.set(false);
        problem.set("");
        note.set("");
        pasteOpen.set(false);
        pasteText.set("");
      });
      return;
    }
    if (nextSnapshot !== seenSnapshot) {
      seenSnapshot = nextSnapshot;
      if (!untracked(dirty)) {
        untracked(() => {
          drafts.set(buildDrafts(mine(), missing()));
        });
      }
    }
  });

  const patch = (id: number, change: Partial<Draft>, markDirty = true) => {
    if (markDirty) {
      dirty.set(true);
      note.set("");
    }
    drafts.update((all) =>
      all.map((d) => (d.id === id ? { ...d, ...change } : d)),
    );
  };
  const isMissing = (name: string) => missing().includes(name.trim());

  function importDotEnv(raw: string) {
    const parsed = parseDotEnvBlock(raw);
    if (parsed.length === 0) return false;
    dirty.set(true);
    note.set("");
    problem.set("");
    drafts.update((existing) => {
      const nextRows = [...existing];
      for (const entry of parsed) {
        if (locked().includes(entry.name)) continue;
        const idx = nextRows.findIndex(
          (r) => r.name.trim() === entry.name || r.name.trim() === "",
        );
        if (idx >= 0) {
          nextRows[idx] = {
            ...nextRows[idx]!,
            name: entry.name,
            value: entry.value,
            secret: entry.secret,
            saved: false,
            revealed: false,
          };
        } else {
          nextRows.push({
            id: next++,
            name: entry.name,
            value: entry.value,
            secret: entry.secret,
            saved: false,
            revealed: false,
          });
        }
      }
      return nextRows;
    });
    return true;
  }

  function discard() {
    drafts.set(buildDrafts(mine(), missing()));
    dirty.set(false);
    problem.set("");
    note.set("");
  }

  async function save() {
    if (submit.pending() || off() || !dirty()) return;
    const rows = drafts();
    for (const d of rows) {
      const name = d.name.trim();
      if (incompleteHeaderOrEnvRow(d, mine()) || locked().includes(name)) {
        problem.set(
          locked().includes(name)
            ? uiText("envLocked")
            : uiText("envIncomplete"),
        );
        return;
      }
    }
    problem.set("");
    const env = rows.map((d) => ({
      name: d.name.trim(),
      value: d.value === "" ? null : d.value,
      secret: d.secret,
    }));
    await submit.run(
      { name: props.item.name, server: props.server, env },
      {
        onSuccess: () => {
          dirty.set(false);
          note.set(isZh() ? "环境变量已保存" : "Environment saved");
          drafts.update((all) =>
            all.map((d) => ({
              ...d,
              name: d.name.trim(),
              value: d.secret ? "" : d.value,
              saved: true,
              revealed: false,
            })),
          );
        },
      },
    );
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
      testID={`next-plugin-env-editor:${props.server}`}
      style={{
        gap: space[8],
        paddingTop: space[8],
        borderTopWidth: border.hair,
        borderColor: c().border,
        opacity: off() ? opacity.disabled : 1,
      }}
    >
      {/* Fixed by plugin (lockedEnv) read-only pills */}
      <If when={locked().length > 0}>
        <View style={{ ...row, flexWrap: "wrap", gap: space[4] }}>
          <NextText variant="caption" tone="muted">
            {isZh() ? "插件固定变量：" : "Fixed by plugin:"}
          </NextText>
          <Each of={locked()} key={(name) => name}>
            {(name) => (
              <View
                style={{
                  paddingHorizontal: space[4],
                  paddingVertical: space[1],
                  borderRadius: radius.sm,
                  backgroundColor: c().selected,
                }}
              >
                <NextText variant="caption" tone="mutedInk" mono>
                  {name()}
                </NextText>
              </View>
            )}
          </Each>
        </View>
      </If>

      {/* Column headers */}
      <If when={drafts().length > 0}>
        <View style={{ ...row, gap: space[8], paddingHorizontal: space[2] }}>
          <View style={{ flex: 2, minWidth: 0 }}>
            <NextText variant="caption" tone="faint" mono>
              {isZh() ? "变量名" : "NAME"}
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

      {/* 28px Mono Credential Rows */}
      <View style={{ gap: space[8] }}>
        <Each of={drafts()} key={(d) => d.id}>
          {(d) => {
            const canReveal = () => d().secret && d().value.length > 0;
            return (
              <View
                testID={`next-plugin-env-row:${props.server}:${d().name || d().id}`}
                style={{ ...row, gap: space[8], alignItems: "center" }}
              >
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
                    borderColor: isMissing(d().name)
                      ? c().warningLine
                      : nextElevation(c()).isDark
                        ? nextElevation(c()).cardBorder
                        : c().border,
                    justifyContent: "center",
                  }}
                >
                  <Input
                    testID={`next-plugin-env-name:${props.server}:${d().id}`}
                    accessibilityLabel={uiText("envName")}
                    value={d().name}
                    placeholder="API_KEY"
                    disabled={off()}
                    onChange={({ value }) => {
                      if (value.includes("\n") && value.includes("=")) {
                        if (importDotEnv(value)) return;
                      }
                      const cur = d();
                      const renamed = cur.saved && value !== cur.name;
                      patch(cur.id, {
                        name: value,
                        ...(renamed ? { saved: false } : {}),
                        ...(!cur.saved || renamed
                          ? { secret: looksSecret(value) }
                          : {}),
                      });
                    }}
                    style={inputStyle()}
                  />
                </View>

                {/* VALUE + reserved 24px reveal slot (0px reflow) */}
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
                    borderColor:
                      isMissing(d().name) && !d().saved && d().value === ""
                        ? c().warningLine
                        : nextElevation(c()).isDark
                          ? nextElevation(c()).cardBorder
                          : c().border,
                    gap: space[4],
                  }}
                >
                  <Input
                    testID={`next-plugin-env-input:${props.server}:${d().id}`}
                    accessibilityLabel={isZh() ? "变量值" : "Value"}
                    value={d().value}
                    masked={d().secret && !d().revealed}
                    placeholder={
                      d().secret && d().saved && d().value === ""
                        ? isZh()
                          ? "•••• 已保存 · 输入以替换"
                          : "•••• Saved · type to replace"
                        : isZh()
                          ? "值"
                          : "Value"
                    }
                    disabled={off()}
                    onChange={({ value }) => patch(d().id, { value })}
                    style={{ flex: 1, minWidth: 0, ...inputStyle() }}
                  />
                  {/* Reserved 24px slot so toggling reveal causes 0px reflow */}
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
                          d().revealed
                            ? isZh()
                              ? "隐藏密钥"
                              : "Hide value"
                            : isZh()
                              ? "显示密钥"
                              : "Reveal value"
                        }
                        accessibilityState={{ checked: d().revealed }}
                        onPress={() =>
                          patch(d().id, { revealed: !d().revealed }, false)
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
                            {d().revealed ? "×" : "◉"}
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
                    testID={`next-plugin-env-secret:${props.server}:${d().id}`}
                    checked={d().secret}
                    label={secretLabel(d().name)}
                    disabled={off()}
                    onChange={(nextSecret) =>
                      patch(d().id, {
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
                  testID={`next-plugin-env-remove:${props.server}:${d().id}`}
                  role="button"
                  focusable={!off()}
                  accessibilityLabel={uiText("remove")}
                  onPress={() => {
                    if (off()) return;
                    dirty.set(true);
                    note.set("");
                    drafts.update((all) =>
                      all.filter((rowItem) => rowItem.id !== d().id),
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
            );
          }}
        </Each>
      </View>

      {/* Optional multi-line .env paste drawer */}
      <If when={pasteOpen()}>
        <View
          style={{
            gap: space[8],
            padding: space[8],
            borderRadius: radius.md,
            ...nextElevation(c()).surfaceStyle,
          }}
        >
          <Input
            testID={`next-plugin-env-paste-input:${props.server}`}
            accessibilityLabel={isZh() ? "粘贴 .env 内容" : "Paste .env lines"}
            multiline
            placeholder={"KEY=value\nexport API_TOKEN=secret"}
            value={pasteText()}
            onChange={({ value }) => pasteText.set(value)}
            style={{
              minHeight: pasteTextareaMinHeight,
              ...inputStyle(),
            }}
          />
          <View style={{ ...row, justifyContent: "flex-end", gap: space[8] }}>
            <View
              role="button"
              focusable
              onPress={() => {
                pasteOpen.set(false);
                pasteText.set("");
              }}
              hoverStyle={{ backgroundColor: c().selectedSoft }}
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
            <View
              testID={`next-plugin-env-paste-apply:${props.server}`}
              role="button"
              focusable
              onPress={() => {
                if (importDotEnv(pasteText())) {
                  pasteOpen.set(false);
                  pasteText.set("");
                }
              }}
              hoverStyle={{ opacity: opacity.muted }}
              style={{
                height: control.sm,
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                backgroundColor: c().button,
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <NextChromeText>
                <NextText
                  variant="caption"
                  tone="buttonInk"
                  weight={weight.strong}
                >
                  {isZh() ? "导入变量" : "Import .env"}
                </NextText>
              </NextChromeText>
            </View>
          </View>
        </View>
      </If>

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
            testID={`next-plugin-env-add:${props.server}`}
            role="button"
            focusable={!off()}
            accessibilityLabel={uiText("envAdd")}
            onPress={() => {
              if (off()) return;
              dirty.set(true);
              note.set("");
              drafts.update((all) => [
                ...all,
                {
                  id: next++,
                  name: "",
                  value: "",
                  secret: false,
                  saved: false,
                  revealed: false,
                },
              ]);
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
                {`+ ${uiText("envAdd")}`}
              </NextText>
            </NextChromeText>
          </View>

          <View
            testID={`next-plugin-env-paste:${props.server}`}
            role="button"
            focusable={!off()}
            accessibilityLabel={isZh() ? "粘贴 .env" : "Paste .env"}
            onPress={() => {
              if (!off()) pasteOpen.update((v) => !v);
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
                {isZh() ? "粘贴 .env" : "Paste .env"}
              </NextText>
            </NextChromeText>
          </View>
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
            testID={`next-plugin-env-save:${props.server}`}
            role="button"
            focusable={!off() && dirty() && !submit.pending()}
            accessibilityLabel={uiText("envSave")}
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
                  : uiText("envSave")}
              </NextText>
            </NextChromeText>
          </View>
        </View>
      </View>
    </View>
  );
}
