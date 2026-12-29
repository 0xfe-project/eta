import { mount, signal, Text, View } from "nsh";
import { chatText, shownMentions } from "../../src/components/eta-editor";
import { NextMarkdown } from "../../src/next/ui/markdown";
import { createHost, Host } from "../../src/services/host";
import {
  createPictureMode,
  PictureModes,
} from "../../src/services/picture-mode";

function Fixture() {
  const ada = { id: "a", label: "Ada" };
  const bob = { id: "b", label: "Bob" };
  const messages = [
    { text: "@Ada prior", mentions: [ada, bob] },
    { text: "@Bob prior", mentions: [bob, ada] },
    { text: "@Bob prior", mentions: [{ id: "other", label: "Bob" }] },
    { text: "@Ada **review** with @Bob", mentions: [bob, ada] },
  ];
  const index = signal(0);
  const opened = signal("");
  const plugins = [shownMentions((id) => opened.set(`legacy ${id}`))];
  return (
    <Host.Provider value={createHost()}>
      <PictureModes.Provider value={createPictureMode()}>
        <View style={{ padding: 16, gap: 12 }}>
          <NextMarkdown
            label="Next"
            text={messages[index()]!}
            onMentionPress={(id) => opened.set(`next ${id}`)}
          />
          <chatText.View
            label="Legacy"
            text={messages[index()]!}
            plugins={plugins}
          />
          <Text>{opened()}</Text>
          <View
            role="button"
            accessibilityLabel="Replace"
            onPress={() => {
              opened.set("");
              index.update((i) => i + 1);
            }}
          >
            <Text>Replace</Text>
          </View>
        </View>
      </PictureModes.Provider>
    </Host.Provider>
  );
}
mount(Fixture);
