import type {
  BundlePart,
  BundleRedaction,
  BundleSession,
} from "@eta/client-contracts";
import { BUNDLE_REDACTIONS, DEFAULT_BUNDLE_PARTS } from "@eta/client-contracts";
import { effect, signal, View } from "nsh";
import { colors, grow, Label, row, SmoothScroll } from "../../../components";
import { icon, opacity, space, weight } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import {
  Button,
  CheckControl,
  dialogWidth,
  Modal,
  Segmented,
} from "../../../ui";
import { formatFileSize } from "../../chat/files/format";
import { createReading } from "./feed";
import { when } from "./format";

type MessageKey = Parameters<typeof uiText>[0];

const DAY_MS = 24 * 60 * 60 * 1000;
const RANGES = ["1", "3", "14"] as const;
type Range = (typeof RANGES)[number];
/** As much of a bundle as the preview draws; the rest is in the file. */
const PREVIEW_CHARS = 200_000;
const dialogMaxHeight = "85%";
const phoneSheetHeight = "90%";

export interface Bundle {
  name: string;
  text: string;
}

/** The parts that hold nothing that was said, in the order they are listed. */
const PARTS: readonly {
  part: BundlePart;
  name: MessageKey;
  detail: MessageKey;
}[] = [
  { part: "system", name: "bundleSystem", detail: "bundleSystemDetail" },
  { part: "log", name: "bundleLog", detail: "bundleLogDetail" },
  { part: "runs", name: "bundleRuns", detail: "bundleRunsDetail" },
  { part: "database", name: "bundleDatabase", detail: "bundleDatabaseDetail" },
  {
    part: "crashReports",
    name: "bundleCrashReports",
    detail: "bundleCrashReportsDetail",
  },
  {
    part: "sessionIds",
    name: "bundleSessionIds",
    detail: "bundleSessionIdsDetail",
  },
];

/** One thing to put in the bundle, with what it holds under its name. */
function BundleOption(props: {
  label: string;
  detail?: string;
  checked: boolean;
  indeterminate?: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <CheckControl
      label={props.label}
      checked={props.checked}
      indeterminate={props.indeterminate}
      disabled={props.disabled}
      onChange={props.onChange}
      size={icon.md}
      markSize={icon.sm}
      style={{
        ...row,
        alignItems: "flex-start",
        gap: space[8],
        paddingVertical: space[8],
        opacity: props.disabled ? opacity.muted : 1,
        cursor: props.disabled ? "default" : "pointer",
      }}
    >
      <View style={{ ...grow, gap: space[2] }}>
        <Label>{props.label}</Label>
        <If when={props.detail}>
          <Label variant="small" tone="muted">
            {props.detail}
          </Label>
        </If>
      </View>
    </CheckControl>
  );
}

/** Picks what a diagnostics bundle holds, shows it, and hands it on to be saved. */
export function BundleDialog(props: {
  phone: boolean;
  onSave: (bundle: Bundle) => void;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const opened = Date.now();
  const range = signal<Range>("3");
  const parts = signal<ReadonlySet<BundlePart>>(new Set(DEFAULT_BUNDLE_PARTS));
  const sessions = signal<ReadonlySet<string>>(new Set());
  const listOpen = signal(false);
  const redactions = signal<ReadonlySet<BundleRedaction>>(
    new Set(BUNDLE_REDACTIONS),
  );
  const previewing = signal(false);
  const since = () => opened - Number(range()) * DAY_MS;
  const ran = createReading({
    key: () => range(),
    moved: () => undefined,
    read: () =>
      host.call<BundleSession[]>("diagnostics", "bundleSessions", {
        since: since(),
      }),
  });
  const listed = () => ran.value() ?? [];
  // A session that leaves the time range loses its tick, so widening the range again adds none.
  effect(() => {
    const value = ran.value();
    if (value === undefined) return;
    const ids = new Set(value.map((item) => item.sessionId));
    sessions.update((set) =>
      [...set].every((id) => ids.has(id))
        ? set
        : new Set([...set].filter((id) => ids.has(id))),
    );
  });
  /** The ticked sessions, in the list's order. */
  const picked = () =>
    listed().filter((item) => sessions().has(item.sessionId));
  const bytesOf = (items: readonly BundleSession[]) =>
    formatFileSize(items.reduce((total, item) => total + item.bytes, 0));
  const tally = () => {
    const count = listed().length;
    if (picked().length > 0)
      return uiText("bundleSessionsPicked", {
        picked: picked().length,
        count,
        size: bytesOf(picked()),
      });
    return uiText(count === 1 ? "bundleOneSession" : "bundleSessionCount", {
      count,
      size: bytesOf(listed()),
    });
  };
  const choice = () => ({
    parts: [...parts()],
    since: since(),
    sessions: picked().map((item) => item.sessionId),
    redactions: [...redactions()],
  });
  // While the user picks, the host says only the size; the text is asked for to be shown or saved.
  const size = createReading({
    key: () => JSON.stringify(choice()),
    moved: () => undefined,
    read: () =>
      host.call<{ bytes: number }>("diagnostics", "bundleSize", choice()),
  });
  /** The text shown, which is the text saved while it is shown. */
  const shown = signal<Bundle | undefined>(undefined);
  const busy = signal(false);
  const failed = signal<unknown>(undefined);
  const made = async (): Promise<Bundle | undefined> => {
    busy.set(true);
    failed.set(undefined);
    try {
      return await host.call<Bundle>("diagnostics", "bundle", choice());
    } catch (error) {
      failed.set(error);
      return undefined;
    } finally {
      busy.set(false);
    }
  };
  const problem = () => failed() ?? size.problem();
  const toggle = <T,>(set: ReadonlySet<T>, item: T, on: boolean) => {
    const next = new Set(set);
    if (on) next.add(item);
    else next.delete(item);
    return next;
  };

  const heading = (text: string) => (
    <Label
      variant="small"
      tone="muted"
      weight={weight.strong}
      style={{ paddingTop: space[12], paddingBottom: space[2] }}
    >
      {text}
    </Label>
  );

  const choosing = () => (
    <>
      <Segmented<Range>
        options={RANGES.map((value) => ({
          value,
          label: uiText(value === "1" ? "bundleDay" : "bundleDays", {
            count: value,
          }),
        }))}
        value={range()}
        onChange={(next) => range.set(next)}
      />
      {heading(uiText("bundleWithoutContent"))}
      <Each of={PARTS} key={(item) => item.part}>
        {(item) => (
          <BundleOption
            label={uiText(item().name)}
            detail={uiText(item().detail)}
            checked={parts().has(item().part)}
            onChange={(on) =>
              parts.update((set) => toggle(set, item().part, on))
            }
          />
        )}
      </Each>
      {heading(uiText("bundleContent"))}
      <BundleOption
        label={uiText("bundleTitles")}
        detail={uiText("bundleTitlesDetail")}
        checked={parts().has("titles")}
        onChange={(on) => parts.update((set) => toggle(set, "titles", on))}
      />
      <View style={{ ...row, alignItems: "flex-start", gap: space[8] }}>
        <View style={grow}>
          <BundleOption
            label={uiText("bundleTrajectories")}
            detail={uiText("bundleTrajectoriesDetail")}
            checked={picked().length > 0 && picked().length === listed().length}
            indeterminate={
              picked().length > 0 && picked().length < listed().length
            }
            disabled={listed().length === 0}
            // Any session ticked: a press clears them, so one press never adds
            // conversations the user did not look at. None ticked: it ticks all.
            onChange={() =>
              sessions.set(
                new Set(
                  picked().length > 0
                    ? []
                    : listed().map((item) => item.sessionId),
                ),
              )
            }
          />
        </View>
        <If
          when={listed().length > 0}
          else={
            <Label
              variant="small"
              tone="muted"
              style={{ paddingTop: space[8] }}
            >
              {ran.value() === undefined
                ? uiText("loadingEllipsis")
                : uiText("bundleNoSessions")}
            </Label>
          }
        >
          <Button
            label={tally()}
            accessibilityLabel={uiText(
              listOpen() ? "bundleHideSessions" : "bundleShowSessions",
            )}
            end={listOpen() ? "down" : "right"}
            tone="ghost"
            labelTone="muted"
            hoverTone="ink"
            expanded={listOpen()}
            style={{ marginTop: space[4] }}
            onPress={() => listOpen.update((open) => !open)}
          />
        </If>
      </View>
      <If when={listOpen() && listed().length > 0}>
        <View style={{ paddingLeft: icon.md + space[8] }}>
          <Each of={listed()} key={(item) => item.sessionId}>
            {(item) => (
              <BundleOption
                label={item().title ?? item().sessionId}
                detail={`${when(item().lastRunAt)} · ${formatFileSize(item().bytes)}`}
                checked={sessions().has(item().sessionId)}
                onChange={(on) =>
                  sessions.update((set) => toggle(set, item().sessionId, on))
                }
              />
            )}
          </Each>
        </View>
      </If>
      {heading(uiText("bundleRedactions"))}
      <BundleOption
        label={uiText("bundleRedactCredentials")}
        detail={uiText("bundleRedactCredentialsDetail")}
        checked={redactions().has("credentials")}
        onChange={(on) =>
          redactions.update((set) => toggle(set, "credentials", on))
        }
      />
      <If when={picked().length > 0 && !redactions().has("credentials")}>
        <Label
          variant="small"
          tone="red"
          style={{ paddingLeft: icon.md + space[8] }}
        >
          {uiText("bundleCredentialsKept")}
        </Label>
      </If>
      <BundleOption
        label={uiText("bundleRedactHome")}
        detail={uiText("bundleRedactHomeDetail")}
        checked={redactions().has("home")}
        onChange={(on) => redactions.update((set) => toggle(set, "home", on))}
      />
    </>
  );

  const preview = () => {
    const text = shown()?.text ?? "";
    return (
      <>
        <Label variant="small" mono style={{ userSelect: "text" }}>
          {text.slice(0, PREVIEW_CHARS)}
        </Label>
        <If when={text.length > PREVIEW_CHARS}>
          <Label variant="small" tone="muted" style={{ paddingTop: space[8] }}>
            {uiText("bundlePreviewCut", {
              shown: formatFileSize(PREVIEW_CHARS),
            })}
          </Label>
        </If>
      </>
    );
  };

  return (
    <Modal
      title={uiText("bundleTitle")}
      phone={props.phone}
      sheet={props.phone}
      overPhoneNavigation
      compact={!props.phone}
      width={dialogWidth.lg}
      height={props.phone ? phoneSheetHeight : undefined}
      panelStyle={props.phone ? undefined : { maxHeight: dialogMaxHeight }}
      onClose={props.onClose}
    >
      {/* The dialog fits its rows and scrolls once it reaches its height cap. */}
      <SmoothScroll
        style={props.phone ? grow : { flexShrink: 1, minHeight: 0 }}
        scrollbar={false}
      >
        <View
          style={{
            paddingHorizontal: props.phone ? space[16] : 0,
            paddingVertical: space[8],
          }}
        >
          <If when={previewing()} else={choosing()}>
            {preview()}
          </If>
        </View>
      </SmoothScroll>
      <View
        style={{
          ...row,
          gap: space[8],
          flexShrink: 0,
          paddingTop: space[12],
          paddingHorizontal: props.phone ? space[16] : 0,
          paddingBottom: props.phone ? space[16] : 0,
          borderTopWidth: 1,
          borderColor: c().border,
        }}
      >
        <Label
          variant="small"
          tone={problem() === undefined ? "muted" : "red"}
          lines={2}
          style={grow}
        >
          {problem() !== undefined
            ? problemText(problem())
            : size.value() === undefined
              ? uiText("loadingEllipsis")
              : uiText("bundleSize", {
                  size: formatFileSize(size.value()!.bytes),
                })}
        </Label>
        <Button
          label={uiText(previewing() ? "bundleBack" : "bundlePreview")}
          disabled={size.value() === undefined || busy()}
          onPress={() => {
            if (previewing()) {
              previewing.set(false);
              shown.set(undefined);
              return;
            }
            void made().then((bundle) => {
              if (bundle === undefined) return;
              shown.set(bundle);
              previewing.set(true);
            });
          }}
        />
        <Button
          label={uiText("bundleSave")}
          tone="primary"
          disabled={size.value() === undefined || busy()}
          onPress={() => {
            const ready = shown();
            if (ready !== undefined) props.onSave(ready);
            else
              void made().then((bundle) => {
                if (bundle !== undefined) props.onSave(bundle);
              });
          }}
        />
      </View>
    </Modal>
  );
}
