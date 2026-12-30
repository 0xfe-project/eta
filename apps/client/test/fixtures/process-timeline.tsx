import type {
  AgentMessage,
  MemberView,
  MessageView,
  ViewMessageRow,
} from "@eta/client-contracts";
import { cleanup, colorScheme, mount, signal, View, windowSize } from "nsh";
import { Button, palette, Palette, SmoothScroll } from "../../src/components";
import { Message } from "../../src/pages/chat/message";
import { createHost, Host } from "../../src/services/host";
import {
  createProcessDetail,
  ProcessDetails,
} from "../../src/services/process-detail";

const at = Date.UTC(2026, 11, 30, 2, 30);
const call = (id: string, name: string, args: unknown) => ({
  type: "toolCall",
  id,
  name,
  arguments: args,
});
const assistant = (...content: unknown[]) => ({ role: "assistant", content });
const result = (id: string, text: string, details?: unknown) => ({
  role: "toolResult",
  toolCallId: id,
  content: [{ type: "text", text }],
  details,
  isError: false,
});
const answer =
  "The provider dropped `/v1` from its base URL. I put it back and the tests pass.";

/** The run, one row at a time, as the session writes it. */
const run: Record<string, unknown>[] = [
  { role: "user", content: "Why does the model return 401?" },
  assistant({
    type: "thinking",
    thinking:
      "A 401 can come from the key or from the address. I will read the provider config first, then see who builds the URL.",
  }),
  assistant(
    { type: "text", text: "I'll check how the provider address is built." },
    call("r1", "read", { path: "apps/eta/src/config.json" }),
  ),
  result("r1", '{ "baseUrl": "https://example.invalid" }'),
  assistant(call("r2", "read", { path: "apps/eta/src/provider.ts" })),
  result("r2", "export const base = config.baseUrl;"),
  assistant(call("g1", "grep", { pattern: "baseUrl" })),
  result("g1", "provider.ts:12\nprovider.test.ts:8"),
  assistant(
    { type: "text", text: "The address is missing `/v1`. Fixing it." },
    call("e1", "edit", {
      path: "apps/eta/src/provider.ts",
      old_string: "const base = config.baseUrl;\nexport { base };",
      new_string:
        // eslint-disable-next-line no-template-curly-in-string
        "const base = `${config.baseUrl}/v1`;\nexport { base };",
    }),
  ),
  result("e1", "ok"),
  assistant(call("c1", "bash", { command: "bun test provider" })),
  result("c1", "provider.test.ts:\n(fail) keeps the key\n\n 11 pass\n 1 fail", {
    exitCode: 1,
  }),
  assistant(call("c2", "bash", { command: "bun test provider --update" })),
  result("c2", "provider.test.ts:\n\n 12 pass\n 0 fail", { exitCode: 0 }),
  assistant({ type: "text", text: answer }),
];

const calls = run.flatMap((message) =>
  message.role === "assistant"
    ? (message.content as Record<string, unknown>[])
    : [],
);

/** A reply in a conversation with one agent: "Next" writes one row, "Play" the rest. */
function Fixture() {
  const host = createHost();
  const detail = createProcessDetail();
  host.address.set({ origin: "http://example.invalid" });
  const written = signal(1);
  const done = signal(false);
  const show = () => {
    const messages = run.slice(0, written()).map(
      (message, index): ViewMessageRow => ({
        entryId: `e${index}`,
        seq: index + 1,
        at: at + index,
        message: {
          timestamp: at + index,
          ...message,
        } as unknown as AgentMessage,
      }),
    );
    host.state.update((state) => ({
      ...state,
      status: "open",
      targets: {
        agents: {
          version: 1,
          revisions: {},
          sections: { list: [{ id: "ada", name: "Ada" }] },
        },
        "sessions.s-ada": {
          version: 1,
          revisions: {},
          sections: {
            transcript: { messages },
            core: { session: "s-ada", running: !done() },
          },
        },
      },
    }));
  };
  show();
  const next = () => {
    if (written() < run.length) written.set(written() + 1);
    else done.set(true);
    show();
  };
  let timer: ReturnType<typeof setInterval> | undefined;
  cleanup(() => clearInterval(timer));
  const play = () => {
    clearInterval(timer);
    done.set(false);
    written.set(1);
    show();
    timer = setInterval(() => {
      next();
      if (done()) clearInterval(timer);
    }, 1300);
  };
  const item = (): MessageView => ({
    id: "ada-1",
    conversationId: "direct",
    seq: 2,
    kind: "message",
    author: "agent",
    agentId: "ada",
    thinking: "",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    createdAt: at,
    ...(done()
      ? {
          status: "done",
          text: answer,
          updatedAt: at + 100,
          data: {
            runFrom: 0,
            process: calls.map(({ type, id, text, thinking }) =>
              type === "toolCall"
                ? { type: "tool", id }
                : { type, text: text ?? thinking },
            ),
            activity: calls
              .filter(({ type }) => type === "toolCall")
              .map(({ id, name, arguments: input }) => {
                const out = run.find((row) => row.toolCallId === id)!;
                return {
                  id,
                  name,
                  input,
                  output: (out.content as { text: string }[])[0]!.text,
                  details: out.details,
                  status: "completed",
                };
              }),
          },
        }
      : { status: "working", text: "", updatedAt: at, data: { runFrom: 1 } }),
  });
  const members = (): MemberView[] => [
    {
      agentId: "ada",
      sessionId: "s-ada",
      lastSeq: 1,
      status: done() ? "idle" : "working",
      ...(done() ? {} : { activeReplyId: "ada-1" }),
    },
  ];
  return (
    <Host.Provider value={host}>
      <Palette.Provider value={() => palette(colorScheme())}>
        <SmoothScroll
          style={{ flex: 1, backgroundColor: palette(colorScheme()).canvas }}
        >
          <View style={{ flexDirection: "row", gap: 8, padding: 16 }}>
            <Button label="Play" onPress={play} />
            <Button label="Next" onPress={next} />
            <Button label="Brief" onPress={() => detail.set("brief")} />
            <Button label="Detailed" onPress={() => detail.set("detailed")} />
          </View>
          <View style={{ maxWidth: 760, paddingHorizontal: 16 }}>
            <ProcessDetails.Provider value={detail}>
              <Message
                item={item()}
                additions={[]}
                canInsert={false}
                onInsert={() => {}}
                phone={windowSize().width < 600}
                members={members()}
                onArtifact={() => {}}
                onWidgetDraft={() => {}}
                onTask={() => {}}
                onReadDraft={() => {}}
                registerAction={() => () => {}}
              />
            </ProcessDetails.Provider>
          </View>
        </SmoothScroll>
      </Palette.Provider>
    </Host.Provider>
  );
}
mount(Fixture);
