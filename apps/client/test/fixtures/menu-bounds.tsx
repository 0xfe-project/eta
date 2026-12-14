import type { Layout } from "../../src/components";
import { mount, View, windowSize } from "nsh";
import { Screen } from "../../src/components/theme";
import { ActionItem, ActionMenu } from "../../src/ui";
import { longModelName } from "../long-model-name";

const names = Array.from({ length: 24 }, (_, index) => longModelName(index));

function layoutOf(width: number): Layout {
  return width < 600 ? "phone" : width < 1200 ? "tablet" : "desktop";
}

function App() {
  const layout = () => layoutOf(windowSize().width);
  return (
    <Screen.Provider value={layout}>
      <View style={{ flex: 1 }}>
        <ActionMenu label="Short menu" value="Down one">
          <ActionItem label="Down one" lines={1} onSelect={() => {}} />
          <ActionItem label="Down two" lines={1} onSelect={() => {}} />
        </ActionMenu>
        <View style={{ flex: 1 }} />
        <View style={{ alignItems: "flex-end", paddingRight: 16 }}>
          <ActionMenu label="Models" popupWidth={336} value="Runtime default">
            <ActionItem label="Runtime default" lines={1} onSelect={() => {}} />
            <Each of={names}>
              {(name) => (
                <ActionItem label={name()} lines={1} onSelect={() => {}} />
              )}
            </Each>
          </ActionMenu>
        </View>
      </View>
    </Screen.Provider>
  );
}

mount(() => <App />);
