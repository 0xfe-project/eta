import type { LlmModel } from "@eta/client-contracts";
import { mount, View } from "nsh";
import { createHost, Host } from "../../src/services/host";
import { ModelSelect } from "../../src/ui";
import { longModelName } from "../long-model-name";

/** The Gateway's own models: a long list, so the popup has to scroll. */
const models: LlmModel[] = Array.from({ length: 24 }, (_, index) => ({
  id: `m-${index}`,
  connector: "anthropic",
  name: longModelName(index),
  status: "available",
  available: true,
}));

/** The configured providers: a second group below the Gateway's own rows. */
const providers = [
  {
    id: "zhipu",
    name: "zhipu",
    kind: "gateway",
    baseUrl: "http://127.0.0.1:3425",
    hasApiKey: true,
    models: [
      { id: "glm-5", name: "zhipu/glm-5" },
      { id: "glm-5-flash", name: "zhipu/glm-5-flash" },
      { id: "glm-5-flashx", name: "zhipu/glm-5-flashx" },
    ],
  },
  {
    id: "opencode-zen",
    name: "OpenCode Zen",
    kind: "gateway",
    baseUrl: "http://127.0.0.1:3425",
    hasApiKey: true,
    models: [
      { id: "deepseek", name: "opencode-zen/deepseek-v4.1-flash-free" },
      { id: "hy4", name: "opencode-zen/hy4-flash-free" },
    ],
  },
];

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
      providers: {
        version: 1,
        revisions: {},
        sections: {
          config: {
            providers,
            revision: "fixture",
          },
        },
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
