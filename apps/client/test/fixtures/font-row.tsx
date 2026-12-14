import { effect, mount, signal, Storage, Text, View } from "nsh";
import { Fonts } from "../../src/components";
import { createAppearancePreferences } from "../../src/app/appearance-preferences";
import { FontRow } from "../../src/pages/settings/appearance";

/** What this machine's fonts are, as Local Font Access would answer: unsorted, with a repeat and a Chinese name. */
const families = ["Zapfino", "Arial", "思源黑体", "Menlo", "Arial"];

/** A family longer than the 100 characters the appearance preferences keep. */
export const longFamily = "A Long Font Family Name ".repeat(8).trim();

type Mode = "unavailable" | "denied" | "empty" | "listed" | "stored";

/**
 * Gives the rows a browser to read Local Font Access off. The row reads the
 * API off the global object once, at mount; a headless engine has none until
 * this puts one there.
 */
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
        : mode === "stored"
          ? () => Promise.resolve([{ family: longFamily }])
          : () => Promise.resolve(families.map((family) => ({ family })));
}

/** The two font rows wired as the app wires them, with what the preferences keep of the choices. */
export function mountFontRow(mode: Mode) {
  mockBrowser(mode);
  const stored = signal("");
  let reads = 0;
  function Fixture() {
    const prefs = createAppearancePreferences();
    effect(() => {
      void prefs.fonts();
      // Effects run as the fonts signal sets, before changeFonts's write to
      // storage goes out; read a tick later, and only the latest read lands.
      const read = ++reads;
      void Promise.resolve()
        .then(() => Storage.getItem("eta.appearance.fonts"))
        .then((value) => {
          if (read === reads) stored.set(value ?? "");
        });
    });
    return (
      <Fonts.Provider value={prefs.fonts}>
        <View style={{ padding: 16, gap: 12 }}>
          <FontRow kind="interface" phone={false} onFonts={prefs.changeFonts} />
          <FontRow kind="mono" phone={false} onFonts={prefs.changeFonts} />
          <Text>{`fonts:${prefs.fonts().interface}/${prefs.fonts().mono}`}</Text>
          <Text>{`value:${JSON.stringify(prefs.fonts())}`}</Text>
          <Text>{`stored:${stored()}`}</Text>
        </View>
      </Fonts.Provider>
    );
  }
  mount(() => <Fixture />);
}
