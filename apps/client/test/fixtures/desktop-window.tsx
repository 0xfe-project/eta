import { mount, signal, Text, View } from "nsh";
import { createAppearancePreferences } from "../../src/app/appearance-preferences";
import {
  desktopWindow,
  navigationFill,
  setWindowTransparency,
  transparentNavigation,
} from "../../src/desktop/material";
import { DesktopWindow, WindowBar } from "../../src/desktop/window";
import { light } from "../../src/shared/theme";

function Fixture() {
  const prefs = createAppearancePreferences();
  const count = signal(0);
  return (
    <View style={{ flex: 1 }}>
      <If when={desktopWindow}>
        <WindowBar />
      </If>
      <View testID="count" onPress={() => count.update((value) => value + 1)}>
        <Text>{`count:${count()}`}</Text>
      </View>
      <View
        testID="style"
        onPress={() =>
          prefs.changeUiVersion(
            prefs.uiVersion() === "minimalist" ? "colorful" : "minimalist",
          )
        }
      >
        <Text>{prefs.uiVersion()}</Text>
      </View>
      <View
        testID="material"
        style={{ backgroundColor: navigationFill(light.surface) }}
        onPress={() => setWindowTransparency(!transparentNavigation())}
      >
        <Text>{transparentNavigation() ? "glass" : "solid"}</Text>
      </View>
    </View>
  );
}
mount(() => (
  <If when={desktopWindow} else={<Fixture />}>
    <DesktopWindow>
      <Fixture />
    </DesktopWindow>
  </If>
));
