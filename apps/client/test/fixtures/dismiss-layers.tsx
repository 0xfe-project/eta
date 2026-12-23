import { mount, signal, Text, View } from "nsh";
import { createDismissable } from "../../src/shared/dismissable";

// Layers that come and go: each "Open" mounts one, Escape closes it. Nothing else holds a layer, so
// the second layer is opened after the first one is gone.
function Layer(props: { onDismiss: () => void }) {
  createDismissable({ onDismiss: props.onDismiss });
  return <Text>layer open</Text>;
}

function App() {
  const shown = signal(false);
  const closed = signal(0);
  return (
    <View>
      <View
        role="button"
        accessibilityLabel="Open"
        onPress={() => shown.set(true)}
      >
        <Text>Open</Text>
      </View>
      <Text>{`closed: ${closed()}`}</Text>
      <If when={shown()}>
        <Layer
          onDismiss={() => {
            shown.set(false);
            closed.update((n) => n + 1);
          }}
        />
      </If>
    </View>
  );
}

mount(() => <App />);
