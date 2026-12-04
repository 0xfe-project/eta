import { mount, Text, View } from "nsh";
import {
  createPermissionReading,
  macPermissions,
  noteHostReached,
  notePlaceRead,
  openPermissionSettings,
  requestPermission,
} from "../../src/services/mac-permissions";

// Each macOS permission as the check says it ("<name>: <state>", "reading" until the first
// answer), a button that opens its page in System Settings and one that requests it, "Check
// again", and buttons that
// report the uses Eta notes: reads of a folder under /Users/tester and hosts it reached.

const home = "/Users/tester";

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
            <Press
              label={`Request ${name()}`}
              onPress={() =>
                void requestPermission(name()).then(() => permissions.check())
              }
            />
          </View>
        )}
      </Each>
      <Press
        label="Check again"
        onPress={() => void permissions.check({ readFolders: true })}
      />
      <Press
        label="Read a project in Documents"
        onPress={() =>
          notePlaceRead(`${home}/Documents/notes`, home, "granted")
        }
      />
      <Press
        label="Be refused Desktop"
        onPress={() => notePlaceRead("~/Desktop", home, "denied")}
      />
      <Press
        label="Read a project in WorkSpace"
        onPress={() => notePlaceRead(`${home}/WorkSpace/eta`, home, "granted")}
      />
      <Press
        label="Reach a host on the network"
        onPress={() => noteHostReached("http://192.168.1.20:8787")}
      />
      <Press
        label="Reach the host on this Mac"
        onPress={() => noteHostReached("http://127.0.0.1:8787")}
      />
    </View>
  );
}

mount(() => <Fixture />);
