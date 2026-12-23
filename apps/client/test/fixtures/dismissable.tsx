import { mount, signal, Text, View } from "nsh";
import { createDismissable, layerStack } from "../../src/shared/dismissable";

function App() {
  const dismissLog = signal<string[]>([]);
  const topEnabled = signal(true);
  const showSecond = signal(true);
  const first = createDismissable({
    onDismiss: () => dismissLog.update((all) => [...all, "first"]),
  });

  return (
    <View>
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
