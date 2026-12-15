import { mount, windowSize } from "nsh";
import { Settings } from "../../src/pages/settings/settings";
import { createHost, Host } from "../../src/services/host";

// Settings opened at Notifications, where the macOS app lists its permissions, over a host with nothing in it: the permissions are this
// device's own, so none of them comes from the host.

function Fixture() {
  const host = createHost();
  host.state.update((prev) => ({ ...prev, status: "open" }));
  host.call = async <T,>() => ({}) as T;
  const width = windowSize().width;
  const layout = width < 600 ? "phone" : width < 1200 ? "tablet" : "desktop";
  const noop = () => {};
  return (
    <Host.Provider value={host}>
      <Settings
        initial="Notifications"
        layout={layout}
        theme="light"
        chatWidth="standard"
        chatRail
        paletteId="default"
        flavor="mocha"
        onTheme={noop}
        onPalette={noop}
        onFlavor={noop}
        onChatWidth={noop}
        onChatRail={noop}
        onFonts={noop}
        onConnect={noop}
        onTask={noop}
        onClose={noop}
      />
    </Host.Provider>
  );
}

mount(Fixture);
