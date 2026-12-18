import { mount, signal, View } from "nsh";
import { NextBottomSheet } from "../../src/next/ui/bottom-sheet";
import { NextText } from "../../src/next/ui/text";

function Fixture() {
  const shown = signal(false);
  const refuse = signal(false);
  const closed = signal(0);
  const actions = signal(0);

  return (
    <View style={{ flex: 1, padding: 16, gap: 8 }}>
      <NextText>{`Closed:${closed()} Refuse:${refuse() ? 1 : 0} Actions:${actions()}`}</NextText>
      <View
        role="button"
        accessibilityLabel="Open sheet"
        onPress={() => shown.set(true)}
        style={{ height: 44 }}
      >
        <NextText>Open sheet</NextText>
      </View>
      <View
        role="button"
        accessibilityLabel="Toggle refuse"
        onPress={() => refuse.set(!refuse())}
        style={{ height: 44 }}
      >
        <NextText>Toggle refuse</NextText>
      </View>
      <If when={shown()}>
        <NextBottomSheet
          onClose={() => {
            closed.update((n) => n + 1);
            shown.set(false);
          }}
          onBeforeClose={() => !refuse()}
        >
          {(close) => (
            <View style={{ padding: 16, gap: 8 }}>
              <View
                role="button"
                accessibilityLabel="Allow close"
                onPress={() => refuse.set(false)}
                style={{ height: 44 }}
              >
                <NextText>Allow close</NextText>
              </View>
              <View
                role="button"
                accessibilityLabel="Cancel"
                onPress={close}
                style={{ height: 44 }}
              >
                <NextText>Cancel</NextText>
              </View>
              <View
                role="button"
                accessibilityLabel="Done"
                onPress={close}
                style={{ height: 44 }}
              >
                <NextText>Done</NextText>
              </View>
              <View
                role="button"
                accessibilityLabel="Act"
                onPress={() => actions.update((n) => n + 1)}
                style={{ height: 44 }}
              >
                <NextText>Act</NextText>
              </View>
              <View
                role="button"
                accessibilityLabel="Cancel and unmount"
                onPress={() => {
                  close();
                  shown.set(false);
                }}
                style={{ height: 44 }}
              >
                <NextText>Cancel and unmount</NextText>
              </View>
            </View>
          )}
        </NextBottomSheet>
      </If>
    </View>
  );
}

mount(Fixture);
