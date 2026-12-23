import { mount, signal, Storage, Text, View } from "nsh";
import { SkillSwitchRow } from "../../src/next/pages/plugins/skill-switch-row";

function Fixture(props: { frozen: boolean }) {
  const checked = signal(false);
  const changes = signal<string[]>([]);
  return (
    <View style={{ padding: 16, width: 320 }}>
      <Text>{`changes:${changes().join(",")}`}</Text>
      <SkillSwitchRow
        label="Target"
        checked={checked()}
        onChange={(next) => {
          changes.set([...changes(), String(next)]);
          if (!props.frozen) checked.set(next);
        }}
      />
    </View>
  );
}

void Storage.getItem("mode").then((mode) =>
  mount(() => <Fixture frozen={mode === "frozen"} />),
);
