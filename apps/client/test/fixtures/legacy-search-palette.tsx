import type { Layout } from "../../src/components";
import { mount, signal, View, windowSize } from "nsh";
import { Label, Modal } from "../../src/components";
import { SearchPalette } from "../../src/navigation/search/palette";
import { createHost, Host } from "../../src/services/host";

function App() {
  const host = createHost();
  const searching = signal(false);
  const plain = signal(false);
  const layout = (): Layout => (windowSize().width < 600 ? "phone" : "desktop");

  return (
    <Host.Provider value={host}>
      <View style={{ flex: 1 }}>
        <View
          role="button"
          accessibilityLabel="Search"
          testID="open-search"
          onPress={() => searching.set(true)}
        >
          <Label>Search</Label>
        </View>
        <View
          role="button"
          accessibilityLabel="Plain"
          testID="open-plain"
          onPress={() => plain.set(true)}
        >
          <Label>Plain</Label>
        </View>
        <If when={searching()}>
          <SearchPalette
            layout={layout()}
            onClose={() => searching.set(false)}
            onGroup={() => {}}
            onTask={() => {}}
            onMessage={() => {}}
            onAgent={() => {}}
            onArtifact={() => {}}
            onAction={() => {}}
            onCreateTask={() => {}}
          />
        </If>
        <If when={plain()}>
          <Modal title="Plain" onClose={() => plain.set(false)}>
            <Label>plain body</Label>
          </Modal>
        </If>
      </View>
    </Host.Provider>
  );
}

mount(() => <App />);
