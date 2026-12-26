import type { WebViewRef } from "nsh";
import { cleanup, colorScheme, effect, signal, View, WebView } from "nsh";
import {
  Button,
  colors,
  fontFamily,
  Fonts,
  Label,
  monoFontFamily,
  Revealed,
  row,
  SkeletonBar,
} from "../../../components";
import { space } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import {
  appFontBytes,
  WIDGET_APP_FONT,
  WIDGET_MAX_DRAFT,
  WIDGET_MAX_HEIGHT,
  WIDGET_MAX_MESSAGE,
  WIDGET_MIN_HEIGHT,
  WIDGET_STARTUP_TIMEOUT,
  WIDGET_STREAM_INTERVAL,
  widgetFrom,
  widgetThemeColors,
} from "../../../shared/widget/widget-core";
import { widgetDocument } from "../../../shared/widget/widget-document";

export { widgetFrom };

export function Widget(props: {
  value: NonNullable<ReturnType<typeof widgetFrom>>;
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
    const sans = fontFamily(fonts().interface);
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
          for (const { weight, file } of appFaces)
            appFontBytes(file).then(
              (data) => {
                if (!disposed)
                  post({
                    kind: "font",
                    family: WIDGET_APP_FONT,
                    weight,
                    data,
                  });
              },
              (error: unknown) => console.error("eta widget: font", error),
            );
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
    <View style={{ alignSelf: "stretch", minWidth: 0, gap: space[4] }}>
      <If when={problem()}>
        <View
          style={{
            ...row,
            justifyContent: "space-between",
            gap: space[8],
            padding: space[12],
            borderWidth: 1,
            borderColor: c().border,
            backgroundColor: c().surface,
          }}
        >
          <Label variant="small" tone="muted" style={{ flex: 1 }}>
            {uiText("unavailable", { title: props.value.title })}
          </Label>
          <Button
            label={uiText("retry")}
            icon="refresh"
            onPress={retryWidget}
          />
        </View>
      </If>
      <If when={!problem() && !height()}>
        <View style={{ minHeight: WIDGET_MIN_HEIGHT }}>
          <Revealed>
            <View
              role="progressbar"
              accessibilityLabel={uiText("drawing", {
                title: props.value.title,
              })}
              accessibilityState={{ busy: true }}
            >
              <SkeletonBar width="100%" height={WIDGET_MIN_HEIGHT} />
            </View>
          </Revealed>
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
                height: Math.min(WIDGET_MAX_HEIGHT, Math.max(1, height())),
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
