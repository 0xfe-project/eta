import type {
  PullRequestChecksSummary,
  PullRequestMetadata,
} from "@eta/client-contracts";
import type { light } from "../../shared/theme";
import { cleanup, openUrl, signal, View } from "nsh";
import { QueryClientContext, useQuery } from "tanstack-query-nsh";
import { projectsApi } from "../../api/domains/projects";
import { createTransport } from "../../api/transport";
import { Host } from "../../services/host";
import {
  clampInlineChipMaxWidth,
  LineRoom,
} from "../../shared/editor-skin-types";
import { colors, focusRing, nextElevation, row } from "../../shared/theme";
import { border, radius, space, weight } from "../../shared/tokens";
import { KubaiIcon } from "./kubai-icon";
import { NextPopover } from "./popover";
import { NEXT_STRONG_WEIGHT, NextChromeText, NextText } from "./text";

const PR_CHIP_HEIGHT = 20;
const HOVER_OPEN_DELAY_MS = 180;
const HOVER_CLOSE_DELAY_MS = 160;
const HOVER_CARD_WIDTH = 304;
// design-value: 6px compact CI running indicator dot inside 20px inline PR chip
const STATUS_DOT_SIZE = 6;

type PrChipMarkerKind =
  | "ci_running"
  | "ci_passed"
  | "ci_failed"
  | "conflicts"
  | "clean";

export interface PrChipMarker {
  kind: PrChipMarkerKind;
  tone: "warning" | "green" | "red";
  glyph: "dot" | "check" | "cross";
  label: string;
}

/**
 * Pure status-marker resolver for inline GitHub PR chips:
 * 1. CI failed (`failed > 0`) -> red cross
 * 2. CI running (`pending > 0 && failed === 0`) -> yellow dot
 * 3. CI passed (`total > 0 && failed === 0 && pending === 0`) -> green checkmark
 * 4. No CI -> red cross if conflicts (`mergeable === false || mergeableState === "dirty"`),
 *    green checkmark if clean
 * 5. Loading / unavailable (`null | undefined`) -> `null` (omit marker)
 */
export function resolvePrChipMarker(
  pr: PullRequestMetadata | null | undefined,
): PrChipMarker | null {
  if (!pr) return null;
  const summary = pr.checksSummary;
  if (summary && summary.total > 0) {
    if (summary.failed > 0) {
      return {
        kind: "ci_failed",
        tone: "red",
        glyph: "cross",
        label: "CI failed",
      };
    }
    if (summary.pending > 0) {
      return {
        kind: "ci_running",
        tone: "warning",
        glyph: "dot",
        label: "CI running",
      };
    }
    return {
      kind: "ci_passed",
      tone: "green",
      glyph: "check",
      label: "CI passed",
    };
  }
  if (pr.mergeable === false || pr.mergeableState === "dirty") {
    return {
      kind: "conflicts",
      tone: "red",
      glyph: "cross",
      label: "Merge conflicts",
    };
  }
  // GitHub has not worked it out yet: nothing is known to be fine.
  if (pr.mergeable !== true) return null;
  return {
    kind: "clean",
    tone: "green",
    glyph: "check",
    label: "No conflicts",
  };
}

/** Extracts the short repository name from `owner/repo` (e.g. `0xfe-project/eta` -> `eta`). */
export function formatPrRepoShortName(repo: string): string {
  const trimmed = repo.trim();
  if (!trimmed) return "";
  const slash = trimmed.lastIndexOf("/");
  return slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
}

/** Formats CI check counts for the hover card footer (e.g. `6 passed · 1 running`, `2 failed`, `No CI`). */
export function formatPrChecksSummary(
  checksSummary?: PullRequestChecksSummary,
): string {
  if (!checksSummary || checksSummary.total === 0) return "No CI";
  const parts: string[] = [];
  if (checksSummary.failed > 0) parts.push(`${checksSummary.failed} failed`);
  if (checksSummary.pending > 0) parts.push(`${checksSummary.pending} running`);
  if (checksSummary.passed > 0) parts.push(`${checksSummary.passed} passed`);
  if (checksSummary.skipped > 0) parts.push(`${checksSummary.skipped} skipped`);
  return parts.length > 0 ? parts.join(" · ") : "No CI";
}

export function formatPrStateBadge(
  pr: Pick<PullRequestMetadata, "state" | "draft">,
): {
  label: string;
  tone: keyof typeof light;
  fill: keyof typeof light;
} {
  if (pr.state === "merged") {
    return { label: "Merged", tone: "blue", fill: "blueFill" };
  }
  if (pr.state === "closed") {
    return { label: "Closed", tone: "red", fill: "redFill" };
  }
  if (pr.draft) {
    return { label: "Draft", tone: "muted", fill: "selected" };
  }
  return { label: "Open", tone: "green", fill: "greenFill" };
}

export function formatPrMergeStatus(
  pr: Pick<PullRequestMetadata, "state" | "mergeable" | "mergeableState">,
): {
  label: string;
  tone: "green" | "red" | "warning" | "muted";
} {
  if (pr.mergeable === false || pr.mergeableState === "dirty") {
    return { label: "Conflicts", tone: "red" };
  }
  if (pr.mergeableState === "behind") {
    return { label: "Behind", tone: "warning" };
  }
  if (pr.mergeableState === "blocked") {
    return { label: "Blocked", tone: "warning" };
  }
  if (pr.state === "merged") {
    return { label: "Merged", tone: "muted" };
  }
  if (pr.state === "closed") {
    return { label: "Closed", tone: "muted" };
  }
  return { label: "Clean", tone: "green" };
}

function PrMarkerGlyph(props: { marker: PrChipMarker; testID?: string }) {
  const c = colors();
  if (props.marker.glyph === "dot") {
    return (
      <View
        testID={props.testID}
        accessibilityLabel={props.marker.label}
        style={{
          width: STATUS_DOT_SIZE,
          height: STATUS_DOT_SIZE,
          borderRadius: radius.pill,
          backgroundColor: c()[props.marker.tone],
          flexShrink: 0,
        }}
      />
    );
  }
  return (
    <View
      testID={props.testID}
      accessibilityLabel={props.marker.label}
      style={{ flexShrink: 0 }}
    >
      <KubaiIcon
        name={props.marker.glyph === "check" ? "check" : "close"}
        sm
        tone={props.marker.tone}
      />
    </View>
  );
}

export interface NextPrChipProps {
  url: string;
  repo: string;
  number: number;
  /** Fallback text when `number` is absent. */
  fallbackLabel?: string;
  /** Optional preloaded metadata override (skips host query when provided). */
  metadata?: PullRequestMetadata | null;
  /** Optional laid-out width observer used by `NextMarkdown` to preserve bubble width. */
  onWidth?: (width: number) => void;
}

function PrChipView(props: {
  url: string;
  repo: string;
  number: number;
  fallbackLabel?: string;
  metadata: PullRequestMetadata | null | undefined;
  isLoading: boolean;
  onWidth?: (width: number) => void;
}) {
  const c = colors();
  const room = LineRoom();
  const el = () => nextElevation(c());
  const open = signal(false);

  let openTimer: ReturnType<typeof setTimeout> | undefined;
  let closeTimer: ReturnType<typeof setTimeout> | undefined;

  const clearTimers = () => {
    if (openTimer !== undefined) {
      clearTimeout(openTimer);
      openTimer = undefined;
    }
    if (closeTimer !== undefined) {
      clearTimeout(closeTimer);
      closeTimer = undefined;
    }
  };

  cleanup(clearTimers);

  const scheduleOpen = () => {
    if (closeTimer !== undefined) {
      clearTimeout(closeTimer);
      closeTimer = undefined;
    }
    if (open()) return;
    if (openTimer !== undefined) return;
    openTimer = setTimeout(() => {
      openTimer = undefined;
      open.set(true);
    }, HOVER_OPEN_DELAY_MS);
  };

  const scheduleClose = () => {
    if (openTimer !== undefined) {
      clearTimeout(openTimer);
      openTimer = undefined;
    }
    if (!open()) return;
    if (closeTimer !== undefined) return;
    closeTimer = setTimeout(() => {
      closeTimer = undefined;
      open.set(false);
    }, HOVER_CLOSE_DELAY_MS);
  };

  const keepOpen = () => {
    if (closeTimer !== undefined) {
      clearTimeout(closeTimer);
      closeTimer = undefined;
    }
  };

  const marker = () => resolvePrChipMarker(props.metadata);
  const shortRepo = () => formatPrRepoShortName(props.repo);
  const numberLabel = () =>
    props.number > 0 ? `#${props.number}` : props.fallbackLabel || props.url;

  const a11yLabel = () => {
    const base =
      props.repo && props.number > 0
        ? `${props.repo}#${props.number}`
        : props.fallbackLabel || props.url;
    const pr = props.metadata;
    const m = marker();
    if (!pr) return base;
    return [base, pr.title, m?.label].filter(Boolean).join(" — ");
  };

  const trigger = (
    <View
      testID={`next-pr-chip-${props.number || "link"}`}
      role="button"
      accessibilityLabel={a11yLabel()}
      onLayout={
        props.onWidth
          ? ({ bounds }) => props.onWidth?.(bounds.size.width)
          : undefined
      }
      onPress={() => {
        clearTimers();
        open.set(false);
        if (props.url) void openUrl(props.url);
      }}
      onMouseEnter={scheduleOpen}
      onMouseLeave={scheduleClose}
      hoverStyle={{ backgroundColor: el().cardHover }}
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        ...row,
        ...el().cardStyle,
        gap: space[4],
        maxWidth: clampInlineChipMaxWidth(room()),
        minWidth: 0,
        overflow: "hidden",
        height: PR_CHIP_HEIGHT,
        paddingHorizontal: space[8],
        borderRadius: radius.sm,
        cursor: "pointer",
      }}
    >
      <KubaiIcon name="gitBranch" sm tone="mutedInk" />
      {shortRepo() ? (
        <NextText
          variant="caption"
          tone="muted"
          weight={weight.medium}
          lines={1}
          selectable={false}
          style={{ flexShrink: 1, minWidth: 0 }}
        >
          {shortRepo()}
        </NextText>
      ) : null}
      <NextText
        variant="caption"
        tone="ink"
        weight={NEXT_STRONG_WEIGHT}
        mono
        tabular
        lines={1}
        selectable={false}
        style={
          props.number > 0 ? { flexShrink: 0 } : { flexShrink: 1, minWidth: 0 }
        }
      >
        {numberLabel()}
      </NextText>
      {(() => {
        const m = marker();
        return m ? (
          <PrMarkerGlyph marker={m} testID={`next-pr-chip-marker-${m.kind}`} />
        ) : null;
      })()}
    </View>
  );

  return (
    <NextPopover
      open={open()}
      onOpenChange={(next) => {
        clearTimers();
        open.set(next);
      }}
      placement="bottom"
      align="start"
      offset={space[4]}
      trigger={<NextChromeText>{trigger}</NextChromeText>}
      popupStyle={{
        width: HOVER_CARD_WIDTH,
        padding: space[12],
      }}
    >
      <View
        testID={`next-pr-hover-card-${props.number || "link"}`}
        onMouseEnter={keepOpen}
        onMouseLeave={scheduleClose}
        style={{ gap: space[8] }}
      >
        <View
          style={{
            ...row,
            justifyContent: "space-between",
            gap: space[8],
          }}
        >
          <View style={{ ...row, gap: space[4], flex: 1, minWidth: 0 }}>
            <KubaiIcon name="gitBranch" sm tone="mutedInk" />
            <NextText
              variant="caption"
              tone="muted"
              mono
              lines={1}
              style={{ flexShrink: 1 }}
            >
              {props.metadata?.repo || props.repo || "GitHub"}
            </NextText>
            <NextText
              variant="caption"
              tone="ink"
              weight={NEXT_STRONG_WEIGHT}
              mono
              tabular
              lines={1}
            >
              {numberLabel()}
            </NextText>
          </View>
          {(() => {
            const pr = props.metadata;
            if (!pr) return null;
            const badge = formatPrStateBadge(pr);
            return (
              <View
                style={{
                  paddingHorizontal: space[8],
                  paddingVertical: space[1],
                  borderRadius: radius.sm,
                  backgroundColor: c()[badge.fill],
                }}
              >
                <NextText
                  variant="caption"
                  tone={badge.tone}
                  weight={weight.medium}
                  lines={1}
                  selectable={false}
                >
                  {badge.label}
                </NextText>
              </View>
            );
          })()}
        </View>

        {(() => {
          const pr = props.metadata;
          if (!pr) {
            return (
              <NextText variant="caption" tone="muted" lines={2}>
                {props.isLoading
                  ? "Loading pull request details…"
                  : props.url || "Open pull request on GitHub"}
              </NextText>
            );
          }
          const m = resolvePrChipMarker(pr);
          const checksText = formatPrChecksSummary(pr.checksSummary);
          const mergeStatus = formatPrMergeStatus(pr);
          const hasBranches = Boolean(pr.headRef && pr.baseRef);
          const hasMetaRow = Boolean(hasBranches || pr.author);
          return (
            <View style={{ gap: space[8] }}>
              <NextText
                variant="small"
                tone="ink"
                weight={NEXT_STRONG_WEIGHT}
                lines={2}
              >
                {pr.title || `Pull request #${pr.number}`}
              </NextText>

              {hasMetaRow ? (
                <View
                  style={{
                    ...row,
                    justifyContent: "space-between",
                    gap: space[8],
                  }}
                >
                  {hasBranches ? (
                    <NextText
                      variant="caption"
                      tone="muted"
                      mono
                      lines={1}
                      style={{ flexShrink: 1 }}
                    >
                      {`${pr.headRef} → ${pr.baseRef}`}
                    </NextText>
                  ) : null}
                  {pr.author ? (
                    <NextText variant="caption" tone="faint" lines={1}>
                      {`@${pr.author}`}
                    </NextText>
                  ) : null}
                </View>
              ) : null}

              <View
                style={{
                  height: border.hair,
                  backgroundColor: c().border,
                }}
              />

              <View
                style={{
                  ...row,
                  justifyContent: "space-between",
                  gap: space[8],
                }}
              >
                <View style={{ ...row, gap: space[4], flex: 1, minWidth: 0 }}>
                  {pr.checksSummary && pr.checksSummary.total > 0 && m ? (
                    <PrMarkerGlyph marker={m} />
                  ) : null}
                  <NextText
                    variant="caption"
                    tone={
                      pr.checksSummary && pr.checksSummary.total > 0
                        ? (m?.tone ?? "muted")
                        : "muted"
                    }
                    weight={weight.medium}
                    lines={1}
                    style={{ flexShrink: 1 }}
                  >
                    {checksText}
                  </NextText>
                </View>
                <View style={{ ...row, gap: space[4] }}>
                  {mergeStatus.tone === "red" ? (
                    <KubaiIcon name="close" sm tone="red" />
                  ) : mergeStatus.tone === "green" ? (
                    <KubaiIcon name="check" sm tone="green" />
                  ) : null}
                  <NextText
                    variant="caption"
                    tone={mergeStatus.tone}
                    weight={weight.medium}
                    lines={1}
                  >
                    {mergeStatus.label}
                  </NextText>
                </View>
              </View>
            </View>
          );
        })()}
      </View>
    </NextPopover>
  );
}

function ConnectedNextPrChip(props: {
  host: NonNullable<ReturnType<typeof Host>>;
  url: string;
  repo: string;
  number: number;
  fallbackLabel?: string;
  onWidth?: (width: number) => void;
}) {
  const transport = createTransport(props.host);
  const query = useQuery(() =>
    projectsApi.queries.prMetadata(transport, props.repo, props.number, {
      enabled: Boolean(props.repo && props.number > 0),
    }),
  );

  return (
    <PrChipView
      url={props.url}
      repo={props.repo}
      number={props.number}
      fallbackLabel={props.fallbackLabel}
      metadata={query.data()}
      isLoading={query.isLoading()}
      onWidth={props.onWidth}
    />
  );
}

/**
 * Prominent inline GitHub PR chip with live cached status marker and rich hover card.
 * Gracefully degrades to a plain clickable PR chip when offline or on hosts without `projects.prMetadata`.
 */
export function NextPrChip(props: NextPrChipProps) {
  const host = Host();
  const hasQueryClient = Boolean(QueryClientContext());

  if (props.metadata !== undefined || !host || !hasQueryClient) {
    return (
      <PrChipView
        url={props.url}
        repo={props.repo}
        number={props.number}
        fallbackLabel={props.fallbackLabel}
        metadata={props.metadata}
        isLoading={false}
        onWidth={props.onWidth}
      />
    );
  }

  return (
    <ConnectedNextPrChip
      host={host}
      url={props.url}
      repo={props.repo}
      number={props.number}
      fallbackLabel={props.fallbackLabel}
      onWidth={props.onWidth}
    />
  );
}
