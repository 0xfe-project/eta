import type { SearchHit } from "@eta/client-contracts";
import type { Layout } from "../components";
import type { SearchSession } from "./chat-search";
import { Text, View } from "nsh";
import { Caption, colors, focusRing, Label, row } from "../components";
import { EmptyState } from "../components/empty-state";
import { avatar, space } from "../components/tokens";
import { localizedText, uiText, useText } from "../i18n";
import { highlightParts } from "../pages/chat/artifacts/filter";
import { relativeTime, useHost } from "../services/host";
import { groupRowHeight } from "./chat-list-rows";

export const sectionHeight = 36;

export function SectionHeading(props: { text: string }) {
  const c = colors();
  return (
    <View
      style={{
        height: sectionHeight,
        borderBottomWidth: 1,
        borderColor: c().border,
        paddingHorizontal: space[16],
        justifyContent: "center",
      }}
    >
      <Caption text={props.text} />
    </View>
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

export function SearchHitRow(props: {
  hit: SearchHit;
  groupName: string;
  query: string;
  layout: Layout;
  selected: boolean;
  onPress: () => void;
}) {
  const c = colors();
  const host = useHost();
  const text = useText();
  const phone = () => props.layout === "phone";
  const who = speakerOf(props.hit, host, text);
  const lead = who ? `${who}${localizedText(": ", "：")}` : "";
  const before = props.hit.snippet.before ? "…" : "";
  const after = props.hit.snippet.after ? "…" : "";
  const parts = () =>
    [
      { text: lead, match: false },
      { text: before, match: false },
      ...highlightParts(props.hit.snippet.text, props.query),
      { text: after, match: false },
    ].filter((part) => part.text !== "");
  return (
    <View
      testID={`search-hit-${props.hit.messageId}`}
      role="button"
      accessibilityLabel={`${props.groupName}, ${lead}${before}${props.hit.snippet.text}${after}`}
      accessibilityState={{ selected: props.selected }}
      onPress={() => props.onPress()}
      hoverStyle={{ backgroundColor: c().selected }}
      focusVisibleStyle={focusRing(c())}
      style={{
        minHeight: phone() ? groupRowHeight.phone : groupRowHeight.regular,
        flexShrink: 0,
        justifyContent: "center",
        paddingLeft: space[16],
        paddingRight: phone() ? space[12] : space[16],
        paddingTop: phone() ? 0 : space[8],
        paddingBottom: phone() ? 0 : space[8],
        gap: space[2],
        borderBottomWidth: 1,
        borderColor: c().border,
        cursor: "pointer",
        backgroundColor: props.selected ? c().selected : "transparent",
      }}
    >
      <View style={{ ...row, gap: space[4], minHeight: avatar.sm }}>
        <Label variant="subtitle" lines={1} style={{ flex: 1, minWidth: 0 }}>
          {props.groupName}
        </Label>
        <Label variant="caption" tone="muted" style={{ flexShrink: 0 }}>
          {relativeTime(props.hit.createdAt)}
        </Label>
      </View>
      <Label variant="caption" tone="muted" lines={1}>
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
    </View>
  );
}

export function SearchMessages(props: {
  search: SearchSession;
  layout: Layout;
  onOpen: (hit: SearchHit) => void;
}) {
  const host = useHost();
  const phase = () => props.search.phase();
  const section = (archived: boolean) =>
    props.search.hits().filter((item) => item.archived === archived);
  const loading = () => phase() === "waiting" || phase() === "loading";
  const hitRow = (item: () => SearchHit) => (
    <SearchHitRow
      hit={item()}
      groupName={host.conversation(item().conversationId)?.name ?? ""}
      query={props.search.query()}
      layout={props.layout}
      selected={props.search.picked() === item().messageId}
      onPress={() => props.onOpen(item())}
    />
  );
  return (
    <>
      <If
        when={
          section(false).length > 0 ||
          (section(true).length === 0 &&
            (loading() || phase() === "failed" || phase() === "long"))
        }
      >
        <SectionHeading text={uiText("searchMessages")} />
      </If>
      <Each of={section(false)} key={(item) => item.messageId}>
        {(item) => hitRow(item)}
      </Each>
      <If when={section(true).length > 0}>
        <SectionHeading text={uiText("searchArchivedMessages")} />
      </If>
      <Each of={section(true)} key={(item) => item.messageId}>
        {(item) => hitRow(item)}
      </Each>
      <If when={loading()}>
        <EmptyState
          size="row"
          status="loading"
          loading={uiText("searchSearching")}
          error={null}
          empty={{ title: uiText("searchSearching") }}
          style={{ paddingHorizontal: space[16], paddingVertical: space[12] }}
        />
      </If>
      <If when={phase() === "failed"}>
        <EmptyState
          size="row"
          status="error"
          loading={null}
          error={{
            title: uiText("searchDidNotLoad"),
            retry: () => props.search.retry(),
            retrying: false,
          }}
          empty={{ title: uiText("searchDidNotLoad") }}
          style={{ paddingHorizontal: space[16], paddingVertical: space[12] }}
        />
      </If>
      <If when={phase() === "long"}>
        <EmptyState
          size="row"
          status="empty"
          loading={null}
          error={null}
          empty={{ title: uiText("searchTooLong") }}
          style={{ paddingHorizontal: space[16], paddingVertical: space[12] }}
        />
      </If>
      <If when={props.search.indexing() !== undefined}>
        <View
          style={{ paddingHorizontal: space[16], paddingVertical: space[12] }}
        >
          <Label variant="caption" tone="muted">
            {uiText("searchIndexing")}
          </Label>
        </View>
      </If>
    </>
  );
}
