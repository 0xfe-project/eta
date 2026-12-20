import { mount, signal, Text, View } from "nsh";
import { PushStack } from "../../src/next/ui/push-stack";
import {
  dispatchBackProgress,
  isProgressListenerAttached,
  registerBackHandler,
} from "../../src/shared/back-handler";
import { createLeavingSnapshot } from "../../src/shared/push-transition";
import { grow } from "../../src/shared/theme";

function PushTransitionFixture() {
  const activeItem = signal<string>("");
  const animated = signal(true);
  const parentBackCount = signal(0);
  const onBackCount = signal(0);
  const overlayOpen = signal(false);
  const baseMountCount = signal(0);
  const forceCompositor = signal(false);
  const snapshot = createLeavingSnapshot(() => activeItem() || undefined);

  registerBackHandler({
    priority: "overlay",
    enabled: () => overlayOpen(),
    onBack: () => {
      overlayOpen.set(false);
      return true;
    },
  });

  registerBackHandler({
    priority: "navigation",
    enabled: () => true,
    onBack: () => {
      parentBackCount.update((n) => n + 1);
      return true;
    },
  });

  function BaseLayer() {
    baseMountCount.update((n) => n + 1);
    const localCounter = signal(0);
    return (
      <View testID="base-view" style={grow}>
        <Text>Base List</Text>
        <Text testID="base-local-counter">{`base-counter:${localCounter()}`}</Text>
        <View
          testID="inc-base-counter"
          role="button"
          onPress={() => localCounter.update((n) => n + 1)}
        >
          <Text>Inc Base</Text>
        </View>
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
    );
  }

  return (
    <View style={grow}>
      <Text testID="parent-back-count">{`parent-back:${parentBackCount()}`}</Text>
      <Text testID="on-back-count">{`on-back:${onBackCount()}`}</Text>
      <Text testID="base-mount-count">{`base-mounts:${baseMountCount()}`}</Text>
      <Text testID="progress-attached">{`progress:${isProgressListenerAttached()}`}</Text>
      <View
        testID="use-compositor"
        role="button"
        onPress={() => forceCompositor.set(true)}
      >
        <Text>Force Compositor</Text>
      </View>
      <View
        testID="toggle-overlay"
        role="button"
        onPress={() => overlayOpen.update((v) => !v)}
      >
        <Text>Toggle Overlay</Text>
      </View>
      <If when={overlayOpen()}>
        <View testID="test-overlay">
          <Text>Overlay Open</Text>
        </View>
      </If>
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
      <If when={forceCompositor()}>
        <PushStack
          testID="push-stack"
          pushedTestID="pushed-layer"
          open={Boolean(activeItem())}
          animated={animated()}
          native={false}
          onBack={() => {
            onBackCount.update((n) => n + 1);
            activeItem.set("");
          }}
          backPriority="detail"
          base={() => <BaseLayer />}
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
      </If>
      <If when={!forceCompositor()}>
        <PushStack
          testID="push-stack"
          pushedTestID="pushed-layer"
          open={Boolean(activeItem())}
          animated={animated()}
          onBack={() => {
            onBackCount.update((n) => n + 1);
            activeItem.set("");
          }}
          backPriority="detail"
          base={() => <BaseLayer />}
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
      </If>
    </View>
  );
}

mount(PushTransitionFixture);
