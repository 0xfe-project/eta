import type { PluginEnvView, PluginView } from "@eta/client-contracts";
import { effect, signal, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { formatLocale, uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { looksSecret, secretLabel } from "../../../shared/plugins-logic";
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
  /** What was typed; empty for a secret that is saved and left alone. */
  value: string;
  secret: boolean;
  saved: boolean;
}

// design-value: concept v73 .toggle is 30x17 with 13px knob
const toggleWidth = 30; // design-value: concept v73 .toggle is 30x17
const toggleHeight = 17; // design-value: concept v73 .toggle is 30x17
const toggleKnobSize = 13; // design-value: concept v73 .toggle-knob is 13px

let next = 1;
const draftOf = (one: PluginEnvView): Draft => ({
  id: next++,
  name: one.name,
  value: one.secret ? "" : (one.value ?? ""),
  secret: one.secret,
  saved: true,
});

const missingDraftOf = (name: string): Draft => ({
  id: next++,
  name,
  value: "",
  secret: looksSecret(name),
  saved: false,
});

function buildDrafts(saved: PluginEnvView[], missing: string[]): Draft[] {
  const present = new Set(saved.map((one) => one.name));
  return [
    ...saved.map(draftOf),
    ...missing.filter((name) => !present.has(name)).map(missingDraftOf),
  ];
}

/**
 * The environment variables of one stdio server, as rows of their own: the saved ones (a secret is
 * never shown again), the ones the server still lacks, and any row the user adds. Ported from the
 * classic tree's EnvEditor; the wire call and the rules are the same.
 */
export function NextPluginEnvEditor(props: {
  item: PluginView;
  server: string;
}) {
  const host = useHost();
  const c = colors();
  const type = textFaces();
  const isZh = () => formatLocale().startsWith("zh");
  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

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
  const saving = signal(false);
  const note = signal("");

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

  const patch = (id: number, change: Partial<Draft>) => {
    dirty.set(true);
    note.set("");
    drafts.update((all) =>
      all.map((d) => (d.id === id ? { ...d, ...change } : d)),
    );
  };
  const isMissing = (name: string) => missing().includes(name.trim());

  async function save() {
    if (saving() || off()) return;
    const rows = drafts();
    for (const d of rows) {
      const name = d.name.trim();
      if (
        name === "" ||
        (d.value === "" && !d.saved) ||
        locked().includes(name)
      ) {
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
    saving.set(true);
    try {
      await host.action(() =>
        host.call("plugins", "setEnv", {
          name: props.item.name,
          server: props.server,
          env,
        }),
      );
      dirty.set(false);
      note.set(isZh() ? "环境变量已保存" : "Environment saved");
      drafts.update((all) =>
        all.map((d) => ({
          ...d,
          name: d.name.trim(),
          value: d.secret ? "" : d.value,
          saved: true,
        })),
      );
    } finally {
      saving.set(false);
    }
  }

  const inputStyle = {
    ...textStyle(type("caption")),
    fontFamily: nextMonoFont,
    color: c().ink,
    placeholderColor: c().faint,
  };

  return (
    <View
      testID={`next-plugin-env-editor:${props.server}`}
      style={{
        gap: space[8],
        padding: space[8],
        borderRadius: radius.md,
        ...nextElevation(c()).surfaceStyle,
        opacity: off() ? opacity.disabled : 1,
      }}
    >
      <View style={{ gap: space[2] }}>
        <NextText variant="caption" weight={weight.strong}>
          {uiText("envTitle")}
        </NextText>
        <NextText variant="caption" tone="muted" lines={2}>
          {off() ? uiText("envOff") : uiText("envHint")}
        </NextText>
        <If when={missing().length}>
          <NextText variant="caption" tone="warningInk" weight={weight.medium}>
            {`${uiText("envRequired")}: ${missing().join(", ")}`}
          </NextText>
        </If>
        <If when={locked().length}>
          <NextText variant="caption" tone="muted">
            {`${uiText("envFixed")}: ${locked().join(", ")}`}
          </NextText>
        </If>
      </View>

      <Each of={drafts()} key={(d) => d.id}>
        {(d) => (
          <View
            testID={`next-plugin-env-row:${props.server}:${d().name || d().id}`}
            style={{ gap: space[4] }}
          >
            <View style={{ ...row, gap: space[8], alignItems: "center" }}>
              <View
                style={{
                  flex: 2,
                  minWidth: 0,
                  height: control.sm,
                  paddingHorizontal: space[8],
                  borderRadius: radius.md,
                  backgroundColor: c().canvas,
                  boxShadow: [...shadowSet().btn],
                  justifyContent: "center",
                }}
              >
                <Input
                  testID={`next-plugin-env-name:${props.server}:${d().id}`}
                  accessibilityLabel={`${uiText("envName")} ${d().id}`}
                  placeholder={uiText("envName")}
                  value={d().name}
                  onChange={({ value }) => {
                    const current = d();
                    const renamed = current.saved && value !== current.name;
                    patch(current.id, {
                      name: value,
                      ...(renamed ? { saved: false } : {}),
                      ...(!current.saved || renamed
                        ? { secret: looksSecret(value) }
                        : {}),
                    });
                  }}
                  style={inputStyle}
                />
              </View>
              <View
                style={{
                  flex: 3,
                  minWidth: 0,
                  height: control.sm,
                  paddingHorizontal: space[8],
                  borderRadius: radius.md,
                  backgroundColor: c().canvas,
                  boxShadow: [...shadowSet().btn],
                  justifyContent: "center",
                }}
              >
                <Input
                  testID={`next-plugin-env-input:${props.server}:${d().id}`}
                  accessibilityLabel={`${d().name || uiText("envName")} · ${uiText("headerValue")}`}
                  masked={d().secret}
                  placeholder={
                    d().secret && d().saved && d().value === ""
                      ? uiText("valueSaved")
                      : isMissing(d().name)
                        ? uiText("envRequiredValue")
                        : uiText("headerValue")
                  }
                  value={d().value}
                  onChange={({ value }) => patch(d().id, { value })}
                  style={inputStyle}
                />
              </View>
              {/* Secret toggle: the same words the classic tree's switch carries. */}
              <View
                testID={`next-plugin-env-secret:${props.server}:${d().id}`}
                role="switch"
                focusable
                accessibilityLabel={secretLabel(d().name)}
                accessibilityState={{ checked: d().secret }}
                onPress={() => patch(d().id, { secret: !d().secret })}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  width: toggleWidth,
                  height: toggleHeight,
                  borderRadius: radius.pill,
                  padding: space[2],
                  backgroundColor: d().secret ? c().button : c().strong,
                  justifyContent: d().secret ? "flex-end" : "flex-start",
                  cursor: "pointer",
                  flexShrink: 0,
                }}
              >
                <View
                  style={{
                    width: toggleKnobSize,
                    height: toggleKnobSize,
                    borderRadius: radius.pill,
                    backgroundColor: c().canvas,
                  }}
                />
              </View>
              <View
                testID={`next-plugin-env-remove:${props.server}:${d().id}`}
                role="button"
                focusable
                accessibilityLabel={uiText("envRemove")}
                onPress={() => {
                  dirty.set(true);
                  note.set("");
                  drafts.update((all) => all.filter((o) => o.id !== d().id));
                }}
                hoverStyle={{ backgroundColor: c().redFill }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  paddingVertical: space[2],
                  paddingHorizontal: space[8],
                  borderRadius: radius.md,
                  cursor: "pointer",
                  flexShrink: 0,
                }}
              >
                <NextText variant="caption" tone="red">
                  {uiText("envRemove")}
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
      <If when={note()}>
        <NextText variant="caption" tone="green">
          {note()}
        </NextText>
      </If>

      <View style={{ ...row, justifyContent: "space-between", gap: space[8] }}>
        <View
          testID={`next-plugin-env-add:${props.server}`}
          role="button"
          focusable
          accessibilityLabel={uiText("envAdd")}
          onPress={() => {
            dirty.set(true);
            note.set("");
            drafts.update((all) => [
              ...all,
              { id: next++, name: "", value: "", secret: false, saved: false },
            ]);
          }}
          hoverStyle={{ backgroundColor: c().selected }}
          focusVisibleStyle={focusRing(c())}
          style={{
            ...row,
            gap: space[4],
            paddingVertical: space[2],
            paddingHorizontal: space[8],
            borderRadius: radius.md,
            cursor: "pointer",
          }}
        >
          <NextText variant="caption" weight={weight.medium} tone="mutedInk">
            {`+ ${uiText("envAdd")}`}
          </NextText>
        </View>
        <View
          testID={`next-plugin-env-save:${props.server}`}
          role="button"
          focusable
          accessibilityLabel={uiText("envSave")}
          onPress={() => void save()}
          hoverStyle={{ opacity: opacity.muted }}
          focusVisibleStyle={focusRing(c())}
          style={{
            paddingVertical: space[2],
            paddingHorizontal: space[8],
            borderRadius: radius.md,
            backgroundColor: c().button,
            opacity: saving() ? opacity.disabled : 1,
            cursor: "pointer",
          }}
        >
          <NextText variant="caption" tone="buttonInk" weight={weight.strong}>
            {uiText("envSave")}
          </NextText>
        </View>
      </View>
    </View>
  );
}
