import type { KeyEvent } from "nsh";
import { mount, signal, Text, View } from "nsh";
import { createAdjustable } from "../../src/ui/adjustable";
import { createPressable } from "../../src/ui/pressable";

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

mount(() => <App />);
