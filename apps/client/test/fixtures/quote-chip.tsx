import { effect, mount, setColorScheme, View } from "nsh";
import { colors } from "../../src/components";
import { chatText, quote } from "../../src/components/eta-editor";

/** Long enough that the chip ellipsizes the first line; the second line is only in the card. */
export const quoteText =
  "Ship the notes tonight. The notes are long enough to truncate.\nThe rest of the note stays in the card.";

setColorScheme("light");

function Fixture() {
  const c = colors();
  const quotes = quote();
  const editor = chatText.createEditor({ plugins: [quotes] });
  // The editor's setup runs as it mounts, which is before this effect.
  effect(() => {
    quotes.append(quoteText);
  });
  return (
    <View
      style={{
        flex: 1,
        justifyContent: "flex-end",
        padding: 24,
        backgroundColor: c().canvas,
        gap: 16,
      }}
    >
      <chatText.Editor editor={editor} label="Message" autoFocus />
    </View>
  );
}

mount(Fixture);
