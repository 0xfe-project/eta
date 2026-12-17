import type { PluginHeaderView, PluginView } from "@eta/client-contracts";
import { effect, signal, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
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
import { NextText } from "../../ui";

interface Draft {
  id: number;
  name: string;
  value: string;
  secret: boolean;
  saved: boolean;
  bearer: boolean;
  plainOk: boolean;
}

let nextId = 1;

const draftOf = (header: PluginHeaderView): Draft => ({
  id: nextId++,
  name: header.name,
  value: header.secret ? "" : (header.value ?? ""),
  secret: header.secret,
  saved: true,
  bearer: false,
  plainOk: header.plainOk,
});

/** Request headers for one remote plugin server. A saved secret is not shown again. */
export function NextPluginHeadersEditor(props: {
  item: PluginView;
  server: string;
  plainHttp: boolean;
  declared: readonly string[];
}) {
  const host = useHost();
  const c = colors();
  const type = textFaces();
  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;
  const mine = () =>
    (props.item.headers ?? []).filter(
      (header) => header.server === props.server,
    );
  const snapshot = () =>
    JSON.stringify(
      mine().map((header) => [
        header.name,
        header.secret,
        header.value,
        header.plainOk,
      ]),
    );
  const identity = () => `${props.item.name}\n${props.server}`;
  const drafts = signal<Draft[]>(mine().map(draftOf));
  const dirty = signal(false);
  const problem = signal("");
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
      });
      return;
    }
    if (nextSnapshot !== seenSnapshot) {
      seenSnapshot = nextSnapshot;
      if (!untracked(dirty)) untracked(() => drafts.set(mine().map(draftOf)));
    }
  });
  const patch = (id: number, change: Partial<Draft>) => {
    dirty.set(true);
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
    drafts.update((all) => [
      ...all,
      { ...rowDraft, id: nextId++, value: "", saved: false, plainOk: false },
    ]);
  };
  const hasAuthorization = () =>
    hasHeader(props.declared, "Authorization") ||
    hasHeader(
      drafts().map((draft) => draft.name.trim()),
      "Authorization",
    );
  function save() {
    if (off()) return;
    const rows = drafts();
    for (const draft of rows) {
      if (incompleteHeaderOrEnvRow(draft)) {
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
    void host.action(async () => {
      await host.call("plugins", "setHeaders", {
        name: props.item.name,
        server: props.server,
        headers,
      });
      dirty.set(false);
      drafts.update((all) =>
        all.map((draft) => ({
          ...draft,
          name: draft.name.trim(),
          value: draft.secret
            ? ""
            : (headerValue(draft.value, draft.bearer) ?? draft.value),
          saved: true,
          bearer: false,
        })),
      );
    });
  }
  return (
    <View
      testID={`next-plugin-headers:${props.server}`}
      style={{
        gap: space[8],
        padding: space[8],
        borderRadius: radius.md,
        opacity: off() ? opacity.disabled : 1,
        ...nextElevation(c()).surfaceStyle,
      }}
    >
      <NextText variant="caption" weight={weight.strong}>
        {uiText("headersTitle")}
      </NextText>
      <NextText variant="caption" tone="muted">
        {off() ? uiText("headersOff") : uiText("headersHint")}
      </NextText>
      <Each of={drafts()} key={(draft) => draft.id}>
        {(draft) => (
          <View style={{ gap: space[4] }}>
            <View style={{ ...row, gap: space[8] }}>
              <View style={{ flex: 2, minWidth: 0, gap: space[2] }}>
                <NextText variant="caption" tone="mutedInk">
                  {uiText("headerName")}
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
                    testID={`next-plugin-header-name:${props.server}:${draft().id}`}
                    accessibilityLabel={uiText("headerName")}
                    value={draft().name}
                    placeholder={uiText("headerName")}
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
                    style={{
                      ...textStyle(type("caption")),
                      fontFamily: nextMonoFont,
                      color: c().ink,
                      placeholderColor: c().faint,
                    }}
                  />
                </View>
              </View>
              <View style={{ flex: 3, minWidth: 0, gap: space[2] }}>
                <NextText variant="caption" tone="mutedInk">
                  {uiText("headerValue")}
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
                    testID={`next-plugin-header-value:${props.server}:${draft().id}`}
                    accessibilityLabel={uiText("headerValue")}
                    value={draft().value}
                    masked={draft().secret}
                    placeholder={
                      draft().secret && draft().saved && draft().value === ""
                        ? uiText("valueSaved")
                        : draft().bearer
                          ? uiText("headerToken")
                          : uiText("headerValue")
                    }
                    onChange={({ value }) => patch(draft().id, { value })}
                    style={{
                      ...textStyle(type("caption")),
                      fontFamily: nextMonoFont,
                      color: c().ink,
                      placeholderColor: c().faint,
                    }}
                  />
                </View>
              </View>
            </View>
            <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
              <View
                role="button"
                accessibilityLabel={secretLabel(draft().name)}
                accessibilityState={{ checked: draft().secret }}
                onPress={() => {
                  if (!off()) patch(draft().id, { secret: !draft().secret });
                }}
                style={{ cursor: "pointer" }}
              >
                <NextText variant="caption" tone="mutedInk">
                  {`${draft().secret ? "☑" : "☐"} ${secretLabel(draft().name)}`}
                </NextText>
              </View>
              <If when={props.plainHttp}>
                <View
                  role="button"
                  accessibilityLabel={plainOkLabel(draft().name)}
                  accessibilityState={{ checked: draft().plainOk }}
                  onPress={() => {
                    if (!off())
                      patch(draft().id, { plainOk: !draft().plainOk });
                  }}
                  style={{ cursor: "pointer" }}
                >
                  <NextText variant="caption" tone="mutedInk">
                    {`${draft().plainOk ? "☑" : "☐"} ${plainOkLabel(draft().name)}`}
                  </NextText>
                </View>
              </If>
              <View
                role="button"
                accessibilityLabel={uiText("headerRemove")}
                onPress={() => {
                  if (off()) return;
                  dirty.set(true);
                  drafts.update((all) =>
                    all.filter((other) => other.id !== draft().id),
                  );
                }}
                style={{ cursor: "pointer" }}
              >
                <NextText variant="caption" tone="red">
                  {uiText("headerRemove")}
                </NextText>
              </View>
            </View>
          </View>
        )}
      </Each>
      <If when={problem()}>
        <NextText variant="caption" tone="red">
          {problem()}
        </NextText>
      </If>
      <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
        <If when={!hasAuthorization()}>
          <View
            testID={`next-plugin-header-add-bearer:${props.server}`}
            role="button"
            accessibilityLabel={uiText("headerAddBearer")}
            onPress={() => {
              if (!off()) add(defaultHeaderRow());
            }}
            hoverStyle={{ opacity: opacity.muted }}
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
            <NextText variant="caption">{uiText("headerAddBearer")}</NextText>
          </View>
        </If>
        <View
          testID={`next-plugin-header-add:${props.server}`}
          role="button"
          accessibilityLabel={uiText("headerAddCustom")}
          onPress={() => {
            if (!off()) add(customHeaderRow());
          }}
          hoverStyle={{ opacity: opacity.muted }}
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
          <NextText variant="caption">{uiText("headerAddCustom")}</NextText>
        </View>
        <View
          testID={`next-plugin-header-save:${props.server}`}
          role="button"
          accessibilityLabel={uiText("headerSave")}
          onPress={save}
          hoverStyle={{ opacity: opacity.muted }}
          focusVisibleStyle={focusRing(c())}
          style={{
            paddingVertical: space[2],
            paddingHorizontal: space[8],
            borderRadius: radius.md,
            backgroundColor: c().button,
            cursor: "pointer",
          }}
        >
          <NextText variant="caption" tone="buttonInk" weight={weight.strong}>
            {uiText("headerSave")}
          </NextText>
        </View>
      </View>
    </View>
  );
}
