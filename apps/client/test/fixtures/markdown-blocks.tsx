import { mount, Scroll, signal, Text, View } from "nsh";
import { chatText } from "../../src/components/eta-editor";
import { NextMarkdown } from "../../src/next/ui";
import { Palette, palette, Screen } from "../../src/shared/theme";

const FULL_MARKDOWN = `Here is the rollout summary.

\`\`\`metrics columns=3 title="Release KPIs"
[
  { "label": "P95 Latency", "value": "142 ms", "delta": "-18%", "tone": "positive", "detail": "Down from 173 ms", "prompt": "Break down the P95 latency improvement by endpoint" },
  { "label": "Error Rate", "value": "0.12%", "delta": "+0.03%", "tone": "warning", "detail": "Retry spikes on eu-west" },
  { "label": "Throughput", "value": "4,280 rps", "delta": "+11%", "tone": "info", "detail": "Peak load window" }
]
\`\`\`

\`\`\`plot type="bar" title="Latency by Day" unit="ms"
[{"day":"Mon","api":120,"worker":45},{"day":"Tue","api":98,"worker":39},{"day":"Wed","api":112,"worker":51}]
\`\`\`

\`\`\`diff path="apps/client/src/app.ts"
--- a/apps/client/src/app.ts
+++ b/apps/client/src/app.ts
@@ -1,5 +1,6 @@
 const a = 1;
 const b = 2;
-const mode = "legacy";
+const mode = "native";
+const plots = true;
 export { a, b, mode };
\`\`\`

:::tabs
:::tab[Overview]
Summary paragraph inside **Overview**.
:::
:::tab[Diff]
\`\`\`diff path="apps/client/src/nested.ts"
@@ -1,3 +1,3 @@
 const flag = true;
-const skin = "boxed";
+const skin = "frameless";
 export { flag, skin };
\`\`\`
:::
:::tab[Chart]
\`\`\`plot type="line" title="Nested Trend" unit="ms"
day,p50,p95
Mon,40,120
Tue,35,98
\`\`\`
:::
:::tab[Metrics]
\`\`\`metrics columns=2
[{"label":"Nested KPI","value":"99.9%","delta":"+0.2%","tone":"positive"}]
\`\`\`
:::
:::tab[Table]
| Service | Status |
| --- | --- |
| API | Healthy |
| Worker | Healthy |
:::
:::`;

const MULTI_DIFF = `\`\`\`diff
diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,2 +1,2 @@
-const a = 1;
+const a = 2;
 export { a };
diff --git a/src/b.ts b/src/b.ts
--- a/src/b.ts
+++ b/src/b.ts
@@ -10,2 +10,3 @@
 const b = 1;
+const extra = 2;
 export { b };
\`\`\``;

const STREAM_INIT = `:::tabs
:::tab[Overview]
Initial overview line.
:::
:::tab[Details]
First detail line.`;

const STREAM_MORE = `:::tabs
:::tab[Overview]
Initial overview line.
:::
:::tab[Details]
First detail line.
Second detail line streamed later.
:::
:::

Trailing prose streamed after tabs.

\`\`\`metrics title="Streaming Metrics"
[{"label":"Latency","value":"92 ms","tone":"positive"},{"label":"Errors"`;

const STREAM_UNCLOSED_PLOT = `\`\`\`plot type="bar" title="Pending Chart"
[{"day":"Mon","api":10`;

const STREAM_UNCLOSED_DIFF = `\`\`\`diff path="src/pending.ts"
--- a/src/pending.ts
+++ b/src/pending.ts`;

function Fixture() {
  const mode = signal<
    "full" | "multi-diff" | "stream" | "unclosed-plot" | "unclosed-diff"
  >("full");
  const drafted = signal("");
  const ui = signal<"both" | "next" | "legacy">("both");
  const currentText = () =>
    mode() === "full"
      ? FULL_MARKDOWN
      : mode() === "multi-diff"
        ? MULTI_DIFF
        : mode() === "stream"
          ? STREAM_INIT
          : mode() === "unclosed-plot"
            ? STREAM_UNCLOSED_PLOT
            : STREAM_UNCLOSED_DIFF;
  const streamText = signal(STREAM_INIT);
  const shownText = () => (mode() === "stream" ? streamText() : currentText());

  return (
    <Palette.Provider value={() => palette("light")}>
      <Screen.Provider value={() => "desktop"}>
        <View style={{ flex: 1, padding: 16, gap: 12 }}>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <View
              testID="fixture-mode-full"
              role="button"
              onPress={() => mode.set("full")}
            >
              <Text>Full</Text>
            </View>
            <View
              testID="fixture-mode-multi-diff"
              role="button"
              onPress={() => mode.set("multi-diff")}
            >
              <Text>MultiDiff</Text>
            </View>
            <View
              testID="fixture-mode-stream"
              role="button"
              onPress={() => {
                streamText.set(STREAM_INIT);
                mode.set("stream");
              }}
            >
              <Text>Stream</Text>
            </View>
            <View
              testID="fixture-stream-append"
              role="button"
              onPress={() => streamText.set(STREAM_MORE)}
            >
              <Text>Append</Text>
            </View>
            <View
              testID="fixture-mode-unclosed-plot"
              role="button"
              onPress={() => mode.set("unclosed-plot")}
            >
              <Text>UnclosedPlot</Text>
            </View>
            <View
              testID="fixture-mode-unclosed-diff"
              role="button"
              onPress={() => mode.set("unclosed-diff")}
            >
              <Text>UnclosedDiff</Text>
            </View>
            <View
              testID="fixture-ui-next"
              role="button"
              onPress={() => ui.set("next")}
            >
              <Text>NextOnly</Text>
            </View>
            <View
              testID="fixture-ui-legacy"
              role="button"
              onPress={() => ui.set("legacy")}
            >
              <Text>LegacyOnly</Text>
            </View>
          </View>
          <Text testID="fixture-drafted">{`drafted:${drafted()}`}</Text>
          <Scroll style={{ flex: 1 }}>
            <View style={{ gap: 24 }}>
              <If when={ui() === "both" || ui() === "next"}>
                <View testID="fixture-next-root">
                  <NextMarkdown
                    text={{ text: shownText() }}
                    streaming={mode() !== "full"}
                    onDraft={(text) => drafted.set(text)}
                  />
                </View>
              </If>
              <If when={ui() === "both" || ui() === "legacy"}>
                <View testID="fixture-legacy-root">
                  <chatText.View
                    text={{ text: shownText() }}
                    streaming={mode() !== "full"}
                    onDraft={(text) => drafted.set(text)}
                  />
                </View>
              </If>
            </View>
          </Scroll>
        </View>
      </Screen.Provider>
    </Palette.Provider>
  );
}

mount(Fixture);
