import { mount, View } from "nsh";
import { NextMarkdown } from "../../src/next/ui";
import { createHost, Host } from "../../src/services/host";
import {
  createPictureMode,
  PictureModes,
} from "../../src/services/picture-mode";

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://example.invalid", token: "secret" });
  host.state.update((state) => ({ ...state, status: "open" }));
  const pictureModes = createPictureMode();

  return (
    <Host.Provider value={host}>
      <PictureModes.Provider value={pictureModes}>
        <View
          style={{ flex: 1, justifyContent: "center", padding: 16, gap: 16 }}
        >
          <View style={{ flexDirection: "row", gap: 4 }}>
            <View
              testID="test-pictures-compact"
              role="button"
              style={{ width: 8, height: 8 }}
              onPress={() => pictureModes.set("compact")}
            />
            <View
              testID="test-pictures-expanded"
              role="button"
              style={{ width: 8, height: 8 }}
              onPress={() => pictureModes.set("expanded")}
            />
          </View>
          <NextMarkdown
            label="First message"
            text={{
              text: "Inspection results:\n\n![diagram.png](http://example.invalid/diagram.png)",
              files: [
                {
                  id: "p1",
                  name: "before.png",
                  contentType: "image/png",
                  size: 2048,
                },
                {
                  id: "p2",
                  name: "after.png",
                  contentType: "image/png",
                  size: 3072,
                },
                {
                  id: "f1",
                  name: "spec.pdf",
                  contentType: "application/pdf",
                  size: 86016,
                },
              ],
            }}
          />
          <NextMarkdown
            label="Follow-up message"
            text={{
              text: "Re-checking first screenshot:",
              files: [
                {
                  id: "p1",
                  name: "before.png",
                  contentType: "image/png",
                  size: 2048,
                },
              ],
            }}
          />
        </View>
      </PictureModes.Provider>
    </Host.Provider>
  );
}

mount(Fixture);
