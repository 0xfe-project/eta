import { mount, signal, Text, View } from "nsh";
import { SearchField } from "../../src/ui/search-field";

type Scene = "plain" | "locked" | "no-submit";

function App() {
  const scene = signal<Scene>("plain");
  const value = signal("");
  const log = signal<string[]>([]);
  const note = (entry: string) => log.update((all) => [...all, entry]);
  const change = (next: string) => {
    note(`change:${next}`);
    value.set(next);
  };

  return (
    <View>
      <Each of={["plain", "locked", "no-submit"] as const}>
        {(name) => (
          <View focusable={false} onPress={() => scene.set(name())}>
            <Text>{`show ${name()}`}</Text>
          </View>
        )}
      </Each>
      <Text>{`log:${log().join(",")}`}</Text>
      <Text>{`value:${value()}`}</Text>

      <If when={scene() === "plain"}>
        <SearchField
          label="Find"
          value={value()}
          onChange={change}
          onSubmit={() => note("submit")}
        />
      </If>
      <If when={scene() === "locked"}>
        <SearchField
          label="Find"
          value={value()}
          clearable={false}
          onChange={change}
        />
      </If>
      <If when={scene() === "no-submit"}>
        <SearchField label="Find" value={value()} onChange={change} />
      </If>
    </View>
  );
}

mount(() => <App />);
