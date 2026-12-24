import type {
  AgentView,
  ArtifactView,
  BoardTaskView,
} from "@eta/client-contracts";
import type { ViewRef } from "nsh";
import type {
  ActionId,
  PaletteAction,
  PaletteItem,
  Scope,
  SectionKey,
} from "../../shared/search/model";
import type { KubaiIconName } from "../ui/kubai-icon";
import {
  cleanup,
  effect,
  keymap,
  Overlay,
  platform,
  signal,
  Text,
  View,
  windowSize,
} from "nsh";
import { Input } from "nsh/base";
import { floatingMaterial } from "../../desktop/material";
import { localizedText, uiText } from "../../i18n";
import { follow, relativeTime, useHost } from "../../services/host";
import { highlightParts } from "../../shared/artifact-filter";
import { registerBackHandler } from "../../shared/back-handler";
import { createDismissable } from "../../shared/dismissable";
import { NEXT_PHONE_WIDTH } from "../../shared/next-responsive";
import { touchScreen } from "../../shared/pointer";
import { overlaySafeInsets } from "../../shared/safe-area";
import { messageSearchOf } from "../../shared/search/message-search";
import {
  jumpSection,
  moveSelection,
  paletteSections,
  readPrefix,
  rowsOf,
} from "../../shared/search/model";
import { recentPlaces } from "../../shared/search/recent";
import {
  colors,
  fill,
  focusRing,
  fontFamily,
  Fonts,
  nextElevation,
  nextSansFont,
  row,
} from "../../shared/theme";
import {
  border,
  control,
  icon,
  layer,
  opacity,
  radius,
  space,
  weight,
} from "../../shared/tokens";
import {
  KubaiIcon,
  NextChromeText,
  NextScroll,
  NextText,
  TaskGlyph,
  WinkfoldAvatar,
} from "../ui";

export type NextActionId =
  | ActionId
  | "go-captain"
  | "go-pending"
  | "go-tasks"
  | "go-routines"
  | "go-plugins"
  | "go-usage";

// design-value: desktop quick-switcher dialog geometry (matches legacy paletteTop & max results height)
const paletteWidth = 600;
const paletteTop = 88;
const resultsMaxHeight = 440;
const searchInputFontSize = 15;
const rowAvatarSize = 20;
const snippetBeforeDesktop = 10;
// design-value: the indexing note's 2px progress bar (the legacy palette's mark width)
const noteMarkHeight = 2;

export interface NextSearchPaletteHandlers {
  onGroup: (id: string) => void;
  onTask: (id: string) => void;
  onMessage: (conversationId: string, seq: number) => void;
  onAgent: (agent: AgentView) => void;
  onArtifact: (artifact: ArtifactView) => void;
  onAction: (id: NextActionId) => void;
  onCreateTask: (title: string) => void;
}

function nextActions(): PaletteAction<NextActionId>[] {
  return [
    {
      id: "go-captain",
      title: localizedText("Go to Captain", "前往 Captain"),
      words: localizedText("captain direct chat 船长", "captain direct chat"),
    },
    {
      id: "go-pending",
      title: localizedText("Go to Pending", "前往待处理"),
      words: localizedText("pending inbox approvals 待处理", "pending inbox"),
    },
    {
      id: "go-tasks",
      title: localizedText("Go to Tasks", "前往任务"),
      words: localizedText("tasks board 任务", "tasks board"),
    },
    {
      id: "go-routines",
      title: localizedText("Go to Automations", "前往自动化"),
      words: localizedText(
        "automations routines 自动化",
        "automations routines",
      ),
    },
    {
      id: "go-plugins",
      title: localizedText("Go to Plugins", "前往插件"),
      words: localizedText("plugins market 插件", "plugins market"),
    },
    {
      id: "go-usage",
      title: localizedText("Go to Usage", "前往用量"),
      words: localizedText("usage spend tokens 用量", "usage spend tokens"),
    },
    {
      id: "switch-host",
      title: localizedText("Switch host…", "切换主机…"),
      words: localizedText("切换主机 hosts", "switch host hosts"),
    },
    {
      id: "settings",
      title: localizedText("Open Settings", "打开设置"),
      words: localizedText("设置 preferences", "settings preferences"),
    },
    {
      id: "appearance",
      title: localizedText(
        "Settings · Appearance (theme, fonts)",
        "设置 · 外观（主题、字体）",
      ),
      words: localizedText(
        "外观 主题 字体 dark light",
        "appearance theme fonts dark light",
      ),
    },
    {
      id: "machines",
      title: localizedText("Settings · Machines", "设置 · 机器"),
      words: localizedText("机器 daemon", "machines daemon"),
    },
    {
      id: "new-task",
      title: localizedText("New task", "新建任务"),
      words: localizedText("新建任务 create task", "new task create"),
    },
    {
      id: "new-group",
      title: localizedText("New group", "新建群组"),
      words: localizedText("新建群组 create group chat", "new group chat"),
    },
  ];
}

const actionIcons: Record<NextActionId, KubaiIconName> = {
  "new-task": "tasks",
  "new-group": "plus",
  "switch-host": "link",
  settings: "settings",
  appearance: "sliders",
  machines: "monitor",
  "go-captain": "captain",
  "go-pending": "bell",
  "go-tasks": "tasks",
  "go-routines": "routines",
  "go-plugins": "plugins",
  "go-usage": "usage",
};

const scopeChips: { scope: Scope; label: () => string }[] = [
  { scope: "all", label: () => localizedText("All", "全部") },
  { scope: "tasks", label: () => localizedText("# Tasks", "# 任务") },
  { scope: "agents", label: () => localizedText("@ Agents", "@ 智能体") },
  { scope: "messages", label: () => uiText("searchMessages") },
  { scope: "artifacts", label: () => "Artifact" },
  { scope: "actions", label: () => localizedText("> Actions", "> 动作") },
];

const scopeName = (scope: Scope) =>
  scopeChips.find((chip) => chip.scope === scope)!.label();

function sectionTitle(key: SectionKey): string {
  switch (key) {
    case "recent":
      return localizedText("Recent", "最近");
    case "groups":
      return localizedText("Groups", "群组");
    case "tasks":
      return localizedText("Tasks", "任务");
    case "archived-tasks":
      return localizedText("Archived", "已归档");
    case "agents":
      return localizedText("Agents", "智能体");
    case "artifacts":
      return "Artifact";
    case "messages":
      return uiText("searchMessages");
    case "actions":
      return localizedText("Actions", "动作");
    case "try":
      return localizedText("Try", "试试");
  }
}

const sectionScope: Partial<Record<SectionKey, Scope>> = {
  tasks: "tasks",
  agents: "agents",
  artifacts: "artifacts",
  messages: "messages",
};

function LitText(props: {
  text: string;
  query: string;
  match?: [number, number];
  variant?: "small" | "caption";
  weight?: number;
  lines?: number;
}) {
  const c = colors();
  const fonts = Fonts();
  const parts = () => {
    if (props.match) {
      const [start, end] = props.match;
      if (start >= 0 && end > start && end <= props.text.length) {
        const out: { text: string; match: boolean }[] = [];
        if (start > 0)
          out.push({ text: props.text.slice(0, start), match: false });
        out.push({ text: props.text.slice(start, end), match: true });
        if (end < props.text.length)
          out.push({ text: props.text.slice(end), match: false });
        return out;
      }
    }
    return highlightParts(props.text, props.query);
  };

  return (
    <NextText
      variant={props.variant ?? "small"}
      weight={props.weight}
      lines={props.lines ?? 1}
      style={{ flex: 1, minWidth: 0 }}
    >
      <Each of={parts()}>
        {(part) =>
          part().match ? (
            <Text
              style={{
                color: c().blue,
                fontWeight: weight.bold,
                fontFamily: fontFamily(
                  fonts().interface || nextSansFont,
                  "bold",
                ),
              }}
            >
              {part().text}
            </Text>
          ) : (
            part().text
          )
        }
      </Each>
    </NextText>
  );
}

function PaletteRow(props: {
  item: PaletteItem<NextActionId>;
  query: string;
  selected: boolean;
  onPress: () => void;
  onHover: () => void;
  attach: (node: ViewRef | null) => void;
}) {
  const c = colors();
  const host = useHost();

  const content = () => {
    const item = props.item;
    switch (item.kind) {
      case "group":
        return (
          <>
            <KubaiIcon name="chat" sm />
            <LitText
              text={item.group.name}
              query={props.query}
              weight={weight.medium}
            />
            <If when={item.group.archived}>
              <View
                testID="next-search-row-archived"
                style={{
                  paddingHorizontal: space[4],
                  borderWidth: border.hair,
                  borderColor: c().border,
                  borderRadius: radius.sm,
                  flexShrink: 0,
                }}
              >
                <NextText variant="caption" tone="muted">
                  {localizedText("Archived", "已归档")}
                </NextText>
              </View>
            </If>
            <NextText variant="caption" tone="faint" mono tabular>
              {relativeTime(
                Math.max(item.group.lastMessageAt ?? 0, item.group.updatedAt),
              )}
            </NextText>
          </>
        );
      case "task":
        return (
          <>
            <TaskGlyph status={item.task.status} size={icon.sm} />
            <NextText variant="caption" tone="faint" mono>
              {`#${item.task.number}`}
            </NextText>
            <LitText
              text={item.task.title}
              query={props.query}
              weight={weight.medium}
            />
            <If when={item.archived}>
              <NextText variant="caption" tone="faint">
                {localizedText("Archived", "已归档")}
              </NextText>
            </If>
          </>
        );
      case "agent":
        return (
          <>
            <WinkfoldAvatar id={item.agent.id} size={rowAvatarSize} />
            <LitText
              text={item.agent.name}
              query={props.query}
              weight={weight.medium}
            />
            <NextText variant="caption" tone="faint" mono>
              {item.agent.runtime}
            </NextText>
          </>
        );
      case "artifact":
        return (
          <>
            <KubaiIcon name="artifact" sm />
            <LitText
              text={item.artifact.title}
              query={props.query}
              weight={weight.medium}
            />
            <NextText variant="caption" tone="faint" mono tabular>
              {relativeTime(item.artifact.updatedAt)}
            </NextText>
          </>
        );
      case "message": {
        const convName =
          host.conversation(item.hit.conversationId)?.name ??
          item.hit.conversationId;
        return (
          <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
            <View
              style={{ ...row, justifyContent: "space-between", gap: space[8] }}
            >
              <NextText
                variant="caption"
                tone="muted"
                weight={weight.medium}
                lines={1}
                style={{ flex: 1, minWidth: 0 }}
              >
                {convName}
              </NextText>
              <If when={item.hit.archived}>
                <NextText
                  variant="caption"
                  tone="faint"
                  style={{ flexShrink: 0 }}
                >
                  {localizedText("Archived", "已归档")}
                </NextText>
              </If>
              <NextText
                variant="caption"
                tone="faint"
                mono
                tabular
                style={{ flexShrink: 0 }}
              >
                {relativeTime(item.hit.createdAt)}
              </NextText>
            </View>
            <LitText
              text={item.hit.snippet.text}
              query={props.query}
              match={item.hit.snippet.match}
              variant="small"
            />
          </View>
        );
      }
      case "all-messages":
        return (
          <>
            <KubaiIcon name="search" sm />
            <NextText variant="small" tone="mutedInk" style={{ flex: 1 }}>
              {localizedText("View all message matches…", "查看全部消息匹配…")}
            </NextText>
            <KubaiIcon name="right" sm />
          </>
        );
      case "action":
        return (
          <>
            <KubaiIcon name={actionIcons[item.action.id]} sm />
            <LitText
              text={item.action.title}
              query={props.query}
              weight={weight.medium}
            />
          </>
        );
      case "create-task":
        return (
          <>
            <KubaiIcon name="plus" sm />
            <NextText
              variant="small"
              tone="ink"
              style={{ flex: 1, minWidth: 0 }}
              lines={1}
            >
              {localizedText(
                `New task “${item.title}”`,
                `新建任务「${item.title}」`,
              )}
            </NextText>
          </>
        );
    }
  };

  return (
    <View
      ref={props.attach}
      testID={`next-search-row-${props.item.id}`}
      role="option"
      accessibilityState={{ selected: props.selected }}
      onPress={props.onPress}
      onMouseEnter={props.onHover}
      style={{
        ...row,
        gap: space[8],
        paddingVertical: space[8],
        paddingHorizontal: space[12],
        marginHorizontal: space[8],
        borderRadius: radius.md,
        backgroundColor: props.selected ? c().selected : "transparent",
        cursor: "pointer",
      }}
    >
      {content()}
    </View>
  );
}

/**
 * Global `Cmd/Ctrl + K` Quick Switcher & Search Modal for `NextWorkspace`.
 * Reuses pure search ranking, recent places, and message search session from `src/shared/search/`.
 */
export function NextSearchPalette(
  props: NextSearchPaletteHandlers & {
    onClose: () => void;
  },
) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();

  follow(() => "artifacts");
  const search = messageSearchOf(host, {
    snippetBefore: snippetBeforeDesktop,
  });
  cleanup(() => search.dispose());
  effect(() => {
    if (host.can("conversations.search")) search.refresh();
  });

  const close = () => props.onClose();

  createDismissable({ onDismiss: close });
  registerBackHandler({
    priority: "overlay",
    onBack: () => {
      close();
      return true;
    },
  });

  const scope = signal<Scope>("all");
  const input = signal("");
  const query = () => input().trim();
  const wantsMessages = () => scope() === "all" || scope() === "messages";

  effect(() => {
    search.setQuery(wantsMessages() ? query() : "");
  });

  function typed(value: string) {
    if (scope() === "all") {
      const read = readPrefix(value);
      if (read.scope) {
        scope.set(read.scope);
        input.set(value);
        setTimeout(() => input.set(read.query), 0);
        return;
      }
    }
    input.set(value);
  }

  const searchingMessages = () =>
    wantsMessages() &&
    (search.phase() === "waiting" || search.phase() === "loading");

  const sections = () =>
    paletteSections<NextActionId>(
      {
        groups: host.conversations().filter((group) => group.kind === "group"),
        tasks: host.tasks(),
        archivedTasks: host.list<BoardTaskView>("tasks", "archived"),
        agents: host.people(),
        artifacts: host.artifacts(),
        actions: nextActions(),
        recent: recentPlaces(),
        hits: search.hits(),
        moreHits: search.more(),
        searchingMessages:
          searchingMessages() ||
          (wantsMessages() &&
            ["short", "failed", "long"].includes(search.phase())),
      },
      scope(),
      query(),
    );

  const rows = () => rowsOf(sections());
  const picked = signal<string | undefined>(undefined);
  const selected = () => {
    const list = rows();
    return list.find((item) => item.id === picked()) ?? list[0];
  };

  effect(() => {
    void scope();
    void query();
    picked.set(undefined);
  });

  const refs = new Map<string, ViewRef>();
  function reveal(id: string | undefined) {
    if (id) refs.get(id)?.reveal({ vertical: "nearest", animated: false });
  }
  function move(step: number) {
    const next = moveSelection(rows(), selected()?.id, step);
    picked.set(next);
    reveal(next);
  }
  function jump(step: 1 | -1) {
    const next = jumpSection(sections(), selected()?.id, step);
    picked.set(next);
    reveal(next);
  }

  let chosen = false;
  function choose(item: PaletteItem<NextActionId> | undefined, stay = false) {
    if (!item || chosen) return;
    if (item.kind === "all-messages") {
      scope.set("messages");
      return;
    }
    if (!(stay && item.kind === "message")) chosen = true;
    switch (item.kind) {
      case "group":
        props.onGroup(item.group.id);
        break;
      case "task":
        props.onTask(item.task.id);
        break;
      case "agent":
        props.onAgent(item.agent);
        break;
      case "artifact":
        props.onArtifact(item.artifact);
        break;
      case "message":
        props.onMessage(item.hit.conversationId, item.hit.seq);
        if (stay) return;
        break;
      case "action":
        props.onAction(item.action.id);
        break;
      case "create-task":
        props.onCreateTask(item.title);
        break;
    }
    close();
  }

  keymap.bind(
    { down: () => move(1), up: () => move(-1) },
    { when: "always", repeat: true },
  );
  keymap.bind(
    { tab: () => jump(1), "shift+tab": () => jump(-1) },
    { when: "always" },
  );
  keymap.bind(
    {
      enter: () => choose(selected()),
      "mod+enter": () => choose(selected(), true),
      "mod+k": close,
    },
    { when: "always" },
  );
  effect(() => {
    if (scope() === "all" || input() !== "") return;
    cleanup(
      keymap.bind("backspace", () => scope.set("all"), { when: "always" }),
    );
  });

  let inputRef: ViewRef | undefined;
  function narrow(next: Scope) {
    scope.set(next);
    inputRef?.focus();
  }

  const empty = () =>
    query() !== "" && sections().every((section) => section.key === "try");

  const placeholder = () =>
    localizedText(
      "Jump to chats, tasks, pages, or type > for actions…",
      "快速跳转群组、任务、页面，或输入 > 执行动作…",
    );

  const insets = overlaySafeInsets();
  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;
  const preventIosZoom = platform.os === "web" && touchScreen;
  // design-value: iOS Safari auto-zooms web inputs smaller than 16px on focus
  const inputFontSize = () =>
    preventIosZoom || isPhone()
      ? Math.max(16, searchInputFontSize)
      : searchInputFontSize;
  const topPad = () =>
    isPhone()
      ? insets().top + space[8]
      : Math.max(paletteTop, insets().top + space[8]);
  const bottomPad = () => insets().bottom + space[12];
  const sidePad = () => (isPhone() ? space[12] : space[24]);
  const maxResultsHeight = () => {
    // Reserve space for the 48px search input row + ~48px scope chip row + desktop footer hints
    const chromeHeight = space[48] + space[48] + (isPhone() ? 0 : control.md);
    const available =
      windowSize().height - topPad() - bottomPad() - chromeHeight;
    return Math.max(space[64], Math.min(resultsMaxHeight, available));
  };

  return (
    <Overlay style={fill}>
      <View
        style={{
          ...fill,
          zIndex: layer.modal,
          alignItems: "center",
          paddingTop: topPad(),
          paddingBottom: bottomPad(),
          paddingLeft: insets().left + sidePad(),
          paddingRight: insets().right + sidePad(),
        }}
      >
        <View
          testID="next-search-palette-backdrop"
          style={{
            ...fill,
            backgroundColor: nextElevation(c()).scrim,
          }}
          onPress={close}
        />

        <View
          testID="next-search-palette"
          role="dialog"
          accessibilityLabel={uiText("search")}
          style={{
            width: paletteWidth,
            maxWidth: "100%",
            maxHeight: "100%",
            ...nextElevation(c()).popoverStyle,
            ...floatingMaterial(nextElevation(c()).popover, c().ink),
            borderRadius: radius.lg,
            overflow: "hidden",
          }}
        >
          {/* Search input row */}
          <View
            style={{
              ...row,
              height: space[48],
              paddingHorizontal: space[16],
              gap: space[8],
              borderBottomWidth: 1,
              borderColor: c().border,
              flexShrink: 0,
            }}
          >
            <KubaiIcon name="search" sm />
            <If when={scope() !== "all"}>
              <NextChromeText>
                <View
                  testID="next-search-scope-pill"
                  role="button"
                  accessibilityLabel={scopeName(scope())}
                  onPress={() => narrow("all")}
                  style={{
                    ...row,
                    gap: space[4],
                    paddingVertical: space[2],
                    paddingHorizontal: space[8],
                    borderRadius: radius.sm,
                    backgroundColor: c().selected,
                    cursor: "pointer",
                  }}
                >
                  <NextText variant="caption" weight={weight.medium}>
                    {scopeName(scope())}
                  </NextText>
                  <KubaiIcon name="close" sm />
                </View>
              </NextChromeText>
            </If>
            <Input
              ref={(node) => {
                inputRef = node ?? undefined;
              }}
              testID="next-search-palette-input"
              accessibilityLabel={uiText("search")}
              value={input()}
              placeholder={placeholder()}
              autoFocus
              submitBehavior="submit"
              onSubmit={() => choose(selected())}
              onChange={({ value }) => typed(value)}
              style={{
                flex: 1,
                height: "100%",
                color: c().ink,
                placeholderColor: c().faint,
                caretColor: c().ink,
                fontSize: inputFontSize(),
                fontFamily: fontFamily(
                  fonts().interface || nextSansFont,
                  "regular",
                ),
              }}
            />
            <View
              style={{
                paddingVertical: space[2],
                paddingHorizontal: space[4],
                borderRadius: radius.sm,
                ...nextElevation(c()).surfaceStyle,
              }}
            >
              <NextText variant="caption" tone="muted" mono>
                {keymap.label("mod+k")}
              </NextText>
            </View>
          </View>

          {/* Scope filter chips */}
          <NextChromeText>
            <View
              style={{
                ...row,
                flexWrap: "wrap",
                gap: space[4],
                paddingVertical: space[8],
                paddingHorizontal: space[12],
                borderBottomWidth: 1,
                borderColor: c().border,
                backgroundColor: nextElevation(c()).recessed,
                flexShrink: 0,
              }}
            >
              <Each of={scopeChips} key={(chip) => chip.scope}>
                {(chip) => {
                  const active = () => scope() === chip().scope;
                  return (
                    <View
                      testID={`next-search-chip-${chip().scope}`}
                      role="button"
                      accessibilityLabel={chip().label()}
                      accessibilityState={{ selected: active() }}
                      onPress={() => narrow(chip().scope)}
                      hoverStyle={
                        active()
                          ? undefined
                          : { backgroundColor: nextElevation(c()).cardHover }
                      }
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        paddingVertical: space[2],
                        paddingHorizontal: space[8],
                        borderRadius: radius.sm,
                        ...(active()
                          ? nextElevation(c()).cardStyle
                          : nextElevation(c()).cardGhostStyle),
                        cursor: "pointer",
                      }}
                    >
                      <NextText
                        variant="caption"
                        tone={active() ? "ink" : "muted"}
                        weight={weight.medium}
                      >
                        {chip().label()}
                      </NextText>
                    </View>
                  );
                }}
              </Each>
            </View>
          </NextChromeText>

          {/* Results list */}
          <NextChromeText>
            <NextScroll
              testID="next-search-palette-results"
              style={{
                maxHeight: maxResultsHeight(),
                flexShrink: 1,
                minHeight: 0,
              }}
              contentStyle={{ paddingVertical: space[8], gap: space[4] }}
              scrollbar={false}
              onScroll={(event) => {
                if (scope() !== "messages") return;
                const ahead = event.size.height;
                if (event.offset.y + ahead * 2 >= event.contentSize.height)
                  search.next();
              }}
            >
              <If when={empty()}>
                <View
                  style={{
                    alignItems: "center",
                    gap: space[4],
                    paddingVertical: space[24],
                    paddingHorizontal: space[16],
                  }}
                >
                  <NextText variant="small" tone="muted">
                    {localizedText(
                      `Nothing matches “${query()}”`,
                      `没有找到「${query()}」`,
                    )}
                  </NextText>
                </View>
              </If>

              <Each of={sections()} key={(section) => section.key}>
                {(section) => (
                  <View style={{ gap: space[2] }}>
                    <View
                      style={{
                        ...row,
                        justifyContent: "space-between",
                        paddingTop: space[8],
                        paddingBottom: space[2],
                        paddingHorizontal: space[16],
                      }}
                    >
                      <View style={{ ...row, gap: space[4] }}>
                        <NextText
                          variant="caption"
                          tone="faint"
                          mono
                          weight={weight.strong}
                          tracking="caps"
                          style={{ textTransform: "uppercase" }}
                        >
                          {sectionTitle(section().key)}
                        </NextText>
                        <If
                          when={
                            section().key !== "recent" &&
                            section().key !== "actions" &&
                            section().key !== "try" &&
                            section().items.length > 0
                          }
                        >
                          <NextText variant="caption" tone="faint" mono>
                            {`${section().count ?? section().items.length}${section().more ? "+" : ""}`}
                          </NextText>
                        </If>
                      </View>
                      <If
                        when={
                          scope() === "all" &&
                          sectionScope[section().key] &&
                          ((section().count ?? 0) >
                            section().items.filter(
                              (item) => item.kind !== "all-messages",
                            ).length ||
                            section().more)
                        }
                      >
                        <View
                          role="button"
                          accessibilityLabel={
                            section().more
                              ? localizedText(
                                  `All ${sectionTitle(section().key)}`,
                                  `全部${section().key === "artifacts" ? " " : ""}${sectionTitle(section().key)}`,
                                )
                              : localizedText(
                                  `All ${section().count} ${sectionTitle(section().key)}`,
                                  `全部 ${section().count} 条${sectionTitle(section().key)}`,
                                )
                          }
                          onPress={() => narrow(sectionScope[section().key]!)}
                          hoverStyle={{ opacity: opacity.muted }}
                          style={{ cursor: "pointer" }}
                        >
                          <NextText variant="caption" tone="mutedInk">
                            {section().more
                              ? localizedText("All ›", "全部 ›")
                              : localizedText(
                                  `All ${section().count} ›`,
                                  `全部 ${section().count} 条 ›`,
                                )}
                          </NextText>
                        </View>
                      </If>
                    </View>

                    <Each of={section().items} key={(item) => item.id}>
                      {(item) => (
                        <PaletteRow
                          item={item()}
                          query={query()}
                          selected={selected()?.id === item().id}
                          onPress={() => choose(item())}
                          onHover={() => picked.set(item().id)}
                          attach={(node) => {
                            if (node) refs.set(item().id, node);
                            else refs.delete(item().id);
                          }}
                        />
                      )}
                    </Each>
                  </View>
                )}
              </Each>

              <If when={wantsMessages() && search.phase() === "short"}>
                <View
                  style={{
                    paddingHorizontal: space[16],
                    paddingVertical: space[4],
                  }}
                >
                  <NextText variant="caption" tone="muted">
                    {localizedText(
                      "Type one more character to search messages (one Chinese character is enough)",
                      "至少输入 2 个字符再搜消息（单个汉字可以）",
                    )}
                  </NextText>
                </View>
              </If>
              <If when={searchingMessages() && search.hits().length === 0}>
                <View
                  style={{
                    paddingHorizontal: space[16],
                    paddingVertical: space[4],
                  }}
                >
                  <NextText variant="caption" tone="muted">
                    {uiText("searchSearching")}
                  </NextText>
                </View>
              </If>
              <If when={wantsMessages() && search.phase() === "failed"}>
                <View
                  style={{
                    ...row,
                    justifyContent: "space-between",
                    paddingHorizontal: space[16],
                    paddingVertical: space[4],
                  }}
                >
                  <NextText variant="caption" tone="muted">
                    {localizedText(
                      "Message search is unavailable right now",
                      "消息搜索暂不可用",
                    )}
                  </NextText>
                  <View
                    role="button"
                    accessibilityLabel={localizedText(
                      "Retry message search",
                      "重试搜索消息",
                    )}
                    onPress={() => search.retry()}
                    style={{ cursor: "pointer" }}
                  >
                    <NextText
                      variant="caption"
                      tone="blue"
                      weight={weight.medium}
                    >
                      {uiText("retry")}
                    </NextText>
                  </View>
                </View>
              </If>
              <If when={wantsMessages() && search.phase() === "long"}>
                <View
                  testID="next-search-note-too-long"
                  style={{
                    paddingHorizontal: space[16],
                    paddingVertical: space[4],
                  }}
                >
                  <NextText variant="caption" tone="muted">
                    {uiText("searchTooLong")}
                  </NextText>
                </View>
              </If>
              <If
                when={
                  wantsMessages() && query() !== ""
                    ? search.indexing()
                    : undefined
                }
              >
                {(progress) => (
                  <View
                    testID="next-search-note-indexing"
                    style={{
                      ...row,
                      gap: space[8],
                      paddingHorizontal: space[16],
                      paddingVertical: space[8],
                    }}
                  >
                    <View
                      style={{
                        width: space[64],
                        height: noteMarkHeight,
                        backgroundColor: c().border,
                      }}
                    >
                      <View
                        style={{
                          width: `${Math.min(100, (progress().indexed / Math.max(1, progress().total)) * 100)}%`,
                          height: "100%",
                          backgroundColor: c().ink,
                        }}
                      />
                    </View>
                    <NextText
                      variant="caption"
                      tone="muted"
                      lines={1}
                      style={{ flex: 1 }}
                    >
                      {`${uiText("searchIndexing")} · ${progress().indexed.toLocaleString()} / ${progress().total.toLocaleString()}`}
                    </NextText>
                  </View>
                )}
              </If>
              <If when={scope() === "messages" && search.stalled()}>
                <View
                  testID="next-search-note-stalled"
                  style={{
                    ...row,
                    justifyContent: "space-between",
                    gap: space[8],
                    paddingHorizontal: space[16],
                    paddingVertical: space[4],
                  }}
                >
                  <NextText
                    variant="caption"
                    tone="muted"
                    lines={1}
                    style={{ flex: 1 }}
                  >
                    {uiText("searchUnfinished", { query: query() })}
                  </NextText>
                  <View
                    testID="next-search-keep-searching"
                    role="button"
                    accessibilityLabel={uiText("keepSearching")}
                    onPress={() => search.next()}
                    style={{ cursor: "pointer", flexShrink: 0 }}
                  >
                    <NextText
                      variant="caption"
                      tone="blue"
                      weight={weight.medium}
                    >
                      {uiText("keepSearching")}
                    </NextText>
                  </View>
                </View>
              </If>
            </NextScroll>
          </NextChromeText>

          {/* Footer keyboard hints */}
          <View
            style={{
              ...row,
              height: control.md,
              gap: space[12],
              paddingHorizontal: space[16],
              borderTopWidth: 1,
              borderColor: c().border,
              backgroundColor: nextElevation(c()).recessed,
              flexShrink: 0,
            }}
          >
            <NextText variant="caption" tone="muted" mono>
              {`↑↓ ${localizedText("move", "移动")}`}
            </NextText>
            <NextText variant="caption" tone="muted" mono>
              {`↵ ${localizedText("open", "打开")}`}
            </NextText>
            <NextText variant="caption" tone="muted" mono>
              {`Tab ${localizedText("section", "切组")}`}
            </NextText>
            <NextText variant="caption" tone="muted" mono>
              {`Esc ${localizedText("close", "关闭")}`}
            </NextText>
            <View style={{ flex: 1 }} />
            <NextText variant="caption" tone="faint" mono>
              {scope() === "all"
                ? localizedText(
                    "# tasks  @ agents  > actions",
                    "# 任务  @ 智能体  > 动作",
                  )
                : localizedText("⌫ clear filter", "⌫ 清除筛选")}
            </NextText>
          </View>
        </View>
      </View>
    </Overlay>
  );
}
