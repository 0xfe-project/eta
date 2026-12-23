import { mount, signal, Text, View } from "nsh";
import { SegControl } from "../../src/next/ui/seg-control";

const numbers = [
  { value: 1, label: "One" },
  { value: 2, label: "Two", disabled: true },
  { value: 3, label: "Three" },
] as const;

type Scene = "seg" | "seg-off";

function App() {
  const scene = signal<Scene>("seg");
  const number = signal(1);
  const log = signal<string[]>([]);
  const note = (entry: string) => log.update((all) => [...all, entry]);
  const pick = (next: number) => {
    note(`${typeof next}-${next}`);
    number.set(next);
  };

  return (
    <View>
      <Each of={["seg", "seg-off"] as const}>
        {(name) => (
          <View focusable={false} onPress={() => scene.set(name())}>
            <Text>{`show ${name()}`}</Text>
          </View>
        )}
      </Each>
      <View focusable={false} onPress={() => number.set(1)}>
        <Text>set number 1</Text>
      </View>
      <Text>{`log:${log().join(",")}`}</Text>

      <View role="button" focusable onPress={() => note("before")}>
        <Text>before</Text>
      </View>
      <SegControl<number>
        testID="seg"
        disabled={scene() === "seg-off"}
        options={numbers}
        value={number()}
        onChange={pick}
      />
      <View role="button" focusable onPress={() => note("after")}>
        <Text>after</Text>
      </View>
    </View>
  );
}

mount(() => <App />);
