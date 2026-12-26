import type { WebViewRef } from "nsh";
import type { WidgetSpec } from "../../../shared/widget/widget-core";
import { cleanup, colorScheme, effect, signal, View, WebView } from "nsh";
import { uiText } from "../../../i18n";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  monoFontFamily,
  nextElevation,
  nextSansFont,
  row,
} from "../../../shared/theme";
import { border, control, radius, space, weight } from "../../../shared/tokens";
import {
  appFontBytes,
  WIDGET_APP_FONT,
  WIDGET_MAX_DRAFT,
  WIDGET_MAX_HEIGHT,
  WIDGET_MAX_MESSAGE,
  WIDGET_MIN_HEIGHT,
  WIDGET_STARTUP_TIMEOUT,
  WIDGET_STREAM_INTERVAL,
  widgetThemeColors,
} from "../../../shared/widget/widget-core";
import { widgetDocument } from "../../../shared/widget/widget-document";
import { KubaiIcon, NextCardSkeleton, NextText } from "../../ui";

/**
 * Sandboxed HTML/SVG interactive widget card rendered inline inside `NextMessageStream`
 * for `show_html` (and legacy `show_widget`) tool calls, hydrated with Next UI palette variables,
 * shipped fonts, and click-gated `window.sendPrompt` drafting back into `NextComposer`.
 */
export function NextWidgetCard(props: {
  value: WidgetSpec;
  onDraft?: (text: string) => void;
}) {
  const c = colors();
  const fonts = Fonts();
  const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  const html = widgetDocument(token);
  const ready = signal(false);
  const height = signal(0);
  const problem = signal(false);
  const attempt = signal(0);
  let frame: WebViewRef | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let startup: ReturnType<typeof setTimeout> | undefined;
  let sent: { code: string; final: boolean } | undefined;
  let themeSent: string | undefined;
  let disposed = false;

  function armTimeout() {
    clearTimeout(startup);
    startup = setTimeout(() => {
      if (!ready()) problem.set(true);
    }, WIDGET_STARTUP_TIMEOUT);
  }
  armTimeout();
  cleanup(() => {
    disposed = true;
    clearTimeout(startup);
    clearTimeout(timer);
  });

  function retryWidget() {
    problem.set(false);
    ready.set(false);
    height.set(0);
    sent = undefined;
    themeSent = undefined;
    attempt.update((n) => n + 1);
    armTimeout();
  }

  function post(message: object) {
    frame?.postMessage(JSON.stringify({ token, message }));
  }

  function draw() {
    const { code, streaming } = props.value;
    const final = !streaming;
    if (sent?.code === code && sent.final === final) return;
    sent = { code, final };
    post({ kind: "content", html: code, final });
  }

  effect(() => {
    if (!ready()) return;
    const theme = c();
    const sans = fontFamily(fonts().interface, nextSansFont);
    const mono = monoFontFamily(fonts());
    const themeKey = JSON.stringify([theme, sans, mono]);
    if (themeKey !== themeSent) {
      themeSent = themeKey;
      post({
        kind: "theme",
        mode: colorScheme(),
        colors: widgetThemeColors(theme, sans, mono),
      });
    }
    const { code, streaming } = props.value;
    if (!code) return;
    if (!streaming) {
      clearTimeout(timer);
      timer = undefined;
      draw();
    } else if (timer === undefined) {
      timer = setTimeout(() => {
        timer = undefined;
        draw();
      }, WIDGET_STREAM_INTERVAL);
    }
  });

  function receive({ data }: { data: string }) {
    if (disposed || data.length > WIDGET_MAX_MESSAGE) return;
    let result: unknown;
    try {
      result = JSON.parse(data);
    } catch {
      return;
    }
    const message = result as {
      token?: unknown;
      kind?: unknown;
      height?: unknown;
      text?: unknown;
    } | null;
    if (message?.token !== token) return;
    if (message.kind === "ready") {
      clearTimeout(startup);
      problem.set(false);
      ready.set(true);
      import("../../../shared/widget/widget-faces").then(
        ({ appFaces }) => {
          for (const { weight: fontWeight, file } of appFaces) {
            appFontBytes(file).then(
              (fontData) => {
                if (!disposed) {
                  post({
                    kind: "font",
                    family: WIDGET_APP_FONT,
                    weight: fontWeight,
                    data: fontData,
                  });
                }
              },
              (error: unknown) => console.error("eta widget: font", error),
            );
          }
        },
        (error: unknown) => console.error("eta widget: font", error),
      );
    } else if (
      message.kind === "height" &&
      typeof message.height === "number" &&
      Number.isFinite(message.height)
    ) {
      height.set(Math.max(0, Math.ceil(message.height)));
    } else if (
      message.kind === "draft" &&
      typeof message.text === "string" &&
      message.text.length <= WIDGET_MAX_DRAFT
    ) {
      const text = message.text.trim();
      if (text) props.onDraft?.(text);
    }
  }

  return (
    <View
      testID={`next-widget-card-${props.value.id}`}
      style={{
        alignSelf: "stretch",
        minWidth: 0,
        gap: space[4],
        borderRadius: radius.md,
        ...nextElevation(c()).surfaceStyle,
        overflow: "hidden",
      }}
    >
      <If when={problem()}>
        <View
          style={{
            ...row,
            justifyContent: "space-between",
            gap: space[8],
            padding: space[12],
          }}
        >
          <NextText variant="small" tone="muted" style={{ flex: 1 }}>
            {uiText("unavailable", { title: props.value.title })}
          </NextText>
          <View
            testID={`next-widget-retry-${props.value.id}`}
            role="button"
            accessibilityLabel={uiText("retry")}
            onPress={retryWidget}
            hoverStyle={{ backgroundColor: c().selected }}
            focusVisibleStyle={focusRing(c())}
            style={{
              height: control.sm,
              paddingHorizontal: space[12],
              borderRadius: radius.sm,
              ...nextElevation(c()).cardStyle,
              ...row,
              gap: space[4],
              cursor: "pointer",
            }}
          >
            <KubaiIcon name="refresh" sm tone="blue" />
            <NextText variant="caption" tone="ink" weight={weight.medium}>
              {uiText("retry")}
            </NextText>
          </View>
        </View>
      </If>
      <If when={!problem() && !height()}>
        <View style={{ minHeight: WIDGET_MIN_HEIGHT }}>
          <View
            role="progressbar"
            accessibilityLabel={uiText("drawing", { title: props.value.title })}
            accessibilityState={{ busy: true }}
          >
            <NextCardSkeleton
              label={uiText("drawing", { title: props.value.title })}
              count={1}
              style={{ height: WIDGET_MIN_HEIGHT }}
            />
          </View>
        </View>
      </If>
      <If when={!problem()}>
        <Each of={[attempt()]} key={(n) => String(n)}>
          {() => (
            <WebView
              accessibilityLabel={props.value.title}
              html={html}
              incognito
              scrollable={height() > WIDGET_MAX_HEIGHT}
              style={{
                alignSelf: "stretch",
                height: Math.min(
                  WIDGET_MAX_HEIGHT,
                  Math.max(border.hair, height()),
                ),
              }}
              ref={(node) => {
                frame = node;
              }}
              onMessage={receive}
              onError={() => problem.set(true)}
            />
          )}
        </Each>
      </If>
    </View>
  );
}
