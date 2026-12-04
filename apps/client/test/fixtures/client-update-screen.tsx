import { mount, Storage, Text, View } from "nsh";
import { ClientUpdateScreen } from "../../src/app/client-update-screen";
import { Screen } from "../../src/components";
import { clientUpdate } from "../../src/services/client-update";

function Fixture(props: { restarting: boolean }) {
  clientUpdate.restarting.set(props.restarting);
  return (
    <Screen.Provider value={() => "desktop"}>
      <View style={{ flex: 1 }}>
        <ClientUpdateScreen />
        <View
          role="button"
          accessibilityLabel="Underlying action"
          onPress={() => {}}
          style={{ margin: 12 }}
        >
          <Text>Underlying action</Text>
        </View>
      </View>
    </Screen.Provider>
  );
}

void Storage.getItem("restarting").then((restarting) =>
  mount(() => <Fixture restarting={restarting === "yes"} />),
);
