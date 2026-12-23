import { mount, signal, Text, View } from "nsh";
import { Segmented, Tabs } from "../../src/ui/tabs";

type Letter = "a" | "b" | "c" | "d";

const letters = [
  { value: "a", label: "Alpha" },
  { value: "b", label: "Beta", disabled: true },
  { value: "c", label: "Gamma" },
  { value: "d", label: "Delta" },
] as const;

const blank = [
  { value: "", label: "None" },
  { value: "c", label: "Gamma" },
  { value: "d", label: "Delta" },
] as const;

type Scene = "underline" | "sidebar" | "segmented";

const scenes: readonly Scene[] = ["underline", "sidebar", "segmented"];

function App() {
  const scene = signal<Scene | "blank">("underline");
  const value = signal<Letter>("a");
  const blankValue = signal<"" | "c" | "d">("");
  const log = signal<string[]>([]);
  const note = (entry: string) => log.update((all) => [...all, entry]);
  const pick = (next: Letter) => {
    note(next);
    value.set(next);
  };

  return (
    <View>
      <Each of={scenes}>
        {(name) => (
          <View focusable={false} onPress={() => scene.set(name())}>
            <Text>{`show ${name()}`}</Text>
          </View>
        )}
      </Each>
      <Each of={["a", "b", "c", "d", "x"] as const}>
        {(next) => (
          <View focusable={false} onPress={() => value.set(next() as Letter)}>
            <Text>{`set ${next()}`}</Text>
          </View>
        )}
      </Each>
      <Text>{`log:${log().join(",")}`}</Text>
      <View focusable={false} onPress={() => scene.set("blank")}>
        <Text>show blank</Text>
      </View>

      <View role="button" focusable onPress={() => note("before")}>
        <Text>before</Text>
      </View>
      <If when={scene() === "underline"}>
        <Tabs<Letter> options={letters} value={value()} onChange={pick} />
      </If>
      <If when={scene() === "sidebar"}>
        <Tabs<Letter>
          options={letters}
          value={value()}
          variant="sidebar"
          onChange={pick}
        />
      </If>
      <If when={scene() === "segmented"}>
        <Segmented<Letter> options={letters} value={value()} onChange={pick} />
      </If>
      <If when={scene() === "blank"}>
        <Segmented<"" | "c" | "d">
          options={blank}
          value={blankValue()}
          onChange={(next) => {
            note(next || "(empty)");
            blankValue.set(next);
          }}
        />
      </If>
      <View role="button" focusable onPress={() => note("after")}>
        <Text>after</Text>
      </View>
    </View>
  );
}

mount(() => <App />);
