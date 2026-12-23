import { mount, signal, Storage, Text, View } from "nsh";
import { TogglePill } from "../../src/next/pages/automations/automations-controls";
import { SetToggle } from "../../src/next/pages/settings/settings-primitives";
import { ToggleSwitch } from "../../src/ui/selection-controls";

function Fixture(props: { kind: string; frozen: boolean; disabled: boolean }) {
  const checked = signal(false);
  const changes = signal<string[]>([]);
  const change = (next: boolean) => {
    changes.set([...changes(), String(next)]);
    if (!props.frozen) checked.set(next);
  };
  return (
    <View style={{ padding: 16, alignItems: "flex-start" }}>
      <Text>{`changes:${changes().join(",")}`}</Text>
      <View>
        <If when={props.kind === "legacy"}>
          <ToggleSwitch
            label="Target"
            checked={checked()}
            disabled={props.disabled}
            onChange={change}
          />
        </If>
        <If when={props.kind === "set"}>
          <SetToggle
            testID="target"
            label="Target"
            checked={checked()}
            disabled={props.disabled}
            onChange={change}
          />
        </If>
        <If when={props.kind === "pill"}>
          <TogglePill
            testID="target"
            label="Target"
            on={checked()}
            disabled={props.disabled}
            onToggle={() => change(!checked())}
          />
        </If>
      </View>
    </View>
  );
}

void Promise.all([Storage.getItem("kind"), Storage.getItem("mode")]).then(
  ([kind, mode]) =>
    mount(() => (
      <Fixture
        kind={kind ?? "set"}
        frozen={mode === "frozen"}
        disabled={mode === "disabled"}
      />
    )),
);
