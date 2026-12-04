import type { LlmModel } from "@eta/client-contracts";
import { mount, View } from "nsh";
import { createHost, Host } from "../../src/services/host";
import { ModelSelect } from "../../src/ui";
import { longModelName } from "../long-model-name";

const models: LlmModel[] = Array.from({ length: 24 }, (_, index) => ({
  id: `m-${index}`,
  connector: "anthropic",
  name: longModelName(index),
  status: "available",
  available: true,
}));

function App() {
  const host = createHost();
  host.state.update((state) => ({
    ...state,
    status: "open",
    targets: {
      ...state.targets,
      llm: {
        version: 1,
        revisions: {},
        sections: { models },
      },
    },
  }));
  return (
    <Host.Provider value={host}>
      {/* Low enough that the list opens upward into less than 312pt. */}
      <View style={{ marginTop: 300 }}>
        <ModelSelect value="" onChange={() => {}} />
      </View>
    </Host.Provider>
  );
}

mount(() => <App />);
