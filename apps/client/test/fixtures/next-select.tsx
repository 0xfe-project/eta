import { mount, signal, Storage, Text, View } from "nsh";
import { Modal, NextSelect } from "../../src/next/ui";
import { palette, Palette } from "../../src/shared/theme";

const labels = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta"];

function Fixture(props: {
  initial: string;
  disabledValues: string[];
  inactive: string | null;
  freeze: boolean;
  extra: number;
  empty: boolean;
  dialog: boolean;
}) {
  const value = signal(props.initial);
  const changes = signal<string[]>([]);
  const reversed = signal(false);
  const busy = signal(false);
  const dialog = signal(props.dialog);
  const rows = Array.from({ length: props.extra }, (_, i) => `Row ${i}`);
  const options = () => {
    const all = [...labels, ...rows].map((label) => ({
      value: label.toLowerCase(),
      label,
      disabled: props.disabledValues.includes(label.toLowerCase()),
    }));
    if (props.empty) all.unshift({ value: "", label: "None", disabled: false });
    return reversed() ? [...all].reverse() : all;
  };

  const select = () => (
    <NextSelect
      label="Pick"
      testID="pick"
      popupTestID="pick-popup"
      value={value()}
      options={options()}
      disabled={props.inactive === "disabled"}
      busy={props.inactive === "busy" || busy()}
      freezeOrderWhileOpen={props.freeze}
      onChange={(next) => {
        changes.update((all) => [...all, next || "(empty)"]);
        value.set(next);
      }}
    />
  );

  return (
    <Palette.Provider value={() => palette("light")}>
      <View style={{ flex: 1, gap: 8, padding: 8 }}>
        <Text>{`value: ${value()}`}</Text>
        <Text>{`changes: ${changes().join(" ")}`}</Text>
        <View
          role="button"
          accessibilityLabel="Reorder soon"
          onPress={() => setTimeout(() => reversed.set(true), 1000)}
        >
          <Text>Reorder soon</Text>
        </View>
        <If when={props.dialog} else={select()}>
          <If when={dialog()}>
            <Modal title="Dialog" onClose={() => dialog.set(false)}>
              <Text>dialog open</Text>
              {select()}
            </Modal>
          </If>
        </If>
        <View
          role="button"
          accessibilityLabel="Busy soon"
          onPress={() => {
            setTimeout(() => busy.set(true), 1000);
            setTimeout(() => busy.set(false), 2000);
          }}
        >
          <Text>Busy soon</Text>
        </View>
      </View>
    </Palette.Provider>
  );
}

void Promise.all(
  ["initial", "disabled", "inactive", "freeze", "extra", "empty", "dialog"].map(
    (key) => Storage.getItem(key),
  ),
).then(([initial, disabled, inactive, freeze, extra, empty, dialog]) =>
  mount(() => (
    <Fixture
      initial={initial ?? "gamma"}
      disabledValues={(disabled ?? "beta").split(",")}
      inactive={inactive}
      freeze={freeze === "on"}
      extra={Number(extra ?? 0)}
      empty={empty === "on"}
      dialog={dialog === "on"}
    />
  )),
);
