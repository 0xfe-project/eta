import type { JSX, ViewStyle } from "nsh";
import type { LoadState } from "../../services/load-status";
import type { EmptyStatus } from "../../shared/pending";
import type { KubaiIconName } from "./kubai-icon";
import {
  cleanup,
  computed,
  createMotion,
  effect,
  reduceMotion,
  View,
} from "nsh";
import { uiText } from "../../i18n";
import { motion } from "../../shared/motion";
import {
  colors,
  focusRing,
  nextElevation,
  nextShadowFor,
  row,
} from "../../shared/theme";
import {
  control,
  icon,
  opacity,
  radius,
  space,
  weight,
} from "../../shared/tokens";
import { KubaiIcon } from "./kubai-icon";
import { NextText } from "./text";

type NextEmptySize = "page" | "card" | "row" | "menu";

interface NextEmptyAction {
  label: string;
  icon?: KubaiIconName;
  onPress: () => void;
  testID?: string;
}

interface NextEmptyContent {
  icon?: KubaiIconName;
  title: string;
  description?: string;
  actions?: readonly NextEmptyAction[];
}

interface NextEmptyFailure {
  title?: string;
  description?: string;
  retry?: () => void;
  retryTestID?: string;
  retrying?: boolean;
  tone?: "danger" | "quiet";
  actions?: readonly NextEmptyAction[];
}

interface NextEmptyStateProps {
  size?: NextEmptySize;
  /** Optional `useLoadState` handle; provides `status`, `why()`, `retry()`, and `retrying()`. */
  load?: LoadState;
  /** Overrides `load.shown()` when provided (for example, `"empty"` when a local filter matches nothing). */
  status?: EmptyStatus;
  /** Skeleton or loading text shown while `status === "loading"`. */
  loading: JSX.Element | string | null;
  /** Error details shown when `status === "error"`. Falls back to `props.load` when omitted. */
  error?: NextEmptyFailure | null;
  /** Content shown when `status === "empty"`. */
  empty: NextEmptyContent;
  /** Politely announce empty search/filter results to screen readers. */
  announce?: boolean;
  width?: keyof typeof emptyWidth;
  testID?: string;
  style?: ViewStyle;
}

const emptyWidth = { narrow: 320, wide: 448 } as const;

function frameStyle(size: NextEmptySize): ViewStyle {
  switch (size) {
    case "page":
      return {
        alignItems: "center",
        justifyContent: "center",
        flexGrow: 1,
        gap: space[8],
        paddingHorizontal: space[24],
        paddingVertical: space[32],
      };
    case "card":
      return {
        ...row,
        gap: space[12],
        padding: space[12],
        borderRadius: radius.lg,
      };
    case "row":
      return {
        ...row,
        gap: space[8],
        paddingHorizontal: space[8],
        paddingVertical: space[8],
      };
    case "menu":
      return { paddingHorizontal: space[8], paddingVertical: space[8] };
  }
}

function defaultFailureTitle(load: LoadState | undefined): string {
  switch (load?.failure()) {
    case "missing":
      return uiText("loadFailedMissing");
    case "unsupported":
      return uiText("loadFailedUnsupported");
    case "offline":
      return uiText("problemOffline");
    default:
      return uiText("problemTimeout");
  }
}

function SpinningRefresh() {
  const spin = createMotion();
  effect(() => {
    if (reduceMotion()) {
      spin.stop();
      spin.reset();
      return;
    }
    void spin.play({
      keyframes: { rotate: [0, 360] },
      duration: motion.spin,
      easing: "linear",
      iterations: "infinite",
    });
  });
  cleanup(() => spin.stop());
  return (
    <View style={{ transform: spin.transform }}>
      <KubaiIcon name="refresh" sm tone="muted" />
    </View>
  );
}

function ActionPill(props: {
  action: NextEmptyAction;
  primary: boolean;
  spinning: boolean;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const shadow = () => nextShadowFor(c());

  return (
    <View
      testID={props.action.testID}
      role="button"
      accessibilityLabel={props.action.label}
      accessibilityState={{
        busy: props.spinning,
        disabled: props.spinning,
      }}
      onPress={props.spinning ? undefined : props.action.onPress}
      hoverStyle={
        props.spinning
          ? undefined
          : props.primary
            ? { opacity: opacity.hover }
            : { backgroundColor: el().cardHover }
      }
      activeStyle={
        props.spinning
          ? undefined
          : props.primary
            ? { opacity: opacity.muted }
            : { backgroundColor: el().cardHover, opacity: opacity.hover }
      }
      focusVisibleStyle={focusRing(c())}
      style={{
        ...row,
        gap: space[4],
        height: control.md,
        paddingHorizontal: space[12],
        borderRadius: radius.md,
        ...(props.spinning
          ? { backgroundColor: c().selected }
          : props.primary
            ? {
                backgroundColor: c().button,
                boxShadow: [...shadow().primary],
              }
            : el().cardStyle),
        opacity: props.spinning ? opacity.disabled : 1,
        cursor: props.spinning ? "default" : "pointer",
      }}
    >
      <If
        when={props.spinning}
        else={
          <If when={props.action.icon}>
            {(name) => (
              <KubaiIcon
                name={name()}
                sm
                tone={props.primary ? "buttonInk" : "mutedInk"}
              />
            )}
          </If>
        }
      >
        <SpinningRefresh />
      </If>
      <NextText
        variant="small"
        weight={weight.medium}
        tone={props.spinning ? "muted" : props.primary ? "buttonInk" : "ink"}
      >
        {props.action.label}
      </NextText>
    </View>
  );
}

function StateBody(props: {
  size: NextEmptySize;
  content: NextEmptyContent;
  tone?: "danger" | "quiet";
  spinning?: boolean;
  announce?: boolean;
  width?: keyof typeof emptyWidth;
  testID?: string;
  style?: ViewStyle;
}) {
  const c = colors();
  const large = () => props.size === "page" || props.size === "card";
  const surface = () =>
    props.size === "card" ? nextElevation(c()).surfaceStyle : {};

  return (
    <View
      testID={props.testID}
      accessibilityLiveRegion={props.announce ? "polite" : undefined}
      style={{
        ...frameStyle(props.size),
        ...surface(),
        ...props.style,
      }}
    >
      <If when={large() ? props.content.icon : undefined}>
        {(name) => (
          <If
            when={props.size === "card"}
            else={
              <View style={{ marginBottom: space[4] }}>
                <KubaiIcon
                  name={name()}
                  size={icon.xl}
                  tone={props.tone === "danger" ? "red" : "muted"}
                />
              </View>
            }
          >
            <View
              style={{
                width: space[40],
                height: space[40],
                flexShrink: 0,
                borderRadius: radius.md,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: c().selected,
              }}
            >
              <KubaiIcon
                name={name()}
                size={icon.lg}
                tone={props.tone === "danger" ? "red" : "muted"}
              />
            </View>
          </If>
        )}
      </If>

      <If
        when={props.size === "page"}
        else={
          <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
            <NextText
              variant="small"
              tone={props.size === "card" ? "ink" : "muted"}
              weight={props.size === "card" ? weight.medium : weight.regular}
            >
              {props.content.title}
            </NextText>
            <If when={props.size === "card" && props.content.description}>
              <NextText variant="small" tone="muted">
                {props.content.description}
              </NextText>
            </If>
          </View>
        }
      >
        <NextText
          variant="body"
          weight={weight.strong}
          style={{ textAlign: "center" }}
        >
          {props.content.title}
        </NextText>
        <If when={props.content.description}>
          <NextText
            variant="small"
            tone="muted"
            style={{
              maxWidth: emptyWidth[props.width ?? "wide"],
              textAlign: "center",
            }}
          >
            {props.content.description}
          </NextText>
        </If>
      </If>

      <If when={props.size !== "menu" && props.content.actions?.length}>
        <View
          style={{
            ...row,
            gap: space[8],
            flexShrink: 0,
            marginTop: props.size === "page" ? space[8] : 0,
          }}
        >
          <Each of={(props.content.actions ?? []).slice(0, 2)}>
            {(action, index) => (
              <ActionPill
                action={action()}
                primary={props.size === "page" && index() === 0}
                spinning={
                  props.spinning === true &&
                  index() === 0 &&
                  action().icon === "refresh"
                }
              />
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}

/**
 * Unified Next UI Loading / Empty / Error state primitive.
 *
 * Reads `loading` once via `computed` so skeleton timers (`NextRevealed`) are not reset on reactive
 * updates. When `load` is supplied, automatically wires `load.shown()`, `load.why()`,
 * `load.retry()`, and `load.retrying()`.
 */
export function NextEmptyState(props: NextEmptyStateProps) {
  const size = () => props.size ?? "page";
  const status = computed<EmptyStatus>(
    () => props.status ?? props.load?.shown() ?? "empty",
  );
  // Build once per "loading" visit so NextRevealed timers stay stable while loading,
  // shimmer cleanups run on exit, and error -> retry -> loading mounts a fresh node.
  const loadingEl = computed(() =>
    status() === "loading" ? props.loading : null,
  );

  const resolvedError = (): NextEmptyFailure | null => {
    if (props.error === null) return null;
    if (props.error) {
      return {
        ...props.error,
        title: props.error.title ?? defaultFailureTitle(props.load),
        description: props.error.description ?? props.load?.why(),
        retry:
          props.error.retry ??
          (props.load ? () => props.load!.retry() : undefined),
        retrying: props.error.retrying ?? props.load?.retrying(),
        tone:
          props.error.tone ??
          (props.load?.failure() === "missing" ||
          props.load?.failure() === "unsupported"
            ? "quiet"
            : "danger"),
      };
    }
    if (!props.load) return null;
    const f = props.load.failure();
    return {
      title: defaultFailureTitle(props.load),
      description: props.load.why(),
      retry: () => props.load!.retry(),
      retrying: props.load.retrying(),
      tone: f === "missing" || f === "unsupported" ? "quiet" : "danger",
    };
  };

  const waiting = () => status() === "loading" && loadingEl() !== null;
  const failed = () => status() === "error" && resolvedError() !== null;

  const failureContent = (): NextEmptyContent => {
    const err = resolvedError()!;
    const retryAction: NextEmptyAction | undefined = err.retry
      ? {
          label: err.retrying ? uiText("retrying") : uiText("retry"),
          icon: "refresh",
          onPress: err.retry,
          testID:
            err.retryTestID ??
            (props.testID ? `${props.testID}-retry` : undefined),
        }
      : undefined;
    const own = err.actions ?? [];
    const actions = (retryAction ? [retryAction, ...own] : own).slice(0, 2);
    return {
      icon: "warning",
      title: err.title ?? defaultFailureTitle(props.load),
      description: err.description,
      actions: actions.length ? actions : undefined,
    };
  };

  return (
    <If
      when={waiting()}
      else={
        <If
          when={failed()}
          else={
            <StateBody
              size={size()}
              content={props.empty}
              announce={props.announce}
              width={props.width}
              testID={props.testID}
              style={props.style}
            />
          }
        >
          <StateBody
            size={size()}
            content={failureContent()}
            tone={resolvedError()?.tone ?? "danger"}
            spinning={resolvedError()?.retrying}
            width={props.width}
            testID={props.testID}
            style={props.style}
          />
        </If>
      }
    >
      <If
        when={typeof loadingEl() === "string"}
        else={loadingEl() as JSX.Element}
      >
        <View
          role="progressbar"
          accessibilityLabel={loadingEl() as string}
          style={{ ...frameStyle(size()), ...props.style }}
        >
          <NextText variant="small" tone="muted">
            {loadingEl() as string}
          </NextText>
        </View>
      </If>
    </If>
  );
}
