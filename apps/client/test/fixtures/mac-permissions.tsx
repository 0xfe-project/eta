import { mount, Text, View } from "nsh";
import {
  createPermissionReading,
  macPermissions,
  openPermissionSettings,
} from "../../src/services/mac-permissions";

// Each macOS permission as the reading says it, with a button that opens its page in System
// Settings: "<name>: <state>", "reading" until the first answer.

function Fixture() {
  const reading = createPermissionReading();
  return (
    <View style={{ flex: 1 }}>
      <Each of={[...macPermissions]} key={(name) => name}>
        {(name) => (
          <View>
            <Text>{`${name()}: ${reading.state(name()) ?? "reading"}`}</Text>
            <View
              role="button"
              accessibilityLabel={`Open ${name()}`}
              onPress={() => void openPermissionSettings(name())}
            >
              <Text>Open</Text>
            </View>
          </View>
        )}
      </Each>
    </View>
  );
}

mount(() => <Fixture />);
