import type { KeyEvent } from "nsh";
import { mount, signal, Text, View } from "nsh";
import {
  createAdjustable,
  createDismissable,
  createPressable,
  createRovingFocus,
  createTypeahead,
} from "../../src/ui/behaviors";
import { layerStack } from "../../src/shared/dismissable";

function keyEvent(key: string, shift = false): KeyEvent {
  return {
    key,
    code: "",
    modifiers: {
      alt: false,
      altGraph: false,
      control: false,
      platform: false,
      shift,
    },
    repeat: false,
    isComposing: false,
    defaultPrevented: false,
    timestamp: 0,
    cancelled: false,
  };
}

function App() {
  const pressCount = signal(0);
  const disabledPress = signal(false);
  const busyPress = signal(false);
  const pressable = createPressable({
    label: () => "Action",
    disabled: disabledPress,
    busy: busyPress,
    onPress: () => pressCount.update((n) => n + 1),
  });

  const dismissLog = signal<string[]>([]);
  const topEnabled = signal(true);
  const showSecond = signal(true);
  const first = createDismissable({
    onDismiss: () => dismissLog.update((all) => [...all, "first"]),
  });

  const items = [
    { id: "alpha", label: "Alpha" },
    { id: "beta", label: "Beta", disabled: true },
    { id: "gamma", label: "Gamma" },
    { id: "delta", label: "Delta" },
  ] as const;
  const roving = createRovingFocus({
    orientation: "horizontal",
    items: () => items,
  });
  const matched = signal("");
  const typeahead = createTypeahead({
    items: () => items,
    activeId: roving.activeId,
    onMatch: (id) => {
      matched.set(id);
      roving.focusId(id as (typeof items)[number]["id"]);
    },
  });
  const width = signal(300);
  const adjustable = createAdjustable({
    min: () => 200,
    max: () => 500,
    value: width,
    step: 20,
    largeStep: 100,
    onChange: width.set,
  });

  return (
    <View>
      <View {...pressable.viewProps()} testID="pressable">
        <Text>{`press:${pressCount()}`}</Text>
      </View>
      <View onPress={() => disabledPress.set(!disabledPress())}>
        <Text>Toggle disabled</Text>
      </View>
      <View onPress={() => busyPress.set(!busyPress())}>
        <Text>Toggle busy</Text>
      </View>

      <If when={showSecond()}>
        <SecondDismissable
          enabled={topEnabled}
          onDismiss={() => {
            dismissLog.update((all) => [...all, "second"]);
            showSecond.set(false);
          }}
        />
      </If>
      <View onPress={() => layerStack.dismissTop("escape-key")}>
        <Text>Dismiss top</Text>
      </View>
      <View onPress={() => topEnabled.set(!topEnabled())}>
        <Text>Toggle top enabled</Text>
      </View>
      <Text>{`first on top: ${first.isTop()}`}</Text>
      <Text testID="dismiss-state">{`stack:${layerStack.size()} log:${dismissLog().join(",")}`}</Text>

      <View onPress={() => roving.onKeyDown(keyEvent("ArrowRight"))}>
        <Text>Rove right</Text>
      </View>
      <View onPress={() => roving.onKeyDown(keyEvent("End"))}>
        <Text>Rove end</Text>
      </View>
      <View onPress={() => typeahead.onKeyDown(keyEvent("d"))}>
        <Text>Type d</Text>
      </View>
      <Text testID="roving-state">{`active:${roving.activeId()} match:${matched()}`}</Text>

      <View onPress={() => adjustable.onKeyDown(keyEvent("ArrowRight"))}>
        <Text>Step up</Text>
      </View>
      <View onPress={() => adjustable.onKeyDown(keyEvent("ArrowRight", true))}>
        <Text>Large up</Text>
      </View>
      <View onPress={() => adjustable.onKeyDown(keyEvent("Home"))}>
        <Text>Adj min</Text>
      </View>
      <Text testID="adj-state">{`width:${width()}`}</Text>
    </View>
  );
}

function SecondDismissable(props: {
  enabled: () => boolean;
  onDismiss: () => void;
}) {
  createDismissable({
    onDismiss: props.onDismiss,
    enabled: props.enabled,
  });
  return <View />;
}

mount(() => <App />);
