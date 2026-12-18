import { mount, signal, View } from "nsh";
import { Modal } from "../../src/next/ui/modal";
import { NextText } from "../../src/next/ui/text";

function Fixture() {
  const shown = signal(false);
  const closed = signal(0);

  return (
    <View style={{ flex: 1, padding: 16, gap: 8 }}>
      <NextText>{`Closed:${closed()}`}</NextText>
      <View
        role="button"
        accessibilityLabel="Open modal"
        onPress={() => shown.set(true)}
        style={{ height: 44 }}
      >
        <NextText>Open modal</NextText>
      </View>
      <If when={shown()}>
        <Modal
          title="Plain modal"
          testID="next-plain-modal"
          onClose={() => {
            closed.update((n) => n + 1);
            shown.set(false);
          }}
        >
          <NextText>plain body</NextText>
        </Modal>
      </If>
    </View>
  );
}

mount(Fixture);
