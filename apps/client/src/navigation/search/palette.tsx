import type {
  AgentView,
  ArtifactView,
  BoardTaskView,
  ConversationSummary,
  SearchHit,
} from "@eta/client-contracts";
import type { JSX, ViewRef } from "nsh";
import type { Layout } from "../../components";
import type { IconName } from "../../components/icons";
import type {
  ActionId,
  PaletteAction,
  PaletteItem,
  Scope,
  SectionKey,
} from "./model";
import { cleanup, effect, keymap, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import {
  ChromeText,
  colors,
  dialogWidth,
  Icon,
  Label,
  Modal,
  row,
  SmoothScroll,
  textFaces,
} from "../../components";
import { AgentFace, UserFace } from "../../components/agent-face";
import { touchScreen } from "../../components/menu";
import { Spinner } from "../../components/spinner";
import {
  avatar,
  control,
  icon,
  opacity,
  space,
  weight,
} from "../../components/tokens";
import { floatingMaterial } from "../../desktop/material";
import { localizedText, uiText, useText } from "../../i18n";
import { highlightParts } from "../../pages/chat/artifacts/filter";
import { statusName, TaskGlyph, tones } from "../../pages/tasks/status";
import { follow, relativeTime, useHost } from "../../services/host";
import { messageSearchOf } from "./message-search";
import {
  jumpSection,
  moveSelection,
  paletteSections,
  readPrefix,
  rowsOf,
} from "./model";
import { recentPlaces } from "./recent";

/** Where the palette sits under the top of the window: the new-conversation dialog's place. */
const paletteTop = 96;
/** The results' greatest height on the desktops; the window's height minus the margins below it. */
const listHeight = 480;
/** A row: one line, or a message's two (the author's line over the snippet). */
const rowHeight = {
  phone: { one: control.touch, two: 60 },
  desktop: { one: control.lg, two: 52 },
} as const;
/** Code points kept before a snippet's hit: the hit stays in the first third of the row. */
const snippetBefore = { phone: 4, desktop: 10 } as const;
/** The selected row's mark on its leading edge. */
const markWidth = 2;

export interface PaletteHandlers {
  onGroup: (id: string) => void;
  onTask: (id: string) => void;
  onMessage: (conversationId: string, seq: number) => void;
  onAgent: (agent: AgentView) => void;
  onArtifact: (artifact: ArtifactView) => void;
  onAction: (id: ActionId) => void;
  onCreateTask: (title: string) => void;
}

/** The palette's actions, in the order the empty input lists them. */
function actions(): PaletteAction[] {
  return [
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
  ];
}

const actionIcons: Record<ActionId, IconName> = {
  "new-task": "tasks",
  "new-group": "plus",
  "switch-host": "link",
  settings: "settings",
  appearance: "palette",
  machines: "monitor",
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

function sectionTitle(key: SectionKey) {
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

/** The scope a section's "All ›" opens, when it can be cut short. */
const sectionScope: Partial<Record<SectionKey, Scope>> = {
  tasks: "tasks",
  agents: "agents",
  artifacts: "artifacts",
  messages: "messages",
};

/**
 * The search palette: one input that goes to a group, a task, an agent, an artifact or a message,
 * or runs one of a few actions. A dialog on the desktops (⌘K / Ctrl+K), the whole screen on a
 * phone (the chat list's 🔍). ↑↓ move, Enter opens, Tab goes to the next section, Esc closes, and
 * the focus stays in the input.
 */
export function SearchPalette(
  props: PaletteHandlers & {
    layout: Layout;
    onClose: () => void;
  },
) {
  const host = useHost();
  const c = colors();
  const type = textFaces();
  const phone = () => props.layout === "phone";
  const pointer = !touchScreen;
  follow(() => "artifacts");
  const search = messageSearchOf(host, {
    snippetBefore: snippetBefore[phone() ? "phone" : "desktop"],
  });
  cleanup(() => search.dispose());
  effect(() => {
    if (host.can("conversations.search")) search.refresh();
  });
  const scope = signal<Scope>("all");
  const input = signal("");
  const query = () => input().trim();
  const wantsMessages = () => scope() === "all" || scope() === "messages";
  effect(() => {
    search.setQuery(wantsMessages() ? query() : "");
  });
  /** Takes a prefix typed at the start (`#`, `@`, `>`) as the scope, as a chip before the input. */
  function typed(value: string) {
    if (scope() === "all") {
      const read = readPrefix(value);
      if (read.scope) {
        scope.set(read.scope);
        // The input shows what was typed first, so taking the prefix out is a change it follows.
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
    paletteSections(
      {
        groups: host.conversations().filter((group) => group.kind === "group"),
        tasks: host.tasks(),
        archivedTasks: host.list<BoardTaskView>("tasks", "archived"),
        agents: host.people(),
        artifacts: host.artifacts(),
        actions: actions(),
        recent: recentPlaces(),
        hits: search.hits(),
        moreHits: search.more(),
        // A note in the messages' place (one more character, unavailable) keeps their section.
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
  /** The selected row: the one picked while it is still listed, else the first. */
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
  /** Opens a row; `stay` keeps the palette open (⌘↵ on a message: read a few in turn). */
  function choose(item: PaletteItem | undefined, stay = false) {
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
    props.onClose();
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
      "mod+k": () => props.onClose(),
    },
    { when: "always" },
  );
  // ⌫ on an empty input takes the chip away (and nothing else: the key is the input's otherwise).
  effect(() => {
    if (scope() === "all" || input() !== "") return;
    cleanup(
      keymap.bind("backspace", () => scope.set("all"), { when: "always" }),
    );
  });
  let inputRef: ViewRef | undefined;
  /** The palette's scope changes from a chip or a section's "All ›": the input keeps the focus. */
  function narrow(next: Scope) {
    scope.set(next);
    inputRef?.focus();
  }
  const empty = () =>
    query() !== "" && sections().every((section) => section.key === "try");
  const placeholder = () =>
    phone()
      ? localizedText("Search groups, tasks, messages", "搜索群组、任务、消息")
      : localizedText(
          "Search groups, tasks, messages, or type > for actions",
          "搜索群组、任务、消息，或输入 > 执行动作",
        );

  const field = () => (
    <View
      style={{
        ...row,
        ...(phone()
          ? {
              flex: 1,
              height: space[40],
              paddingHorizontal: space[8],
              borderWidth: 1,
              borderColor: c().ink,
            }
          : {
              height: space[48],
              paddingHorizontal: space[16],
              borderBottomWidth: 1,
              borderColor: c().border,
            }),
        gap: space[8],
      }}
    >
      <Icon name="search" size={icon.md} tone="muted" />
      <If when={!phone() && scope() !== "all"}>
        <View
          style={{
            paddingHorizontal: space[8],
            paddingVertical: space[2],
            borderWidth: 1,
            borderColor: c().ink,
          }}
        >
          <Label variant="small">{scopeName(scope())}</Label>
        </View>
      </If>
      <Input
        ref={(node) => {
          inputRef = node ?? undefined;
        }}
        testID="search-palette-input"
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
          fontSize: phone() ? type("body").size : type("subtitle").size,
        }}
      />
      <If when={!phone()}>
        <View
          style={{
            paddingHorizontal: space[4],
            borderWidth: 1,
            borderColor: c().border,
          }}
        >
          <Label variant="caption" tone="muted">
            {keymap.label("mod+k")}
          </Label>
        </View>
      </If>
    </View>
  );

  const indexing = () => search.indexing();
  const messageNotes = () => (
    <>
      <If when={wantsMessages() && search.phase() === "short"}>
        <Note>
          {localizedText(
            "Type one more character to search messages (one Chinese character is enough)",
            "至少输入 2 个字符再搜消息（单个汉字可以）",
          )}
        </Note>
      </If>
      <If when={searchingMessages() && search.hits().length === 0}>
        <Note busy>{uiText("searchSearching")}</Note>
      </If>
      <If when={wantsMessages() && search.phase() === "failed"}>
        <Note
          action={{ label: uiText("retry"), onPress: () => search.retry() }}
        >
          {localizedText(
            "Message search is unavailable right now",
            "消息搜索暂不可用",
          )}
        </Note>
      </If>
      <If when={wantsMessages() && search.phase() === "long"}>
        <Note>{uiText("searchTooLong")}</Note>
      </If>
      <If when={wantsMessages() && query() !== "" ? indexing() : undefined}>
        {(progress) => (
          <View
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
                height: markWidth,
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
            <Label variant="small" tone="muted" lines={1} style={{ flex: 1 }}>
              {`${uiText("searchIndexing")} · ${progress().indexed.toLocaleString()} / ${progress().total.toLocaleString()}`}
            </Label>
          </View>
        )}
      </If>
      <If when={scope() === "messages" && search.stalled()}>
        <Note action={{ label: uiText("keepSearching"), onPress: search.next }}>
          {uiText("searchUnfinished", { query: query() })}
        </Note>
      </If>
    </>
  );

  const results = () => (
    <>
      <If when={empty()}>
        <View
          style={{
            alignItems: "center",
            gap: space[4],
            paddingHorizontal: space[16],
            paddingVertical: space[32],
          }}
        >
          <Label tone="muted">
            {localizedText(
              `Nothing matches “${query()}”`,
              `没有找到「${query()}」`,
            )}
          </Label>
          <Label variant="small" tone="faint">
            {scope() === "all"
              ? localizedText(
                  "Not in groups, tasks or messages",
                  "群组、任务和消息里都没有",
                )
              : localizedText(
                  `Not in ${scopeName(scope())}`,
                  `${scopeName(scope())}里没有`,
                )}
          </Label>
        </View>
      </If>
      <Each of={sections()} key={(section) => section.key}>
        {(section) => (
          <View style={{ flexShrink: 0 }}>
            <SectionHeading
              title={sectionTitle(section().key)}
              phone={phone()}
              count={
                section().key === "recent" ||
                section().key === "actions" ||
                section().key === "try" ||
                section().items.length === 0
                  ? undefined
                  : `${section().count ?? section().items.length}${section().more ? "+" : ""}`
              }
              all={
                scope() === "all" &&
                sectionScope[section().key] &&
                ((section().count ?? 0) >
                  section().items.filter((item) => item.kind !== "all-messages")
                    .length ||
                  section().more)
                  ? {
                      label: section().more
                        ? localizedText("All ›", "全部 ›")
                        : localizedText(
                            `All ${section().count} ›`,
                            `全部 ${section().count} 条 ›`,
                          ),
                      onPress: () => narrow(sectionScope[section().key]!),
                    }
                  : undefined
              }
            />
            <Each of={section().items} key={(item) => item.id}>
              {(item) => (
                <PaletteRow
                  item={item()}
                  section={section().key}
                  query={query()}
                  phone={phone()}
                  selected={pointer && selected()?.id === item().id}
                  onPress={() => choose(item())}
                  onHover={() => picked.set(item().id)}
                  attach={(node) => {
                    if (node) refs.set(item().id, node);
                    else refs.delete(item().id);
                  }}
                />
              )}
            </Each>
            <If when={section().key === "messages"}>{messageNotes()}</If>
          </View>
        )}
      </Each>
      <If when={!sections().some((section) => section.key === "messages")}>
        {messageNotes()}
      </If>
    </>
  );

  const list = () => (
    <SmoothScroll
      testID="search-palette-results"
      style={phone() ? { flex: 1 } : { maxHeight: listHeight, flexShrink: 1 }}
      contentStyle={{ paddingTop: space[4], paddingBottom: space[8] }}
      keyboardShouldPersistTaps="handled"
      onScroll={(event) => {
        if (scope() !== "messages") return;
        const ahead = event.size.height;
        if (event.offset.y + ahead * 2 >= event.contentSize.height)
          search.next();
      }}
    >
      {results()}
    </SmoothScroll>
  );

  const hint = (keys: string, what: string) => (
    <Label variant="caption" tone="muted">{`${keys} ${what}`}</Label>
  );

  return (
    <Modal
      title={uiText("search")}
      hideHeader
      phone={phone()}
      phonePage={phone()}
      overPhoneNavigation={phone()}
      modalFocus
      instant={!phone()}
      blurBackdrop={props.layout === "desktop"}
      panelStyle={phone() ? undefined : floatingMaterial(c().canvas, c().ink)}
      width={dialogWidth.lg}
      height={phone() ? "100%" : undefined}
      top={paletteTop}
      onClose={props.onClose}
    >
      <If
        when={phone()}
        else={
          <>
            {field()}
            {list()}
            <View
              style={{
                ...row,
                height: control.md,
                flexShrink: 0,
                gap: space[12],
                paddingHorizontal: space[16],
                borderTopWidth: 1,
                borderColor: c().border,
              }}
            >
              {hint("↑↓", localizedText("move", "移动"))}
              {hint("↵", localizedText("open", "打开"))}
              {hint("Tab", localizedText("next section", "下一组"))}
              {hint("Esc", localizedText("close", "关闭"))}
              <View style={{ flex: 1 }} />
              <If
                when={scope() === "all"}
                else={hint("⌫", localizedText("leave the filter", "退出筛选"))}
              >
                {hint("#", localizedText("tasks", "任务"))}
                {hint("@", localizedText("agents", "智能体"))}
                {hint(">", localizedText("actions", "动作"))}
              </If>
            </View>
          </>
        }
      >
        <View
          style={{
            ...row,
            height: control.touch + space[12],
            flexShrink: 0,
            gap: space[8],
            paddingLeft: space[16],
            paddingRight: space[8],
            borderBottomWidth: 1,
            borderColor: c().border,
          }}
        >
          {field()}
          <ChromeText>
            <View
              role="button"
              accessibilityLabel={uiText("cancel")}
              onPress={() => props.onClose()}
              style={{
                height: control.touch,
                justifyContent: "center",
                paddingHorizontal: space[8],
              }}
            >
              <Label>{uiText("cancel")}</Label>
            </View>
          </ChromeText>
        </View>
        <ChromeText>
          <Scroll
            horizontal
            scrollbar={false}
            style={{
              flexShrink: 0,
              borderBottomWidth: 1,
              borderColor: c().border,
            }}
            contentStyle={{
              ...row,
              gap: space[8],
              paddingHorizontal: space[16],
              paddingVertical: space[8],
            }}
          >
            <Each of={scopeChips}>
              {(chip) => (
                <View
                  role="button"
                  accessibilityLabel={chip().label()}
                  accessibilityState={{ selected: scope() === chip().scope }}
                  onPress={() => narrow(chip().scope)}
                  style={{
                    paddingHorizontal: space[12],
                    paddingVertical: space[4],
                    borderWidth: 1,
                    borderColor:
                      scope() === chip().scope ? c().ink : c().border,
                  }}
                >
                  <Label
                    variant="small"
                    tone={scope() === chip().scope ? "ink" : "mutedInk"}
                  >
                    {chip().label()}
                  </Label>
                </View>
              )}
            </Each>
          </Scroll>
        </ChromeText>
        <ChromeText>{list()}</ChromeText>
      </If>
    </Modal>
  );
}

function SectionHeading(props: {
  title: string;
  phone: boolean;
  count?: string;
  all?: { label: string; onPress: () => void };
}) {
  return (
    <View
      style={{
        ...row,
        height: control.md,
        paddingTop: space[8],
        paddingHorizontal: space[16],
        gap: space[8],
        flexShrink: 0,
      }}
    >
      <Label variant="caption" tone="muted" tracking="caps">
        {props.title}
      </Label>
      <If when={props.count}>
        <Label variant="caption" tone="faint">
          {props.count}
        </Label>
      </If>
      <View style={{ flex: 1 }} />
      <If when={props.all}>
        {(all) => (
          <ChromeText>
            <View
              role="button"
              accessibilityLabel={all().label}
              onPress={() => all().onPress()}
              hoverStyle={{ opacity: opacity.muted }}
              style={{ cursor: "pointer" }}
            >
              <Label variant="caption" tone="mutedInk">
                {all().label}
              </Label>
            </View>
          </ChromeText>
        )}
      </If>
    </View>
  );
}

function Note(props: {
  children: string;
  busy?: boolean;
  action?: { label: string; onPress: () => void };
}) {
  return (
    <View
      style={{
        ...row,
        gap: space[8],
        paddingHorizontal: space[16],
        paddingVertical: space[8],
        flexShrink: 0,
      }}
    >
      <If when={props.busy}>
        <Spinner size={icon.sm} tone="muted" />
      </If>
      <Label variant="small" tone="muted" style={{ flex: 1 }}>
        {props.children}
      </Label>
      <If when={props.action}>
        {(action) => (
          <View
            role="button"
            accessibilityLabel={action().label}
            onPress={() => action().onPress()}
            style={{ cursor: "pointer" }}
          >
            <ChromeText>
              <Label variant="small">{action().label}</Label>
            </ChromeText>
          </View>
        )}
      </If>
    </View>
  );
}

/** `text` with the parts that match `query` on the highlight color. */
function Lit(props: {
  text: string;
  query: string;
  /** Where the host says the hit is, over a match found here. */
  match?: [number, number];
  variant?: "body" | "small";
  weight?: number;
  lines?: number;
  style?: Parameters<typeof Label>[0]["style"];
}) {
  const c = colors();
  const parts = () => {
    const match = props.match;
    if (match && match[1] > match[0] && match[1] <= props.text.length)
      return [
        { text: props.text.slice(0, match[0]), match: false },
        { text: props.text.slice(match[0], match[1]), match: true },
        { text: props.text.slice(match[1]), match: false },
      ].filter((part) => part.text !== "");
    return highlightParts(props.text, props.query);
  };
  return (
    <Label
      variant={props.variant}
      weight={props.weight}
      lines={props.lines ?? 1}
      style={props.style}
    >
      <Each of={parts()}>
        {(part) => (
          <If when={part().match} else={part().text}>
            <Text style={{ backgroundColor: c().highlight }}>
              {part().text}
            </Text>
          </If>
        )}
      </Each>
    </Label>
  );
}

function speakerOf(
  hit: SearchHit,
  host: ReturnType<typeof useHost>,
  text: ReturnType<typeof useText>,
): string {
  switch (hit.author) {
    case "user":
      return uiText("you");
    case "agent":
      return host.agent(hit.agentId)?.name ?? uiText("agent");
    case "captain":
      return host.agent(hit.agentId)?.name ?? text("captain");
    case "system":
      return "";
  }
}

function Faces(props: { group: ConversationSummary }) {
  return (
    <View style={{ ...row, flexShrink: 0 }}>
      <Each of={props.group.participants.slice(0, 3)}>
        {(person, index) => (
          <View style={{ marginLeft: index() ? -space[4] : 0 }}>
            <AgentFace id={person().agentId} size={avatar.sm} />
          </View>
        )}
      </Each>
    </View>
  );
}

function PaletteRow(props: {
  item: PaletteItem;
  section: SectionKey;
  query: string;
  phone: boolean;
  selected: boolean;
  onPress: () => void;
  onHover: () => void;
  attach: (node: ViewRef | null) => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const size = () => rowHeight[props.phone ? "phone" : "desktop"];
  const two = () => props.item.kind === "message";
  const meta = (value: string, tone: "muted" | "faint" = "muted") => (
    <Label variant="small" tone={tone} lines={1} style={{ flexShrink: 0 }}>
      {value}
    </Label>
  );
  const groupName = (id: string | null | undefined) =>
    host.conversation(id)?.name ?? "";
  const shell = (label: string, children: JSX.Element) => (
    <View
      ref={props.attach}
      testID={`search-row-${props.item.id}`}
      role="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: props.selected }}
      onPress={() => props.onPress()}
      onMouseMove={() => {
        if (!props.selected) props.onHover();
      }}
      style={{
        ...row,
        alignItems: two() ? "flex-start" : "center",
        minHeight: two() ? size().two : size().one,
        flexShrink: 0,
        gap: space[8],
        paddingLeft: space[16] - markWidth,
        paddingRight: space[16],
        paddingVertical: two() ? space[8] : 0,
        borderLeftWidth: markWidth,
        borderColor: props.selected ? c().ink : "transparent",
        backgroundColor: props.selected ? c().selected : "transparent",
        cursor: "pointer",
      }}
    >
      {children}
    </View>
  );
  const item = props.item;
  switch (item.kind) {
    case "group": {
      const group = item.group;
      const when = relativeTime(
        Math.max(group.lastMessageAt ?? 0, group.updatedAt),
      );
      return shell(
        group.name,
        <>
          <Faces group={group} />
          <Lit
            text={group.name}
            query={props.query}
            style={{ flex: 1, minWidth: 0 }}
          />
          <If when={group.archived}>
            <View
              style={{
                paddingHorizontal: space[4],
                borderWidth: 1,
                borderColor: c().border,
              }}
            >
              <Label variant="caption" tone="muted">
                {localizedText("Archived", "已归档")}
              </Label>
            </View>
          </If>
          {meta(
            props.section === "recent"
              ? `${localizedText("Group", "群组")} · ${when}`
              : `${localizedText(
                  `${group.participants.length} members`,
                  `${group.participants.length} 位成员`,
                )} · ${when}`,
          )}
        </>,
      );
    }
    case "task": {
      const task = item.task;
      const tone = tones[task.status];
      return shell(
        `#${task.number} ${task.title}`,
        <>
          <View
            style={{
              width: icon.md,
              alignItems: "center",
              flexShrink: 0,
            }}
          >
            <TaskGlyph status={task.status} size={icon.sm} />
          </View>
          <Label variant="small" tone="muted" style={{ flexShrink: 0 }}>
            {`#${task.number}`}
          </Label>
          <Lit
            text={task.title}
            query={props.query.replace(/^#/, "")}
            style={{ flex: 1, minWidth: 0 }}
          />
          <Label
            variant="small"
            tone={tone === "ink" ? "mutedInk" : tone}
            lines={1}
            style={{ flexShrink: 0 }}
          >
            {statusName(task.status)}
          </Label>
          <If when={!props.phone && groupName(task.conversationId)}>
            {meta(`· ${groupName(task.conversationId)}`)}
          </If>
        </>,
      );
    }
    case "agent": {
      const agent = item.agent;
      const groups = host
        .conversations()
        .filter(
          (group) =>
            group.kind === "group" &&
            !group.archived &&
            group.participants.some((person) => person.agentId === agent.id),
        );
      const busy = groups.find((group) =>
        group.participants.some(
          (person) => person.agentId === agent.id && person.status !== "idle",
        ),
      );
      return shell(
        agent.name,
        <>
          <AgentFace id={agent.id} size={avatar.sm} />
          <Lit
            text={agent.name}
            query={props.query}
            style={{ flex: 1, minWidth: 0 }}
          />
          {meta(
            busy
              ? `${localizedText("Replying", "回复中")} · ${busy.name}`
              : `${uiText("idle")} · ${localizedText(
                  `${groups.length} groups`,
                  `${groups.length} 个群组`,
                )}`,
          )}
        </>,
      );
    }
    case "artifact": {
      const artifact = item.artifact;
      const where = groupName(artifact.conversationId);
      return shell(
        artifact.title,
        <>
          <View style={{ width: icon.md, alignItems: "center", flexShrink: 0 }}>
            <Icon name="artifact" size={icon.md} tone="mutedInk" />
          </View>
          <Lit
            text={artifact.title}
            query={props.query}
            style={{ flex: 1, minWidth: 0 }}
          />
          {meta(
            [where, relativeTime(artifact.updatedAt)]
              .filter(Boolean)
              .join(" · "),
          )}
        </>,
      );
    }
    case "message": {
      const hit = item.hit;
      const who = speakerOf(hit, host, text);
      const snippet = hit.snippet;
      const lead = snippet.before ? "…" : "";
      const shown = `${lead}${snippet.text}${snippet.after ? "…" : ""}`;
      const match = snippet.match
        ? ([snippet.match[0] + lead.length, snippet.match[1] + lead.length] as [
            number,
            number,
          ])
        : undefined;
      return shell(
        `${who} ${groupName(hit.conversationId)} ${shown}`,
        <>
          <View style={{ paddingTop: space[2], flexShrink: 0 }}>
            <If
              when={hit.author === "user"}
              else={<AgentFace id={hit.agentId} size={avatar.sm} />}
            >
              <UserFace size={avatar.sm} />
            </If>
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
            <View style={{ ...row, gap: space[8] }}>
              <Label
                variant="small"
                tone="mutedInk"
                weight={weight.strong}
                lines={1}
                style={{ flexShrink: 0 }}
              >
                {who}
              </Label>
              <Label
                variant="small"
                tone="muted"
                lines={1}
                style={{ flex: 1, minWidth: 0 }}
              >
                {groupName(hit.conversationId)}
              </Label>
              <If when={hit.archived}>
                {meta(localizedText("Archived", "已归档"), "faint")}
              </If>
              {meta(relativeTime(hit.createdAt))}
            </View>
            <Lit text={shown} query={props.query} match={match} />
          </View>
        </>,
      );
    }
    case "all-messages":
      return shell(
        localizedText("All messages", "全部消息"),
        <>
          <View style={{ width: icon.md, alignItems: "center", flexShrink: 0 }}>
            <Icon name="more" size={icon.md} tone="muted" />
          </View>
          <Label variant="small" tone="muted" style={{ flex: 1 }}>
            {props.phone
              ? localizedText(
                  "More messages — see them all",
                  "还有更多消息，查看全部",
                )
              : localizedText(
                  "More messages — press ↵ to see them all",
                  "还有更多消息，按 ↵ 查看全部",
                )}
          </Label>
        </>,
      );
    case "action":
      return shell(
        item.action.title,
        <>
          <View style={{ width: icon.md, alignItems: "center", flexShrink: 0 }}>
            <Icon
              name={actionIcons[item.action.id]}
              size={icon.md}
              tone="mutedInk"
            />
          </View>
          <Lit
            text={item.action.title}
            query={props.query}
            style={{ flex: 1, minWidth: 0 }}
          />
        </>,
      );
    case "create-task":
      return shell(
        localizedText(
          `New task “${item.title}”`,
          `用「${item.title}」新建任务`,
        ),
        <>
          <View style={{ width: icon.md, alignItems: "center", flexShrink: 0 }}>
            <Icon name="tasks" size={icon.md} tone="mutedInk" />
          </View>
          <Label lines={1} style={{ flex: 1 }}>
            {localizedText(
              `New task “${item.title}”`,
              `用「${item.title}」新建任务`,
            )}
          </Label>
        </>,
      );
  }
}
