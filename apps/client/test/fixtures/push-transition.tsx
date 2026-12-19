import { mount, signal, Text, View } from "nsh";
import { PushStack } from "../../src/next/ui/push-stack";
import {
  dispatchBackProgress,
  registerBackHandler,
} from "../../src/shared/back-handler";
import { createLeavingSnapshot } from "../../src/shared/push-transition";
import { grow } from "../../src/shared/theme";

function PushTransitionFixture() {
  const activeItem = signal<string>("");
  const animated = signal(true);
  const parentBackCount = signal(0);
  const snapshot = createLeavingSnapshot(() => activeItem() || undefined);

  registerBackHandler({
    priority: "navigation",
    enabled: () => true,
    onBack: () => {
      parentBackCount.update((n) => n + 1);
      return true;
    },
  });

  return (
    <View style={grow}>
      <Text testID="parent-back-count">{`parent-back:${parentBackCount()}`}</Text>
      <View
        testID="toggle-animated"
        role="button"
        onPress={() => animated.set(!animated())}
      >
        <Text>Toggle Animated</Text>
      </View>
      <View
        testID="scrub-start-left"
        role="button"
        onPress={() => {
          dispatchBackProgress({
            phase: "start",
            progress: 0.05,
            edge: "left",
          });
          dispatchBackProgress({ phase: "move", progress: 0.5, edge: "left" });
        }}
      >
        <Text>Scrub Left</Text>
      </View>
      <View
        testID="scrub-cancel-left"
        role="button"
        onPress={() =>
          dispatchBackProgress({ phase: "cancel", progress: 0.5, edge: "left" })
        }
      >
        <Text>Cancel Left</Text>
      </View>
      <View
        testID="scrub-end-left"
        role="button"
        onPress={() => {
          dispatchBackProgress({ phase: "start", progress: 0.1, edge: "left" });
          dispatchBackProgress({ phase: "move", progress: 1, edge: "left" });
          dispatchBackProgress({ phase: "end", progress: 1, edge: "left" });
        }}
      >
        <Text>End Left</Text>
      </View>
      <View
        testID="scrub-end-right"
        role="button"
        onPress={() => {
          dispatchBackProgress({
            phase: "start",
            progress: 0.1,
            edge: "right",
          });
          dispatchBackProgress({ phase: "move", progress: 1, edge: "right" });
          dispatchBackProgress({ phase: "end", progress: 1, edge: "right" });
        }}
      >
        <Text>End Right</Text>
      </View>
      <PushStack
        testID="push-stack"
        pushedTestID="pushed-layer"
        open={Boolean(activeItem())}
        animated={animated()}
        onBack={() => activeItem.set("")}
        backPriority="detail"
        base={() => (
          <View testID="base-view" style={grow}>
            <Text>Base List</Text>
            <View
              testID="open-alpha"
              role="button"
              onPress={() => activeItem.set("Alpha")}
            >
              <Text>Open Alpha</Text>
            </View>
            <View
              testID="open-beta"
              role="button"
              onPress={() => activeItem.set("Beta")}
            >
              <Text>Open Beta</Text>
            </View>
          </View>
        )}
        pushed={() => (
          <View testID="detail-view" style={grow}>
            <Text testID="detail-title">{`Detail:${snapshot() ?? ""}`}</Text>
            <View
              testID="close-detail"
              role="button"
              onPress={() => activeItem.set("")}
            >
              <Text>Back</Text>
            </View>
          </View>
        )}
      />
    </View>
  );
}

mount(PushTransitionFixture);
