import { mount, View } from "nsh";
import { NextMarkdown } from "../../src/next/ui";
import { createHost, Host } from "../../src/services/host";

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://example.invalid", token: "secret" });
  host.state.update((state) => ({ ...state, status: "open" }));

  return (
    <Host.Provider value={host}>
      <View style={{ padding: 16, gap: 16 }}>
        <NextMarkdown
          label="First message"
          text={{
            text: "Inspection results:",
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
    </Host.Provider>
  );
}

mount(Fixture);
