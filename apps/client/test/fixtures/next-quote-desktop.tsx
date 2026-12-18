import type { MessageView } from "@eta/client-contracts";
import { cleanup, mount, signal, Text, View } from "nsh";
import { Button } from "../../src/components";
import { createQuoteSelection } from "../../src/app/quote-selection";
import { NextQuoteSelectionOverlay } from "../../src/next/pages/chat/message-stream";
import { NextComposer } from "../../src/next/pages/chat/composer";
import { createHost, Host } from "../../src/services/host";
import { grow, palette, Palette } from "../../src/shared/theme";

const reply: MessageView = {
  id: "reply-1",
  conversationId: "conv-1",
  seq: 1,
  kind: "message",
  author: "agent",
  agentId: "Ada",
  text: "Quoted reply line",
  thinking: "",
  status: "done",
  revision: 1,
  mentions: [],
  rootMessageId: null,
  replyToId: null,
  data: {},
  createdAt: 0,
  updatedAt: 0,
};

const emptySelection = {
  text: "",
  start: 0,
  dragging: false,
  read: () => "",
};

function NextQuoteDesktopFixture() {
  const host = createHost();
  host.address.set({ origin: "http://example.invalid" });
  host.call = (async () => ({})) as typeof host.call;

  const quote = signal<{ conversationId: string; text: string } | undefined>(
    undefined,
  );
  const phase = signal("");
  let desktopOrder = false;

  const controller = createQuoteSelection({
    phone: () => false,
    onQuote: (conversationId, text) => {
      quote.set({ conversationId, text });
    },
  });
  cleanup(() => controller.dispose());

  const shown = {
    ...controller,
    pressStart() {
      if (!desktopOrder) {
        controller.pressStart();
        return;
      }
      // Desktop mouse-down empties the selection before this button's pressStart.
      desktopOrder = false;
      controller.select(reply, emptySelection, undefined);
      phase.set(controller.current() ? "button-up" : "button-down");
      controller.pressStart();
    },
  };

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={() => palette("light")}>
        <View style={{ ...grow, padding: 16, gap: 12 }}>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button
              label="Select reply"
              onPress={() => {
                controller.select(
                  reply,
                  {
                    text: "Quoted reply line",
                    start: 0,
                    dragging: false,
                    pageBounds: {
                      origin: { x: 80, y: 160 },
                      size: { width: 160, height: 24 },
                    },
                    read: () => "Quoted reply line",
                  },
                  undefined,
                );
              }}
            />
            <Button
              label="Desktop order"
              onPress={() => {
                desktopOrder = true;
              }}
            />
          </View>
          <NextComposer conversationId="conv-1" members={[]} quote={quote()} />
          <Text>{`phase:${phase()}`}</Text>
          <NextQuoteSelectionOverlay controller={shown} />
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(NextQuoteDesktopFixture);
