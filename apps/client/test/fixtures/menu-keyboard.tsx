import { mount, signal, Storage, Text, View, windowSize } from "nsh";
import { MenuFrame, MenuRow } from "../../src/components/menu";
import { Screen } from "../../src/components/theme";
import { layerStack } from "../../src/shared/dismissable";
import { createDismissable } from "../../src/ui/behaviors";
import { Modal } from "../../src/ui/dialog";
import { Field } from "../../src/ui/input";
import { Popover } from "../../src/ui/popover";

const row = { height: 32 };

function Lower(props: { onDismiss: () => void }) {
  createDismissable({ onDismiss: props.onDismiss });
  return <Text>lower layer open</Text>;
}

function Button(props: { label: string; onPress: () => void }) {
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
    >
      <Text>{props.label}</Text>
    </View>
  );
}

function Inner() {
  const focused = signal(false);
  const open = signal<string[]>([]);
  return (
    <>
      <Text>{`inner: ${open().join(" ")}`}</Text>
      <Text>{`on inner: ${focused()}`}</Text>
      <View
        style={{ alignItems: "flex-start" }}
        onFocusIn={() => focused.set(true)}
      >
        <MenuFrame
          native={false}
          popupStyle={{ width: 200 }}
          onOpenChange={(next) => open.update((all) => [...all, `${next}`])}
          trigger={
            <View accessibilityLabel="Sub" style={{ height: 24, width: 90 }}>
              <Text>Sub</Text>
            </View>
          }
        >
          <MenuRow label="Sub row" style={row} onSelect={() => {}}>
            <Text>Sub row</Text>
          </MenuRow>
        </MenuFrame>
      </View>
    </>
  );
}

function Nest(props: { host: string }) {
  const open = signal(false);
  const trigger = (
    <View
      role="button"
      accessibilityLabel="Host"
      style={{ height: 24, width: 90 }}
    >
      <Text>Host</Text>
    </View>
  );
  return props.host === "menu" ? (
    <MenuFrame
      native={false}
      popupStyle={{ width: 200 }}
      open={open()}
      onOpenChange={(next) => open.set(next)}
      trigger={trigger}
    >
      <Text>host body</Text>
      <Inner />
    </MenuFrame>
  ) : (
    <Popover
      open={open()}
      onOpenChange={(next) => open.set(next)}
      trigger={trigger}
    >
      <View style={{ padding: 8 }}>
        <Text>host body</Text>
        <Inner />
      </View>
    </Popover>
  );
}

function Fixture(props: {
  checked: string | null;
  panel: string;
  host: string | null;
  many: number;
}) {
  const log = signal<string[]>([]);
  const say = (line: string) => log.update((all) => [...all, line]);
  const early = signal(false);
  const disabled = signal(false);
  const lower = signal(false);
  const dialog = signal(false);
  const search = signal("");
  const many = Array.from({ length: props.many }, (_, i) => `Row ${i}`);

  const Item = (item: { name: string; disabled?: boolean }) => (
    <MenuRow
      label={item.name}
      role="menuitemradio"
      checked={props.checked === item.name}
      disabled={item.disabled}
      style={row}
      onSelect={() => say(`select:${item.name}`)}
    >
      <Text>{item.name}</Text>
    </MenuRow>
  );

  return (
    <Screen.Provider
      value={() => (windowSize().width < 600 ? "phone" : "tablet")}
    >
      <View style={{ flex: 1, gap: 8, padding: 8 }}>
        <Text>{`log: ${log().join(" ")}`}</Text>
        <Text>{`layers: ${layerStack.size()}`}</Text>
        <MenuFrame
          native={false}
          scroll={props.panel !== "search"}
          disabled={disabled()}
          popupStyle={{ width: 200 }}
          onOpenChange={(next) => say(`open:${next}`)}
          trigger={
            <View accessibilityLabel="Menu" style={{ height: 24 }}>
              <Text>Menu</Text>
            </View>
          }
        >
          <If when={props.panel === "search"}>
            <Field label="Find" value={search()} onChange={search.set} />
          </If>
          <If when={early()}>
            <Item name="Early" />
          </If>
          <Item name="Alpha" />
          <Item name="Beta" disabled />
          <Item name="Gamma" />
          <Item name="Delta" />
          <Each of={many}>{(name) => <Item name={name()} />}</Each>
          <If when={props.many > 0}>
            <Item name="Zulu" />
          </If>
        </MenuFrame>
        <If when={props.host}>{(host) => <Nest host={host()} />}</If>
        <Button label="Lower" onPress={() => lower.set(true)} />
        <Button
          label="Insert soon"
          onPress={() => setTimeout(() => early.set(true), 1000)}
        />
        <Button
          label="Disable soon"
          onPress={() => setTimeout(() => disabled.set(true), 1000)}
        />
        <Button label="Enable" onPress={() => disabled.set(false)} />
        <Button
          label="Dialog soon"
          onPress={() => setTimeout(() => dialog.set(true), 1000)}
        />
        <If when={lower()}>
          <Lower onDismiss={() => lower.set(false)} />
        </If>
        <If when={dialog()}>
          <Modal title="Dialog" onClose={() => dialog.set(false)}>
            <Text>dialog open</Text>
          </Modal>
        </If>
      </View>
    </Screen.Provider>
  );
}

void Promise.all(
  ["checked", "panel", "host", "many"].map((key) => Storage.getItem(key)),
).then(([checked, panel, host, many]) =>
  mount(() => (
    <Fixture
      checked={checked}
      panel={panel ?? "rows"}
      host={host}
      many={Number(many ?? 0)}
    />
  )),
);
