import type { SearchHit } from "@eta/client-contracts";
import type { Point, ViewRef } from "nsh";
import type { Layout } from "../components";
import type { SearchSession } from "./chat-search";
import { cleanup, effect, signal, untracked, View } from "nsh";
import {
  Button,
  Caption,
  colors,
  Compact,
  Field,
  grow,
  Header,
  row,
  sizes,
  SmoothScroll,
} from "../components";
import { EmptyState } from "../components/empty-state";
import { control, icon, space } from "../components/tokens";
import { uiText, useText } from "../i18n";
import { useHost } from "../services/host";
import { useLoadState } from "../services/load-status";
import { createDismissable } from "../ui/behaviors";
import { GroupRow } from "./chat-list-rows";
import { chatSearchOf } from "./chat-search";
import { SearchMessages, SectionHeading } from "./chat-search-results";
import {
  ArchiveGroup,
  GroupMenu,
  RenameGroup,
  ResetGroupContext,
} from "./group-actions";
import { RailButton } from "./rail-controls";

/** Negative right margin to align a centered icon-only button's glyph with `space[16]`. */
const newGroupButtonRightInset = -(control.sm - icon.sm) / 2;

export interface ChatListProps {
  layout: Layout;
  selected: string;
  onConversation: (id: string) => void;
  onCreate: () => void;
  /** A group was archived from its menu: it left the list. */
  onArchived: (id: string) => void;
  onMessage?: (conversationId: string, seq: number) => void;
  search?: SearchSession;
  shown?: () => boolean;
}

function ownedSearch(host: ReturnType<typeof useHost>): SearchSession {
  const search = chatSearchOf(host);
  cleanup(() => search.dispose());
  return search;
}

function SearchBox(props: {
  search: SearchSession;
  takeFocus: () => boolean;
  shown: () => boolean;
}) {
  const focused = signal(false);
  createDismissable({
    enabled: () => props.shown(),
    escapable: () => focused(),
    onDismiss: () => {
      if (props.search.query() !== "") props.search.setQuery("");
      else props.search.hide();
    },
  });
  return (
    <Field
      label={uiText("searchGroupsAndMessages")}
      value={props.search.query()}
      onChange={props.search.setQuery}
      onFocus={() => focused.set(true)}
      onBlur={() => focused.set(false)}
      inputRef={(node) => {
        if (props.takeFocus()) node.focus();
      }}
    />
  );
}

export function ChatList(
  props: ChatListProps & {
    width?: number;
    collapsed?: boolean;
    /** A tablet's list folds away: the button that does it, in the list's header. */
    onFold?: () => void;
    attachFold?: (node: ViewRef | null) => void;
  },
) {
  const text = useText();
  const c = colors();
  const host = useHost();
  const search = props.search ?? ownedSearch(host);
  const query = search.query;
  const searching = () => query().trim() !== "";
  const load = useLoadState({ targets: () => ["conversations"] });
  // The group whose menu is open, and where in its row; then the dialog it chose.
  const menu = signal<{ id: string; at: Point } | undefined>(undefined);
  const renaming = signal("");
  const archiving = signal("");
  const resetting = signal("");
  const named = (id: string) =>
    host.conversations().find((group) => group.id === id);
  const phone = () => props.layout === "phone";
  const groups = () =>
    host
      .conversations()
      .filter(
        (group) =>
          !group.archived &&
          group.kind === "group" &&
          group.name.toLowerCase().includes(query().trim().toLowerCase()),
      )
      .sort(
        (a, b) =>
          Math.max(b.lastMessageAt ?? 0, b.updatedAt) -
          Math.max(a.lastMessageAt ?? 0, a.updatedAt),
      );
  const settled = () =>
    search.hits().length === 0 &&
    search.phase() !== "waiting" &&
    search.phase() !== "loading" &&
    search.phase() !== "failed" &&
    search.phase() !== "long";
  let focusNext = false;
  const takeFocus = () => {
    const wanted = focusNext;
    focusNext = false;
    return wanted;
  };
  function toggleSearch() {
    if (search.open()) {
      search.hide();
      return;
    }
    focusNext = true;
    search.show();
  }
  function openHit(hit: SearchHit) {
    search.pick(hit.messageId);
    props.onMessage?.(hit.conversationId, hit.seq);
  }
  const startOffset = untracked(() => (search.open() ? search.offset() : 0));
  let viewportHeight: number | undefined;
  let contentHeight: number | undefined;
  function reportFit() {
    if (viewportHeight === undefined || contentHeight === undefined) return;
    search.contentFits(contentHeight <= viewportHeight);
  }
  cleanup(() => search.contentFits(false));
  effect(() => {
    if (props.collapsed) untracked(() => search.hide());
  });
  effect(() => {
    if (host.can("conversations.search")) untracked(() => search.refresh());
  });
  const listHeader = {
    ...row,
    justifyContent: "space-between",
    height: space[32],
    paddingHorizontal: space[16],
    borderBottomWidth: 1,
    flexShrink: 0,
  } as const;
  return (
    <Compact when={!phone()}>
      <View
        style={{
          ...(phone() || props.layout === "desktop"
            ? grow
            : {
                width: props.width ?? sizes.tabletList,
                height: "100%",
                flexShrink: 0,
              }),
          backgroundColor: phone() ? c().canvas : c().surface,
          borderRightWidth: props.layout === "tablet" ? 1 : 0,
          borderColor: c().border,
        }}
      >
        <If when={props.layout !== "desktop"}>
          <Header
            title={text("chat")}
            layout={props.layout}
            inset={phone() ? space[16] : space[12]}
            end={phone() ? space[4] : undefined}
          >
            <View style={{ flex: 1 }} />
            <Button
              label={text("searchConversations")}
              icon="search"
              iconOnly
              tone={phone() ? "ghost" : "plain"}
              size={phone() ? control.touch : undefined}
              iconSize={phone() ? icon.md : undefined}
              selected={search.open()}
              style={phone() ? { marginRight: -space[8] } : undefined}
              onPress={toggleSearch}
            />
            <Button
              label={text("newConversation")}
              icon="plus"
              iconOnly
              tone={phone() ? "ghost" : "plain"}
              size={phone() ? control.touch : undefined}
              iconSize={phone() ? icon.md : undefined}
              onPress={() => props.onCreate()}
            />
            <If when={props.onFold}>
              <RailButton
                label={text("collapseSidebar")}
                icon="sidebar"
                size={control.md}
                iconSize={icon.md}
                expanded
                attach={props.attachFold}
                onPress={() => props.onFold?.()}
              />
            </If>
          </Header>
        </If>
        <If when={search.open()}>
          <SearchBox
            search={search}
            takeFocus={takeFocus}
            shown={() => props.shown?.() ?? true}
          />
        </If>
        <View
          style={{
            ...(phone() ? { flexShrink: 0 } : listHeader),
            ...(!phone() ? { borderColor: c().border } : {}),
            ...(props.collapsed
              ? { justifyContent: "center", paddingHorizontal: 0 }
              : {}),
          }}
        >
          <If when={!phone()}>
            <If
              when={props.collapsed}
              else={
                <>
                  <If when={!searching()}>
                    <Caption text={text("groups")} />
                  </If>
                  <View style={{ ...row, gap: space[4] }}>
                    <If when={props.layout === "desktop"}>
                      <Button
                        label={text("searchConversations")}
                        icon="search"
                        iconOnly
                        tone="ghost"
                        size={control.sm}
                        iconSize={icon.sm}
                        selected={search.open()}
                        onPress={toggleSearch}
                      />
                    </If>
                    <Button
                      label={text("newGroup")}
                      icon="plus"
                      iconOnly
                      tone="ghost"
                      size={control.sm}
                      iconSize={icon.sm}
                      iconTestID="sidebar-new-group-icon"
                      onPress={() => props.onCreate()}
                      style={{
                        backgroundColor: "transparent",
                        marginRight: newGroupButtonRightInset,
                      }}
                    />
                  </View>
                </>
              }
            >
              <RailButton
                label={text("newGroup")}
                icon="plus"
                onPress={props.onCreate}
              />
            </If>
          </If>
        </View>
        <SmoothScroll
          testID="chat-list"
          style={grow}
          scrollbar={false}
          contentOffset={{ y: startOffset }}
          onLayout={({ bounds }) => {
            viewportHeight = bounds.size.height;
            reportFit();
          }}
          onScroll={(event) => {
            if (search.open()) search.rememberOffset(event.offset.y);
            const ahead = event.size.height;
            if (event.offset.y + ahead + ahead >= event.contentSize.height)
              search.more();
          }}
        >
          <View
            onLayout={({ bounds }) => {
              contentHeight = bounds.size.height;
              reportFit();
            }}
          >
            <If when={searching() ? groups().length > 0 : phone()}>
              <SectionHeading text={text("groups")} />
            </If>
            <Each of={groups()} key={(group) => group.id}>
              {(group) => (
                <GroupRow
                  group={group()}
                  layout={props.layout}
                  collapsed={props.collapsed}
                  selected={props.selected === group().id}
                  onPress={() => props.onConversation(group().id)}
                  onMenu={(at) => menu.set({ id: group().id, at })}
                >
                  <If when={menu()?.id === group().id ? menu() : undefined}>
                    {(open) => (
                      <GroupMenu
                        group={group()}
                        at={open().at}
                        onClose={() => menu.set(undefined)}
                        onRename={() => renaming.set(group().id)}
                        onArchive={() => archiving.set(group().id)}
                        onResetContext={() => resetting.set(group().id)}
                      />
                    )}
                  </If>
                </GroupRow>
              )}
            </Each>
            <If when={searching()}>
              <SearchMessages
                search={search}
                layout={props.layout}
                onOpen={openHit}
              />
            </If>
            <If
              when={
                search.stalled() &&
                (groups().length > 0 || search.hits().length > 0)
              }
            >
              <View
                style={{
                  paddingHorizontal: space[16],
                  paddingVertical: space[8],
                }}
              >
                <Button
                  label={uiText("keepSearching")}
                  tone="ghost"
                  size={control.md}
                  onPress={() => search.more()}
                />
              </View>
            </If>
            <If
              when={
                !props.collapsed &&
                groups().length === 0 &&
                (!searching() || settled())
              }
            >
              <EmptyState
                size="row"
                status={searching() ? "empty" : load.shown()}
                loading={uiText("loadingConversations")}
                error={{
                  title: uiText("conversationsDidNotLoad"),
                  retry: load.retry,
                  retrying: load.retrying(),
                }}
                empty={
                  search.stalled()
                    ? {
                        title: uiText("searchUnfinished", {
                          query: query().trim(),
                        }),
                        actions: [
                          {
                            label: uiText("keepSearching"),
                            onPress: () => search.more(),
                          },
                        ],
                      }
                    : searching()
                      ? {
                          title: uiText("noSearchMatches", { query: query() }),
                          actions: [
                            {
                              label: uiText("clearSearch"),
                              onPress: () => search.setQuery(""),
                            },
                          ],
                        }
                      : {
                          title: text("noConversations"),
                          actions: [
                            {
                              label: text("newGroup"),
                              onPress: props.onCreate,
                            },
                          ],
                        }
                }
                announce={searching()}
                style={{
                  paddingHorizontal: space[16],
                  paddingVertical: space[12],
                }}
              />
            </If>
          </View>
        </SmoothScroll>
        <If when={named(renaming())}>
          {(group) => (
            <RenameGroup
              group={group()}
              phone={phone()}
              onClose={() => renaming.set("")}
            />
          )}
        </If>
        <If when={named(resetting())}>
          {(group) => (
            <ResetGroupContext
              group={group()}
              phone={phone()}
              onClose={() => resetting.set("")}
            />
          )}
        </If>
        <If when={named(archiving())}>
          {(group) => (
            <ArchiveGroup
              group={group()}
              phone={phone()}
              onClose={() => archiving.set("")}
              onArchived={props.onArchived}
            />
          )}
        </If>
      </View>
    </Compact>
  );
}
