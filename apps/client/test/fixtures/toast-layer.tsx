import { mount, signal, View } from "nsh";
import { NextText } from "../../src/next/ui/text";
import { toastMotion } from "../../src/shared/toast-motion";
import {
  activeToasts,
  dismissToast,
  showToast,
} from "../../src/shared/toast-store";

function ToastCard(props: { id: number; title: string }) {
  const presence = toastMotion(props.id);
  return (
    <View testID="toast-card" style={presence}>
      <NextText>{props.title}</NextText>
    </View>
  );
}

function Fixture() {
  const layer = signal<"first" | "second" | "none">("first");

  return (
    <View style={{ flex: 1, padding: 16, gap: 8 }}>
      <View
        role="button"
        accessibilityLabel="Show toast"
        onPress={() => showToast({ title: "Saved", duration: 60000 })}
        style={{ height: 44 }}
      >
        <NextText>Show toast</NextText>
      </View>
      <View
        role="button"
        accessibilityLabel="Dismiss toast"
        onPress={() => {
          const first = activeToasts()[0];
          if (first) dismissToast(first.id);
        }}
        style={{ height: 44 }}
      >
        <NextText>Dismiss toast</NextText>
      </View>
      <View
        role="button"
        accessibilityLabel="Swap layer"
        onPress={() =>
          layer.set(
            layer() === "first"
              ? "second"
              : layer() === "second"
                ? "none"
                : "first",
          )
        }
        style={{ height: 44 }}
      >
        <NextText>Swap layer</NextText>
      </View>
      <If when={layer() === "first"}>
        <Each of={activeToasts()} key={(toast) => toast.id}>
          {(toast) => <ToastCard id={toast().id} title={toast().title} />}
        </Each>
      </If>
      <If when={layer() === "second"}>
        <Each of={activeToasts()} key={(toast) => toast.id}>
          {(toast) => <ToastCard id={toast().id} title={toast().title} />}
        </Each>
      </If>
    </View>
  );
}

mount(Fixture);
