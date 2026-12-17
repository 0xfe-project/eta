import type {
  SkillFileContent,
  SkillFileEntry,
  SkillFileResults,
  SkillSummary,
} from "@eta/client-contracts";
import type { ScrollRef, ViewRef } from "nsh";
import type { KubaiIconName } from "../../ui/kubai-icon";
import type { NextSkillReadingPosition } from "./skill-file";
import { cleanup, effect, signal, untracked, View } from "nsh";
import { uiText } from "../../../i18n";
import { problemText } from "../../../services/problem-text";
import { openExternalLink } from "../../../shared/browsers";
import {
  colors,
  focusRing,
  grow,
  isDarkCanvas,
  row,
} from "../../../shared/theme";
import {
  control,
  nextShadow,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  KubaiIcon,
  NextDetailSkeleton,
  NextEmptyState,
  NextScroll,
  NextText,
} from "../../ui";
import { NextSkillFile, skillFileLink } from "./skill-file";
import { NextSkillFileTree } from "./skill-file-tree";

export type NextSkillCall = <T>(
  action: string,
  input: Record<string, unknown>,
) => Promise<T>;

/** A small warning mark beside foreground text: never the message itself. */
const dotSize = 6;

export function NextSkillDetail(props: {
  skill: SkillSummary;
  call: NextSkillCall;
  location: string;
  scope: string;
  onClose: () => void;
}) {
  const c = colors();
  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;
  const handle = signal("");
  const files = signal<SkillFileEntry[]>([]);
  const file = signal<SkillFileContent>();
  const fileName = signal("");
  const directory = signal("");
  const metadata = signal(false);
  const history = signal<{ path: string; y: number; metadata: boolean }[]>([]);
  const position = signal<NextSkillReadingPosition>();
  const scroll = signal<ScrollRef>();
  const contentStart = signal<ViewRef>();
  const failure = signal<unknown>(undefined);
  const reading = signal(false);
  const retry = signal(0);
  const openDiagnostics = signal<string[]>([]);
  let request = 0;
  let scrollY = 0;
  function showError(error: unknown) {
    failure.set(error ?? new Error("failed"));
  }

  effect(() => {
    const skill = props.skill.path;
    const call = props.call;
    retry();
    let active = true;
    let opened: string | undefined;
    cleanup(() => {
      active = false;
      request++;
      if (opened) void call("close", { detail: opened }).catch(() => {});
    });
    request++;
    handle.set("");
    files.set([]);
    file.set(undefined);
    fileName.set("");
    directory.set("");
    metadata.set(false);
    history.set([]);
    position.set(undefined);
    scrollY = 0;
    reading.set(false);
    failure.set(undefined);
    openDiagnostics.set([]);
    void call<SkillFileResults["open"]>("open", { skill }).then(
      (result) => {
        opened = result.detail;
        if (active) {
          openDiagnostics.set(result.diagnostics);
          handle.set(opened);
        } else void call("close", { detail: opened }).catch(() => {});
      },
      (error) => {
        if (active) showError(error);
      },
    );
  });

  effect(() => {
    const detail = handle();
    const path = directory();
    files.set([]);
    if (!detail) return;
    const call = props.call;
    let active = true;
    cleanup(() => {
      active = false;
    });
    void (async () => {
      try {
        let offset: number | null = 0;
        const entries: SkillFileEntry[] = [];
        do {
          const result: SkillFileResults["directory"] = await call(
            "directory",
            { detail, path, offset },
          );
          if (!active) return;
          entries.push(...result.entries);
          offset = result.next;
        } while (offset !== null);
        files.set(entries);
        if (!path && !untracked(fileName)) void read("SKILL.md");
      } catch (error) {
        if (active) showError(error);
      }
    })();
  });

  async function read(
    path: string,
    target: NextSkillReadingPosition = { kind: "offset", y: 0 },
    expandedMetadata = false,
  ) {
    const detail = handle();
    if (!detail) return;
    const version = ++request;
    file.set(undefined);
    fileName.set(path);
    metadata.set(expandedMetadata);
    position.set(undefined);
    scrollY = target.kind === "offset" ? target.y : 0;
    failure.set(undefined);
    reading.set(true);
    try {
      const result = await props.call<SkillFileContent>("read", {
        detail,
        path,
      });
      if (version === request) {
        file.set(result);
        position.set(target);
      }
    } catch (error) {
      if (version === request) showError(error);
    } finally {
      if (version === request) reading.set(false);
    }
  }

  const preview = () => {
    const content = file();
    return content?.kind === "text" ? content.preview : undefined;
  };
  const loadingSkill = () => !failure() && (reading() || !handle());
  const refresh = () => retry.update((count) => count + 1);
  async function resource(path: string) {
    return props.call<SkillFileContent>("read", { detail: handle(), path });
  }
  async function followFileLink(url: string, _focusTarget?: ViewRef) {
    if (!file()) return;
    if (/^https?:\/\//i.test(url)) {
      void openExternalLink(url).catch(showError);
      return;
    }
    const source = fileName();
    const link = skillFileLink(source, url);
    if (!link) return;
    const target: NextSkillReadingPosition =
      link.heading === undefined
        ? { kind: "offset", y: 0 }
        : { kind: "heading", heading: link.heading };
    if (link.path === source) {
      position.set(target);
      return;
    }
    history.update((entries) => [
      ...entries,
      { path: source, y: scrollY, metadata: metadata() },
    ]);
    directory.set(link.path.split("/").slice(0, -1).join("/"));
    void read(link.path, target);
  }
  function previousFile() {
    const prior = history().at(-1);
    if (!prior) {
      props.onClose();
      return;
    }
    history.update((entries) => entries.slice(0, -1));
    directory.set(prior.path.split("/").slice(0, -1).join("/"));
    void read(prior.path, { kind: "offset", y: prior.y }, prior.metadata);
  }
  async function scrollToHeading(anchor: ViewRef, isCurrent: () => boolean) {
    const start = contentStart();
    const preview = scroll();
    if (!start || !preview) return;
    const [target, origin] = await Promise.all([
      anchor.measure(),
      start.measure(),
    ]);
    if (!isCurrent() || !target || !origin) return;
    // An inline text marker sits on the first line's baseline. Leave the heading above it visible.
    preview.scrollTo({
      y: Math.max(0, target.pagePosition.y - origin.pagePosition.y - 36),
      animated: false,
    });
    position.set(undefined);
  }
  const diagnostics = () => {
    const content = file();
    return [
      ...new Set([
        ...props.skill.diagnostics,
        ...openDiagnostics(),
        ...(content?.kind === "text" ? content.diagnostics : []),
      ]),
    ];
  };

  const pillButton = (opts: {
    label: string;
    iconName?: KubaiIconName;
    onPress: () => void;
    tone?: "danger";
  }) => (
    <View
      role="button"
      focusable
      accessibilityLabel={opts.label}
      onPress={opts.onPress}
      hoverStyle={{
        backgroundColor: opts.tone === "danger" ? c().redFill : c().selected,
      }}
      focusVisibleStyle={focusRing(c())}
      style={{
        ...row,
        alignItems: "center",
        gap: space[4],
        height: control.sm,
        paddingHorizontal: space[8],
        borderRadius: radius.md,
        backgroundColor: c().canvas,
        boxShadow: [...shadowSet().btn],
        cursor: "pointer",
        flexShrink: 0,
      }}
    >
      {opts.iconName && <KubaiIcon name={opts.iconName} sm tone="muted" />}
      <NextText variant="caption" weight={weight.medium}>
        {opts.label}
      </NextText>
    </View>
  );
  const reload = () => (
    <View
      role="button"
      focusable
      accessibilityLabel={uiText("skillReloadReader")}
      onPress={refresh}
      hoverStyle={{ backgroundColor: c().selected }}
      focusVisibleStyle={focusRing(c())}
      style={{
        width: control.sm,
        height: control.sm,
        borderRadius: radius.md,
        alignItems: "center",
        justifyContent: "center",
        opacity: reading() ? opacity.disabled : 1,
        cursor: "pointer",
        flexShrink: 0,
      }}
    >
      <KubaiIcon name="refresh" sm tone="muted" />
    </View>
  );

  const filePreview = () => (
    <NextScroll
      ref={scroll.set}
      style={{ ...grow }}
      scrollbar={false}
      onScroll={({ offset }) => {
        if (file()) scrollY = offset.y;
      }}
    >
      <View
        ref={contentStart.set}
        style={{ padding: space[12], gap: space[12] }}
      >
        <If when={preview()?.metadata}>
          <View
            style={{
              gap: space[4],
              paddingBottom: space[8],
              borderBottomWidth: 1,
              borderColor: c().border,
            }}
          >
            <View
              role="button"
              focusable
              accessibilityLabel={uiText("metadata")}
              accessibilityState={{ expanded: metadata() }}
              onPress={() => metadata.set(!metadata())}
              hoverStyle={{ backgroundColor: c().selected }}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                alignItems: "center",
                gap: space[4],
                alignSelf: "flex-start",
                paddingHorizontal: space[4],
                borderRadius: radius.sm,
                cursor: "pointer",
              }}
            >
              <KubaiIcon name={metadata() ? "down" : "right"} sm tone="muted" />
              <NextText variant="caption" weight={weight.medium}>
                {uiText("metadata")}
              </NextText>
            </View>
            <If when={metadata()}>
              <View style={{ paddingLeft: space[16], gap: space[2] }}>
                <Each of={preview()!.metadata!.split("\n")}>
                  {(line) => (
                    <NextText variant="caption" tone="muted">
                      {line()}
                    </NextText>
                  )}
                </Each>
              </View>
            </If>
          </View>
        </If>
        <If
          when={file()}
          else={
            <NextEmptyState
              testID="next-skills-file-state"
              size="page"
              status={
                failure() !== undefined
                  ? "error"
                  : loadingSkill()
                    ? "loading"
                    : "empty"
              }
              loading={
                <NextDetailSkeleton
                  label={uiText("loadingSkill")}
                  style={{ padding: 0 }}
                />
              }
              error={{
                title: uiText("skillDidNotLoadFile", {
                  name: fileName() || props.skill.name,
                }),
                description: problemText(failure()),
                retry: refresh,
              }}
              empty={{ icon: "file", title: uiText("selectAFile") }}
            />
          }
        >
          {(content) => (
            <NextSkillFile
              content={content()}
              path={fileName()}
              position={position()}
              onLink={(url, focusTarget) =>
                void followFileLink(url, focusTarget)
              }
              onOffset={(y) => scroll()?.scrollTo({ y, animated: false })}
              onHeading={(anchor, active) =>
                void scrollToHeading(anchor, active)
              }
              read={resource}
            />
          )}
        </If>
      </View>
    </NextScroll>
  );

  const diagnosticList = () => (
    <If when={diagnostics().length}>
      <View style={{ gap: space[4] }}>
        <Each of={diagnostics()} key={(message) => message}>
          {(message) => (
            // A small warning mark beside foreground text: red or warning
            // stays a status mark, never the message.
            <View style={{ ...row, alignItems: "flex-start", gap: space[8] }}>
              <View
                style={{
                  width: dotSize,
                  height: dotSize,
                  marginTop: space[4],
                  borderRadius: radius.sm,
                  flexShrink: 0,
                  backgroundColor: c().warning,
                }}
              />
              <NextText variant="small" style={{ flex: 1, minWidth: 0 }}>
                {message()}
              </NextText>
            </View>
          )}
        </Each>
      </View>
    </If>
  );
  const fileBox = () => (
    <View
      style={{
        ...grow,
        ...row,
        alignItems: "stretch",
        borderWidth: 1,
        borderColor: c().border,
        borderRadius: radius.lg,
        overflow: "hidden",
      }}
    >
      <NextSkillFileTree
        directory={directory()}
        files={files()}
        selected={fileName()}
        onDirectory={directory.set}
        onRead={(path) => {
          history.set([]);
          void read(path);
        }}
      />
      {filePreview()}
    </View>
  );

  return (
    <View testID={`next-skills-detail:${props.skill.path}`} style={{ ...grow }}>
      <View
        style={{
          paddingHorizontal: space[24],
          paddingTop: space[16],
          paddingBottom: space[8],
          gap: space[8],
        }}
      >
        <View style={{ ...row, gap: space[8], alignItems: "center" }}>
          {pillButton({
            label: uiText("skillBackToList"),
            onPress: props.onClose,
          })}
          <If when={history().length}>
            {pillButton({
              label: uiText("skillPreviousFile"),
              iconName: "back",
              onPress: previousFile,
            })}
          </If>
          <View style={{ flex: 1 }} />
          {reload()}
        </View>
        <View style={{ ...row, gap: space[4], minHeight: space[24] }}>
          <NextText
            variant="caption"
            tone="faint"
          >{`${props.location} / ${props.scope} /`}</NextText>
          <NextText variant="caption" weight={weight.strong}>
            {props.skill.name}
          </NextText>
        </View>
      </View>
      <If when={diagnostics().length}>
        <View
          accessibilityLabel={uiText("skillDiagnostics")}
          style={{
            paddingHorizontal: space[24],
            paddingBottom: space[8],
          }}
        >
          {diagnosticList()}
        </View>
      </If>
      <View
        style={{
          ...grow,
          paddingHorizontal: space[24],
          paddingBottom: space[16],
        }}
      >
        {fileBox()}
      </View>
    </View>
  );
}
