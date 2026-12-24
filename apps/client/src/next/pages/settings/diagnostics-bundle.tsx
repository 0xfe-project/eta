import type {
  BundlePart,
  BundleRedaction,
  BundleSession,
  DiagnosticBundle,
} from "@eta/client-contracts";
import { BUNDLE_REDACTIONS, DEFAULT_BUNDLE_PARTS } from "@eta/client-contracts";
import { Clipboard, platform, signal, View } from "nsh";
import { diagnosticsApi } from "../../../api/domains/diagnostics";
import { useSubmit } from "../../../api/use-submit";
import { createFileSaver } from "../../../app/artifact-file-saver";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import { createReading } from "../../../shared/diagnostics-feed";
import {
  BUNDLE_PARTS,
  BUNDLE_RANGES,
  when,
} from "../../../shared/diagnostics-format";
import { formatFileSize } from "../../../shared/file-format";
import { colors, nextElevation, row } from "../../../shared/theme";
import { border, icon, radius, space, weight } from "../../../shared/tokens";
import {
  KubaiIcon,
  Modal,
  NextChromeText,
  NextScroll,
  NextText,
  SegControl,
} from "../../ui";
import {
  SetButton,
  SetRow,
  SetSection,
  SetStatusBanner,
  SetToggle,
} from "./settings-primitives";

const DAY_MS = 24 * 60 * 60 * 1000;
const PREVIEW_LIMIT = 200_000;
const bundleModalWidth = 560;
const previewBoxMaxHeight = 360;
const checkBoxSize = 16;

/**
 * Diagnostics bundle export modal: configures time window, parts, trajectories, redactions, preview, and file save.
 */
export function NextBundleModal(props: { onClose: () => void }) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const saver = createFileSaver();

  const days = signal<(typeof BUNDLE_RANGES)[number]>("3");
  const parts = signal<ReadonlySet<BundlePart>>(new Set(DEFAULT_BUNDLE_PARTS));
  const sessions = signal<ReadonlySet<string>>(new Set());
  const redactions = signal<ReadonlySet<BundleRedaction>>(
    new Set(BUNDLE_REDACTIONS),
  );
  const sessionsExpanded = signal(false);
  const since = () => Date.now() - Number(days()) * DAY_MS;

  const sessionReading = createReading<BundleSession[]>({
    key: () => `bundle-sessions:${days()}`,
    moved: () => days(),
    read: () =>
      host.call<BundleSession[]>("diagnostics", "bundleSessions", {
        since: since(),
      }),
  });

  const listedSessions = () => sessionReading.value() ?? [];
  const pickedSessions = () =>
    listedSessions().filter((item) => sessions().has(item.sessionId));

  const choice = () => ({
    parts: [...parts()],
    since: since(),
    sessions: pickedSessions().map((item) => item.sessionId),
    redactions: [...redactions()],
  });

  const sizeReading = createReading<{ bytes: number }>({
    key: () =>
      JSON.stringify({
        parts: [...parts()].sort(),
        days: days(),
        sessions: [...sessions()].sort(),
        redactions: [...redactions()].sort(),
      }),
    moved: () => undefined,
    read: () =>
      host.call<{ bytes: number }>("diagnostics", "bundleSize", choice()),
  });

  const previewBundle = signal<DiagnosticBundle | undefined>(undefined);
  const errorMsg = signal<string | undefined>(undefined);
  const savedMessage = signal<string | undefined>(undefined);

  const toggleItem = <T,>(
    current: ReadonlySet<T>,
    value: T,
    on: boolean,
  ): Set<T> => {
    const next = new Set(current);
    if (on) next.add(value);
    else next.delete(value);
    return next;
  };

  const making = useSubmit(diagnosticsApi.mutations.bundle, {
    errorPolicy: "inline",
  });
  const generateBundle = (use: (bundle: DiagnosticBundle) => void) => {
    errorMsg.set(undefined);
    savedMessage.set(undefined);
    void making.run(choice(), {
      onSuccess: use,
      onError: (err) => errorMsg.set(problemText(err)),
    });
  };

  const writeBundle = async (bundle: DiagnosticBundle) => {
    try {
      const browser = globalThis as {
        document?: {
          createElement: (tag: string) => {
            href: string;
            download: string;
            click: () => void;
            remove: () => void;
          };
          body?: {
            appendChild: (node: unknown) => void;
          };
        };
      };
      if (
        platform.os === "web" &&
        browser.document &&
        typeof URL.createObjectURL === "function"
      ) {
        const blob = new Blob([bundle.text], {
          type: "text/plain;charset=utf-8",
        });
        const href = URL.createObjectURL(blob);
        const link = browser.document.createElement("a");
        link.href = href;
        link.download = bundle.name;
        browser.document.body?.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(href);
        savedMessage.set(
          `${uiText("diagnosticsBundleSaved")} (${bundle.name})`,
        );
        return;
      }

      const bytes = new TextEncoder().encode(bundle.text);
      const saved = await saver.save(bytes, bundle.name, "text/plain");
      savedMessage.set(
        saved
          ? `${uiText("diagnosticsBundleSaved")}: ${saved.path}`
          : uiText("diagnosticsBundleSaved"),
      );
    } catch {
      try {
        await Clipboard.writeText(bundle.text);
        savedMessage.set(uiText("diagnosticsReportCopied"));
      } catch (err) {
        errorMsg.set(problemText(err));
      }
    }
  };

  const openPreview = () => generateBundle(previewBundle.set);

  const saveBundle = () => {
    const shown = previewBundle();
    if (shown) void writeBundle(shown);
    else generateBundle((bundle) => void writeBundle(bundle));
  };

  const rangeOptions = () =>
    BUNDLE_RANGES.map((value) => ({
      value,
      label:
        value === "1"
          ? uiText("bundleDay")
          : uiText("bundleDays", { count: value }),
    }));

  const bytesOf = (items: readonly BundleSession[]) =>
    formatFileSize(items.reduce((sum, s) => sum + s.bytes, 0));

  const sessionsSummary = () => {
    const list = listedSessions();
    const picked = pickedSessions();
    if (picked.length > 0) {
      return uiText("bundleSessionsPicked", {
        picked: picked.length,
        count: list.length,
        size: bytesOf(picked),
      });
    }
    return uiText(
      list.length === 1 ? "bundleOneSession" : "bundleSessionCount",
      {
        count: list.length,
        size: bytesOf(list),
      },
    );
  };

  const allSessionsSelected = () =>
    listedSessions().length > 0 &&
    pickedSessions().length === listedSessions().length;

  const hasTrajectories = () => pickedSessions().length > 0;
  const credentialsKept = () =>
    hasTrajectories() && !redactions().has("credentials");

  return (
    <Modal
      testID="next-diagnostics-bundle-modal"
      title={uiText("bundleTitle")}
      width={bundleModalWidth}
      onClose={props.onClose}
      footer={
        <>
          <If
            when={previewBundle()}
            else={
              <SetButton
                testID="next-diagnostics-bundle-preview-btn"
                label={uiText("bundlePreview")}
                busy={making.pending()}
                onPress={openPreview}
              />
            }
          >
            <SetButton
              label={uiText("bundleBack")}
              onPress={() => previewBundle.set(undefined)}
            />
          </If>
          <SetButton
            testID="next-diagnostics-bundle-save-btn"
            label={uiText("bundleSave")}
            tone="primary"
            busy={making.pending()}
            onPress={saveBundle}
          />
        </>
      }
    >
      <View style={{ gap: space[16] }}>
        {saver.writer()}

        <If when={savedMessage()}>
          {(msg) => <SetStatusBanner tone="green" text={msg()} />}
        </If>
        <If when={errorMsg()}>
          {(err) => <SetStatusBanner tone="red" text={err()} />}
        </If>

        <If
          when={previewBundle()}
          else={
            <>
              <View
                style={{
                  ...row,
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: space[12],
                  flexWrap: "wrap",
                }}
              >
                <SegControl
                  options={rangeOptions()}
                  value={days()}
                  onChange={days.set}
                />
                <If when={sizeReading.value()}>
                  {(sz) => (
                    <NextText variant="caption" tone="muted" mono>
                      {uiText("bundleSize", {
                        size: formatFileSize(sz().bytes),
                      })}
                    </NextText>
                  )}
                </If>
              </View>

              <SetSection title={uiText("bundleWithoutContent")}>
                <Each of={BUNDLE_PARTS} key={(p) => p.part}>
                  {(item, idx) => (
                    <SetRow
                      divider={idx() > 0}
                      title={uiText(item().name)}
                      description={uiText(item().detail)}
                      trailing={
                        <SetToggle
                          label={uiText(item().name)}
                          checked={parts().has(item().part)}
                          onChange={(on) =>
                            parts.update((set) =>
                              toggleItem(set, item().part, on),
                            )
                          }
                        />
                      }
                    />
                  )}
                </Each>
              </SetSection>

              <SetSection title={uiText("bundleContent")}>
                <SetRow
                  title={uiText("bundleTitles")}
                  description={uiText("bundleTitlesDetail")}
                  trailing={
                    <SetToggle
                      label={uiText("bundleTitles")}
                      checked={parts().has("titles")}
                      onChange={(on) =>
                        parts.update((set) => toggleItem(set, "titles", on))
                      }
                    />
                  }
                />
                <SetRow
                  divider
                  title={uiText("bundleTrajectories")}
                  description={uiText("bundleTrajectoriesDetail")}
                  trailing={
                    <SetToggle
                      label={uiText("bundleTrajectories")}
                      checked={allSessionsSelected()}
                      disabled={listedSessions().length === 0}
                      onChange={(on) =>
                        sessions.set(
                          new Set(
                            on ? listedSessions().map((s) => s.sessionId) : [],
                          ),
                        )
                      }
                    />
                  }
                />

                <SetRow
                  divider
                  title={
                    listedSessions().length > 0
                      ? sessionsSummary()
                      : sessionReading.value() === undefined
                        ? uiText("loadingEllipsis")
                        : uiText("bundleNoSessions")
                  }
                  onPress={
                    listedSessions().length > 0
                      ? () => sessionsExpanded.update((v) => !v)
                      : undefined
                  }
                />

                <If when={sessionsExpanded() && listedSessions().length > 0}>
                  <Each of={listedSessions()} key={(s) => s.sessionId}>
                    {(session) => {
                      const checked = () => sessions().has(session().sessionId);
                      return (
                        <View
                          role="checkbox"
                          accessibilityState={{ checked: checked() }}
                          onPress={() =>
                            sessions.update((set) =>
                              toggleItem(set, session().sessionId, !checked()),
                            )
                          }
                          style={{
                            ...row,
                            alignItems: "center",
                            gap: space[12],
                            paddingHorizontal: space[16],
                            paddingVertical: space[8],
                            cursor: "pointer",
                            borderTopWidth: border.hair,
                            borderTopColor: c().border,
                          }}
                        >
                          <NextChromeText>
                            <View
                              style={{
                                width: checkBoxSize,
                                height: checkBoxSize,
                                borderRadius: radius.sm,
                                borderWidth: border.hair,
                                borderColor: checked()
                                  ? c().button
                                  : c().border,
                                backgroundColor: checked()
                                  ? c().button
                                  : "transparent",
                                alignItems: "center",
                                justifyContent: "center",
                              }}
                            >
                              <If when={checked()}>
                                <KubaiIcon
                                  name="check"
                                  size={icon.sm}
                                  tone="buttonInk"
                                />
                              </If>
                            </View>
                            <View style={{ flex: 1 }}>
                              <NextText
                                variant="small"
                                tone="ink"
                                weight={weight.medium}
                              >
                                {session().title ??
                                  session().sessionId.slice(0, 8)}
                              </NextText>
                              <NextText variant="caption" tone="muted">
                                {`${when(session().lastRunAt)} · ${formatFileSize(session().bytes)}`}
                              </NextText>
                            </View>
                          </NextChromeText>
                        </View>
                      );
                    }}
                  </Each>
                </If>
              </SetSection>

              <SetSection title={uiText("bundleRedactions")}>
                <SetRow
                  title={uiText("bundleRedactCredentials")}
                  description={uiText("bundleRedactCredentialsDetail")}
                  trailing={
                    <SetToggle
                      label={uiText("bundleRedactCredentials")}
                      checked={redactions().has("credentials")}
                      onChange={(on) =>
                        redactions.update((set) =>
                          toggleItem(set, "credentials", on),
                        )
                      }
                    />
                  }
                />
                <SetRow
                  divider
                  title={uiText("bundleRedactHome")}
                  description={uiText("bundleRedactHomeDetail")}
                  trailing={
                    <SetToggle
                      label={uiText("bundleRedactHome")}
                      checked={redactions().has("home")}
                      onChange={(on) =>
                        redactions.update((set) => toggleItem(set, "home", on))
                      }
                    />
                  }
                />
              </SetSection>

              <If when={credentialsKept()}>
                <SetStatusBanner
                  tone="warning"
                  text={uiText("bundleCredentialsKept")}
                />
              </If>
            </>
          }
        >
          {(bundle) => {
            const truncated = () => bundle().text.length > PREVIEW_LIMIT;
            const previewText = () =>
              truncated()
                ? bundle().text.slice(0, PREVIEW_LIMIT)
                : bundle().text;
            return (
              <View style={{ gap: space[12] }}>
                <NextText variant="caption" tone="muted" mono>
                  {`${bundle().name} · ${formatFileSize(bundle().text.length)}`}
                </NextText>
                <If when={truncated()}>
                  <SetStatusBanner
                    tone="warning"
                    text={uiText("bundlePreviewCut", {
                      shown: formatFileSize(PREVIEW_LIMIT),
                    })}
                  />
                </If>
                <NextScroll
                  style={{
                    maxHeight: previewBoxMaxHeight,
                    padding: space[12],
                    borderRadius: radius.md,
                    backgroundColor: el().recessed,
                    borderWidth: border.hair,
                    borderColor: c().border,
                  }}
                >
                  <NextText variant="caption" tone="ink" mono>
                    {previewText()}
                  </NextText>
                </NextScroll>
              </View>
            );
          }}
        </If>
      </View>
    </Modal>
  );
}
