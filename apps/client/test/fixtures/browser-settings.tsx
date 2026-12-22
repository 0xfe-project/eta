import { mount, signal, Text, View } from "nsh";
import { AppearanceSection } from "../../src/next/pages/settings/sections-general";
import { Appearance } from "../../src/pages/settings/appearance";
import { createHost, Host } from "../../src/services/host";
import { preferredBrowser } from "../../src/shared/browsers";
import { Palette, palette } from "../../src/shared/theme";

const host = createHost();

function Fixture() {
  const mode = signal<"next" | "legacy">("next");
  const c = () => palette("light", "default", "mocha");
  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: "row", gap: 8, padding: 8 }}>
            <View
              testID="switch-next"
              role="button"
              accessibilityLabel="Switch to Next"
              onPress={() => mode.set("next")}
            >
              <Text>Next</Text>
            </View>
            <View
              testID="switch-legacy"
              role="button"
              accessibilityLabel="Switch to Legacy"
              onPress={() => mode.set("legacy")}
            >
              <Text>Legacy</Text>
            </View>
            <Text testID="saved-browser">{`saved:${preferredBrowser()}`}</Text>
          </View>
          <If
            when={mode() === "next"}
            else={
              <Appearance
                theme="light"
                onTheme={() => {}}
                paletteId="default"
                onPalette={() => {}}
                flavor="mocha"
                onFlavor={() => {}}
                chatWidth="standard"
                onChatWidth={() => {}}
                chatRail
                onChatRail={() => {}}
                onFonts={() => {}}
                showUiVersion
                phone={false}
              />
            }
          >
            <AppearanceSection
              theme="light"
              onTheme={() => {}}
              paletteId="default"
              onPalette={() => {}}
              flavor="mocha"
              onFlavor={() => {}}
              chatWidth="standard"
              onChatWidth={() => {}}
              chatRail
              onChatRail={() => {}}
              onFonts={() => {}}
              uiVersion="colorful"
              onUiVersion={() => {}}
            />
          </If>
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
