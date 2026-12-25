import type {
  AgentView,
  ConversationSummary,
  MemberView,
  MessageView,
} from "@eta/client-contracts";
import type { ChatWidth } from "../../src/shared/appearance-types";
import { mount, signal, Text, View } from "nsh";
import { NextChatPage } from "../../src/next/pages/chat/chat-page";
import {
  SetRow,
  SetSection,
  SetSectionIntro,
} from "../../src/next/pages/settings/settings-primitives";
import { NextMarkdown, NextText } from "../../src/next/ui";
import {
  buildNextMarkdownClasses,
  buildNextMarkdownStyles,
} from "../../src/next/ui/markdown";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette, textFaces } from "../../src/shared/theme";

const now = Date.now();

const longProse =
  "All three desktop platforms built cleanly after the macOS runner queue cleared, and zero SQLite migrations were added in this cycle so upgrading or downgrading remains lossless across every host while long lines wrap comfortably around sixty-eight characters in standard reading width without restricting wide mode.";

const sampleMarkdown = [
  "# First Heading",
  "",
  "Paragraph one short body line.",
  "",
  "Paragraph two short body line.",
  "",
  "## Section Two",
  "",
  "- Item alpha",
  "- Item beta",
  "",
  "> Quoted note line",
  "",
  "### Sub-section",
  "",
  "Final paragraph line.",
].join("\n");

function Fixture() {
  const host = createHost();
  const chatWidth = signal<ChatWidth>("standard");
  const mode = signal<"primitives" | "chat">("primitives");
  const c = () => palette("light");
  const faces = textFaces();

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const conv: ConversationSummary = {
    id: "conv-typo",
    projectId: "proj-1",
    kind: "group",
    name: "typo-test",
    archived: false,
    stewardId: "ada",
    participants: [
      { agentId: "ada", sessionId: "sess-ada", lastSeq: 1, status: "idle" },
    ],
    lastSeq: 1,
    readSeq: 1,
    unread: 0,
    preview: "Typography",
    lastMessageAt: now,
    createdAt: now - 60_000,
    updatedAt: now,
  };

  const messages: MessageView[] = [
    {
      id: "m1",
      conversationId: "conv-typo",
      seq: 1,
      author: "agent",
      agentId: "ada",
      kind: "message",
      text: `${longProse}\n\n\`\`\`ts\nconst ok = true;\n\`\`\``,
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: null,
      replyToId: null,
      data: {},
      createdAt: now - 10_000,
      updatedAt: now - 10_000,
    },
  ];

  const members: MemberView[] = [
    { agentId: "ada", sessionId: "sess-ada", status: "idle", lastSeq: 1 },
  ];

  const agents: AgentView[] = [{ id: "ada", name: "Ada" } as AgentView];

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      conversations: list([conv]),
      agents: list(agents),
      projects: list([]),
      inbox: list([]),
      tasks: list([]),
      routines: list([]),
      artifacts: list([]),
      machines: list([]),
      plugins: list([]),
      "conversations.conv-typo": {
        sections: {
          info: {
            id: "conv-typo",
            kind: "group",
            name: "typo-test",
            archived: false,
            stewardId: "ada",
          },
          members: list(members),
          timeline: { messages, held: [], hasMore: false },
        },
        revisions: {},
        version: 1,
      },
    },
  }));

  const desktopStyles = buildNextMarkdownStyles(
    c(),
    "sans-serif",
    "monospace",
    faces,
    "body",
    { phone: false },
  );
  const phoneStyles = buildNextMarkdownStyles(
    c(),
    "sans-serif",
    "monospace",
    faces,
    "body",
    { phone: true },
  );
  const smallStyles = buildNextMarkdownStyles(
    c(),
    "sans-serif",
    "monospace",
    faces,
    "small",
    { phone: true },
  );
  const classes = buildNextMarkdownClasses();
  const asRecord = (style: unknown) => (style ?? {}) as Record<string, unknown>;
  const desktopRoot = asRecord(desktopStyles.root);
  const phoneRoot = asRecord(phoneStyles.root);
  const smallRoot = asRecord(smallStyles.root);
  const desktopH1 = asRecord(desktopStyles.heading1);
  const desktopH2 = asRecord(desktopStyles.heading2);
  const desktopH3 = asRecord(desktopStyles.heading3);
  const desktopList = asRecord(desktopStyles.list);
  const desktopQuote = asRecord(desktopStyles.blockquote);

  const summary = JSON.stringify({
    desktopRoot: {
      fontSize: desktopRoot.fontSize,
      lineHeight: desktopRoot.lineHeight,
    },
    phoneRoot: {
      fontSize: phoneRoot.fontSize,
      lineHeight: phoneRoot.lineHeight,
    },
    smallRoot: {
      fontSize: smallRoot.fontSize,
      lineHeight: smallRoot.lineHeight,
    },
    h1: {
      fontSize: desktopH1.fontSize,
      lineHeight: desktopH1.lineHeight,
      letterSpacing: desktopH1.letterSpacing,
    },
    h2: {
      fontSize: desktopH2.fontSize,
      lineHeight: desktopH2.lineHeight,
      letterSpacing: desktopH2.letterSpacing,
    },
    h3: {
      fontSize: desktopH3.fontSize,
      lineHeight: desktopH3.lineHeight,
      letterSpacing: desktopH3.letterSpacing,
    },
    listGap: desktopList.gap,
    blockquote: {
      borderLeftWidth: desktopQuote.borderLeftWidth,
      paddingVertical: desktopQuote.paddingVertical,
      paddingLeft: desktopQuote.paddingLeft,
    },
    classes,
  });

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View style={{ flex: 1, backgroundColor: c().canvas }}>
          <View style={{ flexDirection: "row", gap: 8, padding: 8 }}>
            <View
              testID="mode-primitives"
              role="button"
              onPress={() => mode.set("primitives")}
            >
              <Text>primitives</Text>
            </View>
            <View
              testID="mode-chat"
              role="button"
              onPress={() => mode.set("chat")}
            >
              <Text>chat</Text>
            </View>
            <View
              testID="set-width-wide"
              role="button"
              onPress={() => chatWidth.set("wide")}
            >
              <Text>wide</Text>
            </View>
            <View
              testID="set-width-standard"
              role="button"
              onPress={() => chatWidth.set("standard")}
            >
              <Text>standard</Text>
            </View>
          </View>

          <If when={mode() === "primitives"}>
            <View style={{ padding: 16, gap: 16 }}>
              <Text testID="style-summary">{summary}</Text>

              <View testID="single-line-md-wrap">
                <NextMarkdown text={{ text: "Single line prose sample." }} />
              </View>

              <View testID="rich-md-wrap">
                <NextMarkdown text={{ text: sampleMarkdown }} />
              </View>

              <SetSectionIntro
                title="Appearance"
                description="Tune Colorful interface spacing and typography."
              />

              <SetSection testID="set-section-demo" title="Interface & Theme">
                <SetRow
                  testID="set-row-1"
                  title="Color mode"
                  description="Follow system, light, or dark appearance"
                />
                <SetRow
                  testID="set-row-2"
                  divider
                  title="Interface style"
                  description="Switch between Colorful and Minimalist"
                />
              </SetSection>

              <NextText style={{ fontSize: 18 }}>Large custom heading</NextText>
              <NextText variant="caption" mono>
                v0.6.0-rc.21
              </NextText>
            </View>
          </If>

          <If when={mode() === "chat"}>
            <NextChatPage
              conversationId="conv-typo"
              chatWidth={chatWidth()}
              onNavigateCaptain={() => {}}
            />
          </If>
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
