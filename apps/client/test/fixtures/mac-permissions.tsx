import { mount, Text, View } from "nsh";
import {
  createPermissionReading,
  macPermissions,
  openPermissionSettings,
} from "../../src/services/mac-permissions";

// Each macOS permission as the check says it ("<name>: <state>", "reading" until the first
// answer), a button that opens its page in System Settings, and "Check again".

function Press(props: { label: string; onPress: () => void }) {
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

function Fixture() {
  const permissions = createPermissionReading();
  return (
    <View style={{ flex: 1 }}>
      <Each of={[...macPermissions]} key={(name) => name}>
        {(name) => (
          <View>
            <Text>
              {`${name()}: ${permissions.reading(name())?.state ?? "reading"}`}
            </Text>
            <Press
              label={`Open ${name()}`}
              onPress={() => void openPermissionSettings(name())}
            />
          </View>
        )}
      </Each>
      <Press label="Check again" onPress={() => void permissions.check()} />
    </View>
  );
}

mount(() => <Fixture />);
