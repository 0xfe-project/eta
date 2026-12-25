import { cleanup, mount, signal, Text, View } from "nsh";
import { Screen } from "../../src/components/theme";
import { Label, LayoutSelect } from "../../src/ui";
import { FieldDialog } from "../../src/ui/dialogs";

const choices = [
  { value: "alpha", title: "Alpha" },
  { value: "beta", title: "Beta" },
  { value: "gamma", title: "Gamma" },
];

function App() {
  const dialogOpen = signal(false);
  const value = signal("Initial");
  const valid = signal(true);
  const busy = signal(false);
  const saves = signal(0);

  const timersCleared = signal(0);
  const timersFiredWhileClosed = signal(0);
  const trackedTimers = new Set<ReturnType<typeof setTimeout>>();

  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
    const [fn, delay, ...rest] = args;
    if (delay === 50 && typeof fn === "function") {
      let id: ReturnType<typeof setTimeout>;
      id = origSetTimeout(
        () => {
          trackedTimers.delete(id);
          if (!dialogOpen()) timersFiredWhileClosed.update((n) => n + 1);
          (fn as (...inner: unknown[]) => void)(...rest);
        },
        delay,
        ...rest,
      );
      trackedTimers.add(id);
      return id;
    }
    return origSetTimeout(...args);
  }) as typeof setTimeout;
  globalThis.clearTimeout = ((
    id: ReturnType<typeof setTimeout> | undefined,
  ) => {
    if (id !== undefined && trackedTimers.delete(id)) {
      timersCleared.update((n) => n + 1);
    }
    origClearTimeout(id);
  }) as typeof clearTimeout;
  cleanup(() => {
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
  });

  const selectDisabled = signal(true);
  const selectValue = signal("alpha");
  const selectChanges = signal(0);

  return (
    <View style={{ padding: 16, gap: 12 }}>
      <View onPress={() => dialogOpen.set(true)}>
        <Text>Open dialog</Text>
      </View>
      <Text>{`saves:${saves()}`}</Text>
      <Text>{`valid:${valid()}`}</Text>
      <Text>{`busy:${busy()}`}</Text>
      <Text>{`cleared:${timersCleared()}`}</Text>
      <Text>{`firedClosed:${timersFiredWhileClosed()}`}</Text>

      <If when={dialogOpen()}>
        <FieldDialog
          title="Rename item"
          label="Item name"
          value={value()}
          phone={false}
          busy={busy()}
          valid={valid()}
          selectAll
          description={
            <View style={{ gap: 4 }}>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <View onPress={() => valid.set(!valid())}>
                  <Text>Toggle valid</Text>
                </View>
                <View onPress={() => busy.set(!busy())}>
                  <Text>Toggle busy</Text>
                </View>
              </View>
              <Text>{`modal-saves:${saves()}`}</Text>
              <Text>{`modal-valid:${valid()}`}</Text>
              <Text>{`modal-busy:${busy()}`}</Text>
            </View>
          }
          onChange={value.set}
          onSave={() => saves.update((n) => n + 1)}
          onClose={() => dialogOpen.set(false)}
        />
      </If>

      <Screen.Provider value={() => "phone"}>
        <View testID="select-wrap">
          <LayoutSelect
            accessibilityLabel="Guarded select"
            items={choices}
            value={selectValue()}
            disabled={selectDisabled()}
            onChange={({ value: next }) => {
              selectChanges.update((n) => n + 1);
              selectValue.set(next ?? "alpha");
            }}
            trigger={
              <View focusable>
                <Label>{selectValue()}</Label>
              </View>
            }
          />
        </View>
      </Screen.Provider>
      <View onPress={() => selectDisabled.set(!selectDisabled())}>
        <Text>Toggle select disabled</Text>
      </View>
      <View onPress={() => origSetTimeout(() => selectDisabled.set(true), 200)}>
        <Text>Disable soon</Text>
      </View>
      <Text>{`select:${selectValue()}`}</Text>
      <Text>{`selectChanges:${selectChanges()}`}</Text>
      <Text>{`selectDisabled:${selectDisabled()}`}</Text>
    </View>
  );
}

mount(() => <App />);
