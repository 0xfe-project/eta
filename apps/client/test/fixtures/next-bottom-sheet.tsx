import { mount, signal, View } from "nsh";
import { NextBottomSheet } from "../../src/next/ui/bottom-sheet";
import { NextText } from "../../src/next/ui/text";

function Fixture() {
  const shown = signal(false);
  const closed = signal(0);

  return (
    <View style={{ flex: 1, padding: 16, gap: 8 }}>
      <NextText>{`Closed:${closed()}`}</NextText>
      <View
        role="button"
        accessibilityLabel="Open sheet"
        onPress={() => shown.set(true)}
        style={{ height: 44 }}
      >
        <NextText>Open sheet</NextText>
      </View>
      <If when={shown()}>
        <NextBottomSheet
          onClose={() => {
            closed.update((n) => n + 1);
            shown.set(false);
          }}
        >
          <NextText>Sheet body</NextText>
        </NextBottomSheet>
      </If>
    </View>
  );
}

mount(Fixture);
