import { mount, signal, View } from "nsh";
import { NextMarkdown, NextText } from "../../src/next/ui";
import { createHost, Host } from "../../src/services/host";
import {
  createPictureMode,
  PictureModes,
} from "../../src/services/picture-mode";
import { Fonts } from "../../src/shared/theme";
import { weight } from "../../src/shared/tokens";

function Fixture() {
  const host = createHost();
  const pictureModes = createPictureMode();
  const fonts = signal({ interface: "", mono: "" });

  return (
    <Host.Provider value={host}>
      <PictureModes.Provider value={pictureModes}>
        <Fonts.Provider value={fonts}>
          <View style={{ padding: 16, gap: 12 }}>
            <View
              testID="toggle-custom-fonts"
              role="button"
              style={{ width: 16, height: 16 }}
              onPress={() =>
                fonts.set({ interface: "Fira Sans", mono: "JetBrains Mono" })
              }
            />
            <View
              testID="reset-default-fonts"
              role="button"
              style={{ width: 16, height: 16 }}
              onPress={() => fonts.set({ interface: "", mono: "" })}
            />
            <NextText variant="body" weight={weight.regular}>
              Body regular
            </NextText>
            <NextText variant="body" weight={weight.medium}>
              Body medium
            </NextText>
            <NextText variant="body" weight={weight.strong}>
              Body strong
            </NextText>
            <NextText variant="body" weight={weight.bold}>
              Body bold
            </NextText>
            <NextText variant="small" style={{ fontWeight: weight.bold }}>
              Small style bold
            </NextText>
            <NextText variant="caption" weight={weight.bold}>
              Caption bold
            </NextText>
            <NextText variant="subtitle" weight={weight.bold}>
              Subtitle bold
            </NextText>
            <NextText variant="title" weight={weight.bold}>
              Title bold
            </NextText>
            <NextText variant="display" weight={weight.bold}>
              Display bold
            </NextText>
            <NextText variant="small" mono>
              Mono label
            </NextText>
            <NextMarkdown
              label="Prose"
              text={{
                text: [
                  "## Heading Two",
                  "",
                  "Mixed 中文 and **strong prose** with `inlineCode()` inside.",
                  "",
                  "```ts",
                  "const codeBlockLine = 1;",
                  "```",
                  "",
                  "| ColHead |",
                  "| --- |",
                  "| cellValue |",
                ].join("\n"),
              }}
            />
          </View>
        </Fonts.Provider>
      </PictureModes.Provider>
    </Host.Provider>
  );
}

mount(Fixture);
