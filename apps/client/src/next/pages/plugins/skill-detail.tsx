import type {
  SkillDeletePlan,
  SkillFileContent,
  SkillFileEntry,
  SkillFileResults,
  SkillSummary,
  SkillTarget,
} from "@eta/client-contracts";
import type { ScrollRef, ViewRef } from "nsh";
import {
  cleanup,
  Clipboard,
  computed,
  effect,
  signal,
  untracked,
  View,
  windowSize,
} from "nsh";
import { Input } from "nsh/base";
import { skillsApi } from "../../../api/domains/skills";
import { queryErrorText } from "../../../api/eta-query";
import { useSubmit } from "../../../api/use-submit";
import { uiText } from "../../../i18n";
import { problemText } from "../../../services/problem-text";
import { registerBackHandler } from "../../../shared/back-handler";
import { openExternalLink } from "../../../shared/browsers";
import { NEXT_PHONE_WIDTH } from "../../../shared/next-responsive";
import {
  colors,
  focusRing,
  grow,
  nextElevation,
  nextMonoFont,
  nextSansFont,
  row,
  textFaces,
  textStyle,
} from "../../../shared/theme";
import {
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  KubaiIcon,
  Modal,
  NextDetailSkeleton,
  NextEmptyState,
  NextPopover,
  NextScroll,
  NextStatusBanner,
  NextText,
} from "../../ui";
import { NextSkillFile, skillFileLink } from "./skill-file";
import { NextSkillFileTree } from "./skill-file-tree";
import {
  buildSkillMarkdown,
  formatSkillSize,
  isSkillMdPath,
  parseSkillFrontmatter,
  splitMarkdownFrontmatter,
} from "./skill-helpers";

export type NextSkillCall = <T>(
  action: string,
  input: Record<string, unknown>,
) => Promise<T>;

// design-value: spec #1145 editorial reader measure & breakpoint
const readerMaxWidth = 680;
const treeDefaultOpenWidth = 1120;
const confirmModalWidth = 432;
const factLabelWidth = 104;
const menuWidth = 188;
const editorMinHeight = 280;
const toggleWidth = 30; // design-value: concept v73 .toggle is 30x17
const toggleHeight = 17; // design-value: concept v73 .toggle is 30x17
const toggleKnobSize = 13; // design-value: concept v73 .toggle-knob is 13px

function useCopyFlag() {
  const flag = signal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => {
    if (timer) clearTimeout(timer);
  });
  const copy = (value: string) => {
    void Clipboard.writeText(value).then(() => {
      flag.set(true);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => flag.set(false), 1600);
    });
  };
  return { flag, copy };
}

function ToolbarChip(props: {
  label: string;
  mono?: boolean;
  iconName?:
    | "copy"
    | "check"
    | "back"
    | "pencil"
    | "panel"
    | "more"
    | "refresh"
    | "external";
  active?: boolean;
  subtle?: boolean;
  expanded?: boolean;
  testID?: string;
  accessibilityLabel?: string;
  onPress: () => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  return (
    <View
      testID={props.testID}
      role="button"
      focusable
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={
        props.expanded !== undefined ? { expanded: props.expanded } : undefined
      }
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: c().selected }}
      focusVisibleStyle={focusRing(c())}
      style={{
        ...row,
        alignItems: "center",
        gap: space[4],
        height: control.sm,
        paddingHorizontal: space[8],
        borderRadius: radius.md,
        backgroundColor: props.active
          ? c().selected
          : props.subtle
            ? "transparent"
            : el().card,
        borderWidth: border.hair,
        borderColor: props.active
          ? c().border
          : props.subtle
            ? "transparent"
            : el().isDark
              ? el().cardBorder
              : c().border,
        cursor: "pointer",
        flexShrink: 0,
      }}
    >
      <If when={props.iconName}>
        {(name) => <KubaiIcon name={name()} sm tone="muted" />}
      </If>
      <NextText
        variant="caption"
        tone={props.active ? "ink" : "mutedInk"}
        weight={weight.medium}
        mono={props.mono}
      >
        {props.label}
      </NextText>
    </View>
  );
}

function FactRow(props: { label: string; children?: any }) {
  return (
    <View
      style={{
        ...row,
        alignItems: "flex-start",
        gap: space[12],
        minHeight: space[20],
      }}
    >
      <NextText
        variant="caption"
        tone="faint"
        style={{ width: factLabelWidth, flexShrink: 0, paddingTop: space[2] }}
      >
        {props.label}
      </NextText>
      <View style={{ flex: 1, minWidth: 0, gap: space[4] }}>
        {props.children}
      </View>
    </View>
  );
}

export function NextSkillDetail(props: {
  skill: SkillSummary;
  call: NextSkillCall;
  /** Where the writes go; `call` reads from the same place. */
  target: SkillTarget;
  location: string;
  scope: string;
  rootPath: string;
  shadowedBy?: string;
  canCopyToPersonal?: boolean;
  onCopyToPersonal?: (name: string, text: string) => Promise<void>;
  onSaved?: () => void;
  onDeleted?: () => void;
  onClose: () => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const type = textFaces();
  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;
  const isWide = () => windowSize().width >= treeDefaultOpenWidth;

  const handle = signal("");
  const resolvedSkillPath = signal("");
  const isWritable = signal(props.skill.writable);
  const rootFiles = signal<SkillFileEntry[]>([]);
  const file = signal<SkillFileContent>();
  const fileName = signal("SKILL.md");
  const metadataOpen = signal(false);
  const history = signal<{ path: string; y: number; metadata: boolean }[]>([]);
  const position = signal<
    { kind: "offset"; y: number } | { kind: "heading"; heading: string }
  >();
  const scroll = signal<ScrollRef>();
  const contentStart = signal<ViewRef>();
  const failure = signal<unknown>(undefined);
  const reading = signal(false);
  const retry = signal(0);
  const openDiagnostics = signal<string[]>([]);
  const treeToggleOverride = signal<boolean | undefined>(undefined);
  const menuOpen = signal(false);
  const copyBusy = signal(false);

  // Edit mode state
  const editing = signal(false);
  const editName = signal("");
  const editDesc = signal("");
  const editManualOnly = signal(false);
  const editBody = signal("");
  const editExtraMeta = signal("");
  const editYamlOpen = signal(false);
  const editVersion = signal("");
  const save = useSubmit(skillsApi.mutations.save, { errorPolicy: "inline" });
  const saveError = () => queryErrorText(save.error());

  // Delete confirmation modal state
  const deletePlan = signal<SkillDeletePlan | undefined>(undefined);
  const removal = useSubmit(skillsApi.mutations.delete, {
    errorPolicy: "inline",
  });
  const deleteError = () => queryErrorText(removal.error());

  const triggerCopy = useCopyFlag();
  const pathCopy = useCopyFlag();
  const mdCopy = useCopyFlag();

  let request = 0;
  let scrollY = 0;

  function showError(error: unknown) {
    failure.set(error ?? new Error("failed"));
  }

  const fullPath = () =>
    resolvedSkillPath() ||
    (props.rootPath
      ? `${props.rootPath}/${props.skill.path}`
      : props.skill.path);

  const hasMultipleFiles = computed(() => {
    const entries = rootFiles();
    return entries.length > 1 || entries.some((e) => e.kind === "directory");
  });

  const treeOpen = () => {
    if (!hasMultipleFiles()) return false;
    const override = treeToggleOverride();
    if (override !== undefined) return override;
    return isWide();
  };
  registerBackHandler({
    priority: "detail",
    enabled: () =>
      (!isWide() && treeOpen()) || editing() || history().length > 0,
    onBack: () => {
      if (!isWide() && treeOpen()) {
        treeToggleOverride.set(false);
        return true;
      }
      if (editing()) {
        if (!save.pending()) editing.set(false);
        return true;
      }
      if (history().length > 0) {
        previousFile();
        return true;
      }
      return false;
    },
  });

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
    resolvedSkillPath.set("");
    isWritable.set(props.skill.writable);
    rootFiles.set([]);
    file.set(undefined);
    fileName.set("SKILL.md");
    metadataOpen.set(false);
    history.set([]);
    position.set(undefined);
    scrollY = 0;
    reading.set(false);
    failure.set(undefined);
    openDiagnostics.set([]);
    editing.set(false);
    save.clearError();
    void call<SkillFileResults["open"]>("open", { skill }).then(
      (result) => {
        opened = result.detail;
        if (active) {
          openDiagnostics.set(result.diagnostics);
          resolvedSkillPath.set(result.path);
          isWritable.set(result.writable);
          handle.set(opened);
        } else void call("close", { detail: opened }).catch(() => {});
      },
      (error) => {
        if (active) showError(error);
      },
    );
  });

  async function listDirectory(dirPath: string): Promise<SkillFileEntry[]> {
    const detail = handle();
    if (!detail) return [];
    let offset: number | null = 0;
    const entries: SkillFileEntry[] = [];
    do {
      const result: SkillFileResults["directory"] = await props.call(
        "directory",
        { detail, path: dirPath, offset },
      );
      entries.push(...result.entries);
      offset = result.next;
    } while (offset !== null);
    return entries;
  }

  effect(() => {
    const detail = handle();
    rootFiles.set([]);
    if (!detail) return;
    let active = true;
    cleanup(() => {
      active = false;
    });
    void listDirectory("")
      .then((entries) => {
        if (!active) return;
        rootFiles.set(entries);
        if (!untracked(fileName) || untracked(fileName) === "SKILL.md") {
          void read("SKILL.md");
        }
      })
      .catch((error) => {
        if (active) showError(error);
      });
  });

  async function read(
    path: string,
    target:
      | { kind: "offset"; y: number }
      | { kind: "heading"; heading: string } = {
      kind: "offset",
      y: 0,
    },
    expandedMetadata = false,
  ) {
    const detail = handle();
    if (!detail) return;
    const version = ++request;
    file.set(undefined);
    fileName.set(path);
    metadataOpen.set(expandedMetadata);
    position.set(undefined);
    scrollY = target.kind === "offset" ? target.y : 0;
    failure.set(undefined);
    reading.set(true);
    editing.set(false);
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

  const frontmatter = computed(() => {
    const raw = preview()?.metadata ?? "";
    if (raw) return parseSkillFrontmatter(raw);
    const content = file();
    if (content?.kind === "text" && isSkillMdPath(fileName())) {
      const split = splitMarkdownFrontmatter(content.text);
      if (split.metadata) return parseSkillFrontmatter(split.metadata);
    }
    return undefined;
  });

  const displayName = () => frontmatter()?.name || props.skill.name;
  const displayDescription = () =>
    frontmatter()?.description ?? props.skill.description;
  const fileSizeText = () => {
    const content = file();
    return content ? formatSkillSize(content.size) : "";
  };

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
    const target =
      link.heading === undefined
        ? ({ kind: "offset", y: 0 } as const)
        : ({ kind: "heading", heading: link.heading } as const);
    if (link.path === source) {
      position.set(target);
      return;
    }
    history.update((entries) => [
      ...entries,
      { path: source, y: scrollY, metadata: metadataOpen() },
    ]);
    void read(link.path, target);
  }

  function previousFile() {
    const prior = history().at(-1);
    if (!prior) return;
    history.update((entries) => entries.slice(0, -1));
    void read(prior.path, { kind: "offset", y: prior.y }, prior.metadata);
  }

  async function scrollToHeading(anchor: ViewRef, isCurrent: () => boolean) {
    const start = contentStart();
    const container = scroll();
    if (!start || !container) return;
    const [target, origin] = await Promise.all([
      anchor.measure(),
      start.measure(),
    ]);
    if (!isCurrent() || !target || !origin) return;
    container.scrollTo({
      y: Math.max(0, target.pagePosition.y - origin.pagePosition.y - 36),
      animated: false,
    });
    position.set(undefined);
  }

  function enterEditMode() {
    const content = file();
    if (!content || content.kind !== "text") return;
    const fm = frontmatter();
    const body =
      content.preview?.body ?? splitMarkdownFrontmatter(content.text).body;
    editName.set(fm?.name ?? props.skill.name);
    editDesc.set(fm?.description ?? props.skill.description);
    editManualOnly.set(Boolean(fm?.disableModelInvocation));
    editBody.set(body);
    editExtraMeta.set(fm?.raw ?? "");
    editVersion.set(content.version);
    editYamlOpen.set(false);
    save.clearError();
    editing.set(true);
  }

  async function saveEdit() {
    const text = buildSkillMarkdown({
      name: editName().trim() || props.skill.name,
      description: editDesc().trim(),
      disableModelInvocation: editManualOnly(),
      body: editBody(),
      extraRawMetadata: editExtraMeta(),
    });
    await save.run(
      {
        target: props.target,
        input: { skill: props.skill.path, text, version: editVersion() },
      },
      {
        onSuccess: () => {
          editing.set(false);
          props.onSaved?.();
          refresh();
        },
      },
    );
  }

  async function startDelete() {
    menuOpen.set(false);
    removal.clearError();
    try {
      const plan = await props.call<SkillDeletePlan>("planDelete", {
        skill: props.skill.path,
      });
      deletePlan.set(plan);
    } catch (cause) {
      showError(cause);
    }
  }

  async function confirmDelete() {
    const plan = deletePlan();
    if (!plan) return;
    await removal.run(
      {
        target: props.target,
        input: { skill: props.skill.path, version: plan.version },
      },
      {
        onSuccess: () => {
          deletePlan.set(undefined);
          props.onDeleted?.();
        },
      },
    );
  }

  async function handleCopyToPersonal() {
    if (!props.onCopyToPersonal || copyBusy()) return;
    const content = file();
    if (!content || content.kind !== "text") return;
    copyBusy.set(true);
    try {
      await props.onCopyToPersonal(props.skill.name, content.text);
    } finally {
      copyBusy.set(false);
    }
  }

  const showingSkillMd = () => isSkillMdPath(fileName());
  const rawContentText = () => {
    const content = file();
    return content?.kind === "text" ? content.text : "";
  };

  return (
    <View
      testID={`next-skills-detail:${props.skill.path}`}
      style={{
        ...row,
        ...grow,
        alignItems: "stretch",
        backgroundColor: c().canvas,
      }}
    >
      {/* Main Reader Column */}
      <View style={{ ...grow, minWidth: 0 }}>
        {/* Flush 44px Toolbar */}
        <View
          style={{
            ...row,
            height: control.touch,
            paddingHorizontal: isPhone() ? space[12] : space[16],
            borderBottomWidth: border.hair,
            borderColor: el().isDark ? el().railBorder : c().border,
            alignItems: "center",
            justifyContent: "space-between",
            gap: space[8],
            flexShrink: 0,
          }}
        >
          {/* Left: phone back, link history back, path breadcrumb, file size */}
          <View
            style={{
              ...row,
              gap: space[8],
              alignItems: "center",
              minWidth: 0,
              flex: 1,
              overflow: "hidden",
            }}
          >
            <If when={isPhone()}>
              <ToolbarChip
                label={uiText("skillBackToList")}
                iconName="back"
                subtle
                onPress={props.onClose}
              />
            </If>
            <If when={history().length > 0}>
              <ToolbarChip
                testID="next-skills-prev-file"
                label="SKILL.md"
                iconName="back"
                subtle
                onPress={previousFile}
              />
            </If>
            <NextText
              variant="caption"
              tone="mutedInk"
              mono
              lines={1}
              style={{ flexShrink: 1, minWidth: 0 }}
            >
              {`${props.skill.name} / ${fileName()}`}
            </NextText>
            <If when={fileSizeText() && !treeOpen()}>
              <NextText
                variant="caption"
                tone="faint"
                mono
                tabular
                style={{ flexShrink: 0 }}
              >
                {fileSizeText()}
              </NextText>
            </If>
          </View>

          {/* Right: /trigger copy, Edit or Copy to Personal, Files · N, Copy path, ⋯ */}
          <View
            style={{
              ...row,
              gap: space[4],
              alignItems: "center",
              flexShrink: 0,
            }}
          >
            <If when={!treeOpen()}>
              <ToolbarChip
                testID="next-skills-trigger-copy"
                label={
                  triggerCopy.flag()
                    ? uiText("skillCopied")
                    : `/${displayName()}`
                }
                mono
                active={triggerCopy.flag()}
                subtle={!triggerCopy.flag()}
                accessibilityLabel={uiText("skillCopyTrigger")}
                onPress={() => triggerCopy.copy(`/${displayName()} `)}
              />
            </If>
            <If when={!isPhone() && !editing()}>
              <If
                when={
                  isWritable() && showingSkillMd() && file()?.kind === "text"
                }
                else={
                  <If when={props.canCopyToPersonal && props.onCopyToPersonal}>
                    <ToolbarChip
                      testID="next-skills-copy-personal"
                      label={uiText("skillCopyToPersonal")}
                      onPress={() => void handleCopyToPersonal()}
                    />
                  </If>
                }
              >
                <ToolbarChip
                  testID="next-skills-edit-btn"
                  label={uiText("skillEdit")}
                  iconName="pencil"
                  onPress={enterEditMode}
                />
              </If>
            </If>
            <If when={hasMultipleFiles()}>
              <ToolbarChip
                testID="next-skills-files-toggle"
                label={`${uiText("skillFilesToggle")} · ${rootFiles().length}`}
                iconName="panel"
                active={treeOpen()}
                expanded={treeOpen()}
                onPress={() => treeToggleOverride.set(!treeOpen())}
              />
            </If>
            <If when={!isPhone()}>
              <View
                testID="next-skills-copy-path"
                role="button"
                focusable
                accessibilityLabel={uiText("skillCopyPath")}
                onPress={() => pathCopy.copy(fullPath())}
                hoverStyle={{ backgroundColor: c().selected }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  width: treeOpen() ? control.sm : undefined,
                  height: control.sm,
                  paddingHorizontal: treeOpen() ? 0 : space[8],
                  borderRadius: radius.md,
                  alignItems: "center",
                  justifyContent: "center",
                  gap: space[4],
                  cursor: "pointer",
                  flexShrink: 0,
                }}
              >
                <KubaiIcon
                  name={pathCopy.flag() ? "check" : "copy"}
                  sm
                  tone="muted"
                />
                <If when={!treeOpen()}>
                  <NextText
                    variant="caption"
                    tone="mutedInk"
                    weight={weight.medium}
                  >
                    {pathCopy.flag()
                      ? uiText("skillCopied")
                      : uiText("skillCopyPath")}
                  </NextText>
                </If>
              </View>
            </If>
            <NextPopover
              open={menuOpen()}
              onOpenChange={menuOpen.set}
              placement="bottom"
              align="end"
              popupStyle={{ width: menuWidth, padding: space[4] }}
              trigger={
                <View
                  testID="next-skills-more-btn"
                  role="button"
                  focusable
                  accessibilityLabel={uiText("skillMoreActions")}
                  accessibilityState={{ expanded: menuOpen() }}
                  onPress={() => menuOpen.set(!menuOpen())}
                  hoverStyle={{ backgroundColor: c().selected }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    width: control.sm,
                    height: control.sm,
                    borderRadius: radius.md,
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                  }}
                >
                  <KubaiIcon name="more" sm tone="muted" />
                </View>
              }
            >
              <View style={{ gap: space[2] }}>
                <If when={rawContentText()}>
                  <View
                    role="menuitem"
                    focusable
                    onPress={() => {
                      mdCopy.copy(rawContentText());
                      menuOpen.set(false);
                    }}
                    hoverStyle={{ backgroundColor: c().selectedSoft }}
                    focusVisibleStyle={focusRing(c(), "inset")}
                    style={{
                      ...row,
                      height: control.md,
                      paddingHorizontal: space[8],
                      borderRadius: radius.sm,
                      gap: space[8],
                      alignItems: "center",
                      cursor: "pointer",
                    }}
                  >
                    <KubaiIcon name="copy" sm tone="muted" />
                    <NextText variant="small">
                      {uiText("skillCopyMarkdown")}
                    </NextText>
                  </View>
                </If>
                <View
                  role="menuitem"
                  focusable
                  onPress={() => {
                    menuOpen.set(false);
                    refresh();
                  }}
                  hoverStyle={{ backgroundColor: c().selectedSoft }}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    height: control.md,
                    paddingHorizontal: space[8],
                    borderRadius: radius.sm,
                    gap: space[8],
                    alignItems: "center",
                    cursor: "pointer",
                  }}
                >
                  <KubaiIcon name="refresh" sm tone="muted" />
                  <NextText variant="small">
                    {uiText("skillReloadReader")}
                  </NextText>
                </View>
                <If when={isWritable()}>
                  <View
                    testID="next-skills-delete-menu-item"
                    role="menuitem"
                    focusable
                    onPress={() => void startDelete()}
                    hoverStyle={{ backgroundColor: c().redFill }}
                    focusVisibleStyle={focusRing(c(), "inset")}
                    style={{
                      ...row,
                      height: control.md,
                      paddingHorizontal: space[8],
                      borderRadius: radius.sm,
                      gap: space[8],
                      alignItems: "center",
                      cursor: "pointer",
                    }}
                  >
                    <KubaiIcon name="archive" sm tone="muted" />
                    <NextText variant="small" style={{ color: c().red }}>
                      {uiText("skillDelete")}
                    </NextText>
                  </View>
                </If>
              </View>
            </NextPopover>
          </View>
        </View>

        {/* Scrollable Editorial Canvas */}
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
            style={{
              width: "100%",
              maxWidth: showingSkillMd()
                ? readerMaxWidth + space[64]
                : undefined,
              alignSelf: "center",
              padding:
                !showingSkillMd() && !editing() && file()?.kind === "text"
                  ? 0
                  : isPhone()
                    ? space[16]
                    : space[32],
              gap:
                !showingSkillMd() && !editing() && file()?.kind === "text"
                  ? 0
                  : space[20],
            }}
          >
            {/* Editorial Hero + Hairline Facts Strip (SKILL.md only) */}
            <If when={showingSkillMd() && !editing()}>
              <View style={{ gap: space[20] }}>
                <View testID="next-skills-hero-title" style={{ gap: space[8] }}>
                  <NextText
                    variant="title"
                    weight={weight.bold}
                    tracking="tight"
                  >
                    {displayName()}
                  </NextText>
                  <NextText
                    variant="body"
                    tone={displayDescription() ? "mutedInk" : "faint"}
                  >
                    {displayDescription() || uiText("skillMissingDescription")}
                  </NextText>
                </View>

                <If when={diagnostics().length > 0 || props.shadowedBy}>
                  <NextStatusBanner
                    testID="next-skills-diagnostics-banner"
                    tone="warning"
                    title={
                      diagnostics().length > 0
                        ? uiText("skillDiagnostics")
                        : uiText("skillReplacedBy", {
                            scope: props.shadowedBy!,
                          })
                    }
                    detail={
                      diagnostics().length > 0
                        ? diagnostics().join(" · ")
                        : undefined
                    }
                    trailing={
                      isWritable() && file()?.kind === "text" ? (
                        <ToolbarChip
                          label={uiText("skillEditFrontmatter")}
                          onPress={enterEditMode}
                        />
                      ) : undefined
                    }
                  />
                </If>

                {/* Hairline Structured Frontmatter Strip */}
                <View
                  style={{
                    borderTopWidth: border.hair,
                    borderBottomWidth: border.hair,
                    borderColor: el().isDark ? el().surfaceBorder : c().border,
                    paddingVertical: space[12],
                    gap: space[8],
                  }}
                >
                  <FactRow label={uiText("skillTriggerLabel")}>
                    <View
                      style={{
                        ...row,
                        gap: space[8],
                        alignItems: "center",
                        flexWrap: "wrap",
                      }}
                    >
                      <NextText variant="caption" mono tone="ink">
                        {`/${displayName()}`}
                      </NextText>
                      <NextText variant="caption" tone="faint">
                        {frontmatter()?.disableModelInvocation
                          ? uiText("skillManualOnly")
                          : uiText("skillAutoAndManual")}
                      </NextText>
                    </View>
                  </FactRow>
                  <FactRow label={uiText("skillOriginLabel")}>
                    <View
                      style={{
                        ...row,
                        gap: space[8],
                        alignItems: "center",
                        flexWrap: "wrap",
                      }}
                    >
                      <NextText variant="caption" tone="mutedInk">
                        {`${props.location} · ${props.scope}`}
                      </NextText>
                      <If when={!isWritable()}>
                        <NextText variant="caption" tone="faint">
                          {uiText("skillReadOnly")}
                        </NextText>
                      </If>
                    </View>
                  </FactRow>
                  <FactRow label={uiText("skillPathLabel")}>
                    <NextText variant="caption" tone="muted" mono lines={1}>
                      {fullPath()}
                    </NextText>
                  </FactRow>
                  <If when={(frontmatter()?.allowedTools.length ?? 0) > 0}>
                    <FactRow label={uiText("skillAllowedToolsLabel")}>
                      <View style={{ ...row, gap: space[4], flexWrap: "wrap" }}>
                        <Each
                          of={frontmatter()!.allowedTools}
                          key={(tool) => tool}
                        >
                          {(tool) => (
                            <View
                              style={{
                                paddingHorizontal: space[4],
                                paddingVertical: space[2],
                                borderRadius: radius.sm,
                                backgroundColor: c().selected,
                              }}
                            >
                              <NextText variant="caption" mono tone="mutedInk">
                                {tool()}
                              </NextText>
                            </View>
                          )}
                        </Each>
                      </View>
                    </FactRow>
                  </If>
                  <If when={frontmatter()?.raw}>
                    <View style={{ paddingTop: space[4], gap: space[8] }}>
                      <View
                        testID="next-skills-yaml-toggle"
                        role="button"
                        focusable
                        accessibilityLabel={uiText("skillYamlRaw")}
                        accessibilityState={{ expanded: metadataOpen() }}
                        onPress={() => metadataOpen.set(!metadataOpen())}
                        hoverStyle={{ backgroundColor: c().selectedSoft }}
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          ...row,
                          alignSelf: "flex-start",
                          alignItems: "center",
                          gap: space[4],
                          paddingHorizontal: space[4],
                          paddingVertical: space[2],
                          borderRadius: radius.sm,
                          cursor: "pointer",
                        }}
                      >
                        <KubaiIcon
                          name={metadataOpen() ? "down" : "right"}
                          sm
                          tone="muted"
                        />
                        <NextText variant="caption" mono tone="faint">
                          {uiText("skillYamlRaw")}
                        </NextText>
                      </View>
                      <If when={metadataOpen()}>
                        <View
                          testID="next-skills-yaml-raw"
                          style={{
                            padding: space[12],
                            borderRadius: radius.md,
                            backgroundColor: el().recessed,
                            borderWidth: border.hair,
                            borderColor: el().isDark
                              ? el().surfaceBorder
                              : c().border,
                          }}
                        >
                          <NextText variant="caption" mono tone="mutedInk">
                            {frontmatter()!.raw}
                          </NextText>
                        </View>
                      </If>
                    </View>
                  </If>
                </View>
              </View>
            </If>

            {/* Inline Edit Mode */}
            <If when={editing()}>
              <View testID="next-skills-editor" style={{ gap: space[16] }}>
                <View
                  style={{
                    ...row,
                    justifyContent: "space-between",
                    alignItems: "center",
                  }}
                >
                  <NextText variant="subtitle" weight={weight.strong}>
                    {uiText("skillEdit")}
                  </NextText>
                  <View style={{ ...row, gap: space[8] }}>
                    <View
                      role="button"
                      focusable
                      accessibilityLabel={uiText("skillCancel")}
                      onPress={() => editing.set(false)}
                      hoverStyle={{ backgroundColor: c().selected }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        height: control.md,
                        paddingHorizontal: space[12],
                        borderRadius: radius.md,
                        alignItems: "center",
                        justifyContent: "center",
                        cursor: "pointer",
                      }}
                    >
                      <NextText
                        variant="small"
                        tone="muted"
                        weight={weight.medium}
                      >
                        {uiText("skillCancel")}
                      </NextText>
                    </View>
                    <View
                      testID="next-skills-save-btn"
                      role="button"
                      focusable={!save.pending()}
                      accessibilityLabel={uiText("skillSave")}
                      onPress={() => void saveEdit()}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        height: control.md,
                        paddingHorizontal: space[12],
                        borderRadius: radius.md,
                        backgroundColor: c().button,
                        alignItems: "center",
                        justifyContent: "center",
                        opacity: save.pending() ? opacity.disabled : 1,
                        cursor: save.pending() ? "default" : "pointer",
                      }}
                    >
                      <NextText
                        variant="small"
                        weight={weight.strong}
                        style={{ color: c().buttonInk }}
                      >
                        {save.pending()
                          ? uiText("skillSaving")
                          : uiText("skillSave")}
                      </NextText>
                    </View>
                  </View>
                </View>

                <If when={saveError()}>
                  <NextStatusBanner tone="danger" title={saveError()} />
                </If>

                <View style={{ gap: space[4] }}>
                  <NextText
                    variant="caption"
                    tone="mutedInk"
                    weight={weight.medium}
                  >
                    {uiText("skillNewNameLabel")}
                  </NextText>
                  <View
                    style={{
                      height: control.md,
                      paddingHorizontal: space[8],
                      borderRadius: radius.lg,
                      ...el().cardStyle,
                      justifyContent: "center",
                    }}
                  >
                    <Input
                      testID="next-skills-edit-name"
                      value={editName()}
                      onChange={({ value }) => editName.set(value)}
                      style={{
                        ...textStyle(type("small")),
                        fontFamily: nextMonoFont,
                        color: c().ink,
                        placeholderColor: c().faint,
                        caretColor: c().ink,
                      }}
                    />
                  </View>
                </View>

                <View style={{ gap: space[4] }}>
                  <NextText
                    variant="caption"
                    tone="mutedInk"
                    weight={weight.medium}
                  >
                    {uiText("skillNewDescLabel")}
                  </NextText>
                  <View
                    style={{
                      paddingHorizontal: space[8],
                      paddingVertical: space[8],
                      borderRadius: radius.lg,
                      ...el().cardStyle,
                    }}
                  >
                    <Input
                      testID="next-skills-edit-desc"
                      multiline
                      value={editDesc()}
                      onChange={({ value }) => editDesc.set(value)}
                      style={{
                        ...textStyle(type("small")),
                        fontFamily: nextSansFont,
                        color: c().ink,
                        placeholderColor: c().faint,
                        caretColor: c().ink,
                        minHeight: space[48],
                      }}
                    />
                  </View>
                </View>

                <View
                  role="switch"
                  focusable
                  accessibilityLabel={uiText("skillDisableModelInvocation")}
                  accessibilityState={{ checked: editManualOnly() }}
                  onPress={() => editManualOnly.set(!editManualOnly())}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    alignItems: "center",
                    justifyContent: "space-between",
                    paddingVertical: space[4],
                    cursor: "pointer",
                  }}
                >
                  <NextText variant="small" tone="mutedInk">
                    {uiText("skillDisableModelInvocation")}
                  </NextText>
                  <View
                    style={{
                      width: toggleWidth,
                      height: toggleHeight,
                      borderRadius: radius.pill,
                      backgroundColor: editManualOnly()
                        ? c().button
                        : c().selected,
                      padding: space[2],
                      alignItems: editManualOnly() ? "flex-end" : "flex-start",
                      justifyContent: "center",
                    }}
                  >
                    <View
                      style={{
                        width: toggleKnobSize,
                        height: toggleKnobSize,
                        borderRadius: radius.pill,
                        backgroundColor: editManualOnly()
                          ? c().buttonInk
                          : c().canvas,
                      }}
                    />
                  </View>
                </View>

                <If when={editExtraMeta()}>
                  <View style={{ gap: space[4] }}>
                    <View
                      role="button"
                      focusable
                      accessibilityState={{ expanded: editYamlOpen() }}
                      onPress={() => editYamlOpen.set(!editYamlOpen())}
                      style={{
                        ...row,
                        gap: space[4],
                        alignSelf: "flex-start",
                        cursor: "pointer",
                      }}
                    >
                      <KubaiIcon
                        name={editYamlOpen() ? "down" : "right"}
                        sm
                        tone="muted"
                      />
                      <NextText variant="caption" mono tone="faint">
                        {uiText("skillYamlRaw")}
                      </NextText>
                    </View>
                    <If when={editYamlOpen()}>
                      <View
                        style={{
                          padding: space[8],
                          borderRadius: radius.md,
                          backgroundColor: el().recessed,
                          borderWidth: border.hair,
                          borderColor: c().border,
                        }}
                      >
                        <NextText variant="caption" mono tone="muted">
                          {editExtraMeta()}
                        </NextText>
                      </View>
                    </If>
                  </View>
                </If>

                <View style={{ gap: space[4] }}>
                  <NextText
                    variant="caption"
                    tone="mutedInk"
                    weight={weight.medium}
                  >
                    {uiText("skillBodyLabel")}
                  </NextText>
                  <View
                    style={{
                      padding: space[12],
                      borderRadius: radius.lg,
                      backgroundColor: el().recessed,
                      borderWidth: border.hair,
                      borderColor: el().isDark
                        ? el().surfaceBorder
                        : c().border,
                    }}
                  >
                    <Input
                      testID="next-skills-edit-body"
                      multiline
                      value={editBody()}
                      onChange={({ value }) => editBody.set(value)}
                      style={{
                        ...textStyle(type("small")),
                        fontFamily: nextMonoFont,
                        color: c().ink,
                        placeholderColor: c().faint,
                        caretColor: c().ink,
                        minHeight: editorMinHeight,
                      }}
                    />
                  </View>
                </View>
              </View>
            </If>

            {/* File Content (Markdown or Monospace Code Viewer) */}
            <If when={!editing()}>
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
            </If>
          </View>
        </NextScroll>
      </View>

      {/* Right-docked 200px Hierarchical Bundle FileTree */}
      <If when={treeOpen()}>
        <NextSkillFileTree
          rootEntries={rootFiles()}
          selected={fileName()}
          loadDirectory={listDirectory}
          refreshKey={retry()}
          onRead={(path) => {
            history.set([]);
            void read(path);
          }}
        />
      </If>

      {/* Delete Confirmation Modal (wired to planDelete + delete) */}
      <If when={deletePlan()}>
        {(plan) => (
          <Modal
            testID="next-skills-delete-modal"
            title={uiText("skillDeleteTitle", { name: plan().name })}
            width={confirmModalWidth}
            dismissible={!removal.pending()}
            onClose={() => deletePlan.set(undefined)}
            footer={
              <View
                style={{
                  ...row,
                  justifyContent: "flex-end",
                  gap: space[8],
                  width: "100%",
                }}
              >
                <View
                  role="button"
                  focusable
                  accessibilityLabel={uiText("skillCancel")}
                  onPress={() => {
                    if (!removal.pending()) deletePlan.set(undefined);
                  }}
                  hoverStyle={{ backgroundColor: c().selected }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: removal.pending() ? "default" : "pointer",
                  }}
                >
                  <NextText variant="small" tone="muted" weight={weight.medium}>
                    {uiText("skillCancel")}
                  </NextText>
                </View>
                <View
                  testID="next-skills-delete-confirm"
                  role="button"
                  focusable={!removal.pending()}
                  accessibilityLabel={uiText("skillDeleteConfirm")}
                  onPress={() => void confirmDelete()}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    backgroundColor: c().red,
                    alignItems: "center",
                    justifyContent: "center",
                    opacity: removal.pending() ? opacity.disabled : 1,
                    cursor: removal.pending() ? "default" : "pointer",
                  }}
                >
                  <NextText
                    variant="small"
                    weight={weight.strong}
                    style={{ color: c().canvas }}
                  >
                    {uiText("skillDeleteConfirm")}
                  </NextText>
                </View>
              </View>
            }
          >
            <View style={{ gap: space[12] }}>
              <NextText variant="small" tone="mutedInk">
                {uiText("skillDeleteCount", {
                  count: String(plan().count),
                  path: plan().path,
                })}
              </NextText>
              <If when={plan().shared}>
                <NextText variant="small" tone="muted">
                  {uiText("skillDeleteSharedNote")}
                </NextText>
              </If>
              <NextText variant="caption" tone="faint">
                {uiText("skillDeleteIrreversible")}
              </NextText>
              <If when={deleteError()}>
                <NextStatusBanner tone="danger" title={deleteError()} />
              </If>
            </View>
          </Modal>
        )}
      </If>
    </View>
  );
}

/** Editorial detail view for plugin-bundled skills (which are read-only summaries). */
export function NextPluginSkillDetail(props: {
  name: string;
  description: string;
  pluginName: string;
  pluginEnabled: boolean;
  shadowedBy?: string;
  canCopyToPersonal?: boolean;
  onCopyToPersonal?: (name: string, description: string) => Promise<void>;
  onOpenPlugin: (pluginName: string) => void;
  onClose: () => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;
  const triggerCopy = useCopyFlag();
  const copyBusy = signal(false);

  async function handleCopy() {
    if (!props.onCopyToPersonal || copyBusy()) return;
    copyBusy.set(true);
    try {
      await props.onCopyToPersonal(props.name, props.description);
    } finally {
      copyBusy.set(false);
    }
  }

  return (
    <View
      testID={`next-skills-plugin-detail:${props.pluginName}:${props.name}`}
      style={{ ...grow, backgroundColor: c().canvas }}
    >
      {/* Flush 44px Toolbar */}
      <View
        style={{
          ...row,
          height: control.touch,
          paddingHorizontal: isPhone() ? space[12] : space[16],
          borderBottomWidth: border.hair,
          borderColor: el().isDark ? el().railBorder : c().border,
          alignItems: "center",
          justifyContent: "space-between",
          gap: space[8],
          flexShrink: 0,
        }}
      >
        <View
          style={{
            ...row,
            gap: space[8],
            alignItems: "center",
            minWidth: 0,
            flex: 1,
          }}
        >
          <If when={isPhone()}>
            <ToolbarChip
              label={uiText("skillBackToList")}
              iconName="back"
              subtle
              onPress={props.onClose}
            />
          </If>
          <NextText variant="caption" tone="mutedInk" mono lines={1}>
            {`${props.pluginName} / ${props.name}`}
          </NextText>
        </View>
        <View
          style={{ ...row, gap: space[4], alignItems: "center", flexShrink: 0 }}
        >
          <ToolbarChip
            testID="next-skills-trigger-copy"
            label={
              triggerCopy.flag() ? uiText("skillCopied") : `/${props.name}`
            }
            mono
            active={triggerCopy.flag()}
            subtle={!triggerCopy.flag()}
            accessibilityLabel={uiText("skillCopyTrigger")}
            onPress={() => triggerCopy.copy(`/${props.name} `)}
          />
          <If when={props.canCopyToPersonal && props.onCopyToPersonal}>
            <ToolbarChip
              testID="next-skills-copy-personal"
              label={uiText("skillCopyToPersonal")}
              onPress={() => void handleCopy()}
            />
          </If>
          <ToolbarChip
            testID="next-skills-open-plugin"
            label={uiText("skillOpenPlugin")}
            iconName="external"
            subtle
            onPress={() => props.onOpenPlugin(props.pluginName)}
          />
        </View>
      </View>

      <NextScroll style={{ ...grow }} scrollbar={false}>
        <View
          style={{
            width: "100%",
            maxWidth: readerMaxWidth + space[64],
            alignSelf: "center",
            padding: isPhone() ? space[16] : space[32],
            gap: space[20],
          }}
        >
          <View testID="next-skills-hero-title" style={{ gap: space[8] }}>
            <NextText variant="title" weight={weight.bold} tracking="tight">
              {props.name}
            </NextText>
            <NextText
              variant="body"
              tone={props.description ? "mutedInk" : "faint"}
            >
              {props.description || uiText("skillMissingDescription")}
            </NextText>
          </View>

          <If when={props.shadowedBy || !props.pluginEnabled}>
            <NextStatusBanner
              tone="warning"
              title={
                props.shadowedBy
                  ? uiText("skillReplacedBy", { scope: props.shadowedBy })
                  : uiText("skillPluginDisabledNote", {
                      plugin: props.pluginName,
                    })
              }
            />
          </If>

          <View
            style={{
              borderTopWidth: border.hair,
              borderBottomWidth: border.hair,
              borderColor: el().isDark ? el().surfaceBorder : c().border,
              paddingVertical: space[12],
              gap: space[8],
            }}
          >
            <FactRow label={uiText("skillTriggerLabel")}>
              <View style={{ ...row, gap: space[8], alignItems: "center" }}>
                <NextText variant="caption" mono tone="ink">
                  {`/${props.name}`}
                </NextText>
                <NextText variant="caption" tone="faint">
                  {uiText("skillAutoAndManual")}
                </NextText>
              </View>
            </FactRow>
            <FactRow label={uiText("skillOriginLabel")}>
              <View style={{ ...row, gap: space[8], alignItems: "center" }}>
                <View
                  role="button"
                  focusable
                  onPress={() => props.onOpenPlugin(props.pluginName)}
                  hoverStyle={{ backgroundColor: c().selectedSoft }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    borderRadius: radius.sm,
                    paddingHorizontal: space[2],
                    cursor: "pointer",
                  }}
                >
                  <NextText
                    variant="caption"
                    style={{ color: c().blue }}
                    weight={weight.medium}
                  >
                    {`Plugin · ${props.pluginName}`}
                  </NextText>
                </View>
                <NextText variant="caption" tone="faint">
                  {uiText("skillReadOnly")}
                </NextText>
              </View>
            </FactRow>
          </View>

          <NextText variant="small" tone="muted">
            {uiText("skillPluginBundleNote", { plugin: props.pluginName })}
          </NextText>
        </View>
      </NextScroll>
    </View>
  );
}
