import type { MessageView } from "@eta/client-contracts";
import type { ViewRef } from "nsh";
import { cleanup, List, mount, signal, Text, View } from "nsh";
import { Button } from "../../src/components";
import {
  createQuoteSelection,
  QuoteSelectionOverlay,
} from "../../src/pages/chat/quote-selection";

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

const scrollItems = Array.from({ length: 24 }, (_, index) => ({
  id: `row-${index}`,
  label: `Row ${index}`,
}));

// Longer than the frame for which the engine keeps handling queued events, so
// the timers that are due run before the next one.
const slowHandlerMs = 50;

function QuoteOverlayFixture() {
  const quoted = signal("");
  const quoteCount = signal(0);
  let replyAnchor: ViewRef | undefined;
  let clearTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => {
    if (clearTimer !== undefined) clearTimeout(clearTimer);
  });

  const controller = createQuoteSelection({
    phone: () => false,
    onQuote: (_conversationId, text) => {
      quoted.set(text);
      quoteCount.update((count) => count + 1);
    },
  });
  cleanup(() => controller.dispose());

  const phase = signal("");
  // Armed, the next pointer-down empties the selection in the capture phase,
  // before the Quote button's pressStart. That is the desktop order. The web
  // path below still clears 10ms after the press.
  let desktopOrder = false;
  let clearedThisGesture = false;
  // Armed, each release event of the Quote button takes longer than a frame.
  let slowRelease = false;

  function stallRelease() {
    if (!slowRelease) return;
    const until = Date.now() + slowHandlerMs;
    while (Date.now() < until);
  }

  function selectReply() {
    clearScheduled = false;
    controller.select(
      reply,
      {
        text: "Quoted reply line",
        start: 0,
        dragging: false,
        pageBounds: {
          origin: { x: 100, y: 200 },
          size: { width: 160, height: 24 },
        },
        read: () => "Quoted reply line",
      },
      replyAnchor,
    );
  }

  let clearScheduled = false;
  function scheduleAsyncClear() {
    if (!controller.current() || clearScheduled) return;
    clearScheduled = true;
    if (clearTimer !== undefined) clearTimeout(clearTimer);
    clearTimer = setTimeout(() => {
      clearTimer = undefined;
      clearScheduled = false;
      controller.select(reply, emptySelection, replyAnchor);
    }, 10);
  }

  function pointerDown() {
    if (!desktopOrder) {
      scheduleAsyncClear();
      return;
    }
    desktopOrder = false;
    clearedThisGesture = true;
    controller.select(reply, emptySelection, replyAnchor);
    phase.set(controller.current() ? "button-up" : "button-down");
  }

  const fixtureController = {
    ...controller,
    select(...args: Parameters<typeof controller.select>) {
      clearScheduled = false;
      controller.select(...args);
    },
    pressStart() {
      if (desktopOrder || clearedThisGesture) {
        const alreadyCleared = clearedThisGesture;
        desktopOrder = false;
        clearedThisGesture = false;
        if (!alreadyCleared) {
          controller.select(reply, emptySelection, replyAnchor);
          phase.set(controller.current() ? "button-up" : "button-down");
        }
        controller.pressStart();
        return;
      }
      controller.pressStart();
      scheduleAsyncClear();
    },
    pressEnd() {
      controller.pressEnd();
      stallRelease();
    },
  };

  return (
    <View style={{ flex: 1, padding: 16, gap: 12 }}>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button label="Select reply" onPress={selectReply} />
        <Button
          label="Desktop order"
          onPress={() => {
            clearedThisGesture = false;
            desktopOrder = true;
          }}
        />
        <Button
          label="Slow release"
          onPress={() => {
            slowRelease = true;
          }}
        />
      </View>
      <View
        style={{ flex: 1, gap: 12 }}
        // Web: a pointer-down clears the selection 10ms later. Desktop order:
        // the same pointer-down empties it before the button's pressStart.
        onTouchStartCapture={pointerDown}
        onTouchEnd={stallRelease}
      >
        <View
          testID="outside-area"
          role="button"
          accessibilityLabel="Outside"
          onPress={() => {}}
          style={{ padding: 8 }}
        >
          <Text>Outside</Text>
        </View>
        <View
          ref={(node) => {
            replyAnchor = node;
          }}
          style={{ padding: 12 }}
        >
          <Text>Quoted reply line</Text>
        </View>
        <List
          testID="timeline-list"
          style={{ height: 180 }}
          each={scrollItems}
          keyExtractor={(item) => item.id}
          onScroll={() => controller.dismiss()}
        >
          {(item) => (
            <View style={{ height: 36, justifyContent: "center" }}>
              <Text>{item().label}</Text>
            </View>
          )}
        </List>
        <Text>{`quoted:${quoted()}`}</Text>
        <Text>{`count:${quoteCount()}`}</Text>
        <Text>{`phase:${phase()}`}</Text>
        <QuoteSelectionOverlay controller={fixtureController} />
      </View>
    </View>
  );
}

mount(QuoteOverlayFixture);
