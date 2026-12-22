import { effect, mount, signal, Storage, Text, View } from "nsh";
import { createAppearancePreferences } from "../../src/app/appearance-preferences";
import { AppearanceSection } from "../../src/next/pages/settings/sections-general";
import { createHost, Host } from "../../src/services/host";
import { Fonts } from "../../src/shared/theme";

const host = createHost();

const families = ["Zapfino", "Arial", "思源黑体", "Menlo", "Arial"];

type Mode = "unavailable" | "denied" | "empty" | "listed";

function mockBrowser(mode: Mode) {
  const browser = globalThis as unknown as {
    queryLocalFonts?: () => Promise<{ family: string }[]>;
  };
  delete browser.queryLocalFonts;
  if (mode === "unavailable") return;
  browser.queryLocalFonts =
    mode === "denied"
      ? () => Promise.reject(new Error("NotAllowedError"))
      : mode === "empty"
        ? () => Promise.resolve([])
        : () => Promise.resolve(families.map((family) => ({ family })));
}

export function mountNextFontPicker(mode: Mode) {
  mockBrowser(mode);
  const stored = signal("");
  let reads = 0;
  function Fixture() {
    const prefs = createAppearancePreferences();
    effect(() => {
      void prefs.fonts();
      const read = ++reads;
      void Promise.resolve()
        .then(() => Storage.getItem("eta.appearance.fonts"))
        .then((value) => {
          if (read === reads) stored.set(value ?? "");
        });
    });
    return (
      <Host.Provider value={host}>
        <Fonts.Provider value={prefs.fonts}>
          <View style={{ padding: 16, gap: 12 }}>
            <Text testID="next-font-state">{`fonts:${prefs.fonts().interface}/${prefs.fonts().mono}`}</Text>
            <Text testID="next-font-stored">{`stored:${stored()}`}</Text>
            <AppearanceSection
              theme="light"
              onTheme={() => {}}
              paletteId="default"
              onPalette={() => {}}
              flavor="mocha"
              onFlavor={() => {}}
              chatWidth="standard"
              onChatWidth={() => {}}
              chatRail={false}
              onChatRail={() => {}}
              onFonts={prefs.changeFonts}
              uiVersion="colorful"
              onUiVersion={() => {}}
            />
          </View>
        </Fonts.Provider>
      </Host.Provider>
    );
  }
  mount(() => <Fixture />);
}
