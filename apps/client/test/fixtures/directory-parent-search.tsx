import type { PlaceMatch, PlacesResults } from "@eta/client-contracts";
import { mount, signal, Text, View } from "nsh";
import { Button } from "../../src/components";
import { DirectoryOptions } from "../../src/pages/new-conversation/directory-options";
import { usePlaceFlow } from "../../src/pages/new-conversation/use-place-flow";
import { createHost, Host } from "../../src/services/host";

function Picker() {
  const picker = usePlaceFlow();
  const parent = () => {
    const page = picker.page();
    return page.kind === "new-name" ? page.parent.path : "";
  };
  return (
    <>
      <DirectoryOptions
        picker={picker}
        title="Directory field"
        layout="desktop"
      />
      <Text>{`Chosen parent: ${parent()}`}</Text>
    </>
  );
}

function Fixture() {
  const host = createHost();
  const home = "/home/user";
  const match = (path: string): PlaceMatch => ({
    path,
    display: path.replace(home, "~"),
    name: path.slice(path.lastIndexOf("/") + 1),
    git: false,
    projectId: null,
  });
  host.state.update((state) => ({
    ...state,
    status: "open",
    ops: ["places.capabilities", "places.mkdir", "places.search"],
    targets: {
      machines: {
        version: 1,
        revisions: {},
        sections: {
          list: [
            {
              id: "local",
              kind: "primary",
              name: "Local",
              status: "online",
              os: "linux",
            },
          ],
        },
      },
      places: {
        version: 1,
        revisions: {},
        sections: {
          recent: ["open-source/weapp-local", "apple", "app-ui"].map(
            (name) => ({
              path: `${home}/${name}/demo`,
              display: `~/${name}/demo`,
              machineId: "local",
              projectId: null,
              parent: { path: `${home}/${name}`, display: `~/${name}` },
              usedAt: 1,
            }),
          ),
        },
      },
    },
  }));
  const results: Record<string, PlaceMatch[]> = {
    app: [match("/srv/app")],
    "~/app": [match("/srv/app"), match(`${home}/app`)],
    "open-source/": [match(`${home}/open-source/weapp-older`)],
    "open-source/weapp-": [match(`${home}/open-source/weapp-obsolete`)],
    "open-source/weapp-v": [
      match(`${home}/open-source/weapp-vite`),
      match("/srv/open-source/weapp-vite"),
    ],
  };
  const requests = signal<{ query: string; reply: () => void }[]>([]);
  host.call = async <T,>(target: string, action: string, args?: unknown) => {
    if (target === "places" && action === "capabilities")
      return {
        home,
        flavor: "posix",
        git: false,
        gh: "missing",
        mkdir: true,
        cloneParent: { path: home, display: "~" },
      } satisfies PlacesResults["capabilities"] as T;
    if (target !== "places" || action !== "search")
      throw new Error(`Unexpected call: ${target}.${action}`);
    const { query } = args as { query: string };
    await new Promise<void>((reply) => {
      requests.update((waiting) => [...waiting, { query, reply }]);
    });
    return {
      query,
      matches: results[query] ?? [],
      truncated: false,
    } satisfies PlacesResults["search"] as T;
  };
  return (
    <Host.Provider value={host}>
      <View>
        <Picker />
        <Button
          label="Clear recents"
          onPress={() =>
            host.state.update((state) => ({
              ...state,
              targets: {
                ...state.targets,
                places: { version: 2, revisions: {}, sections: { recent: [] } },
              },
            }))
          }
        />
        <Each of={requests()} key={(request) => request.query}>
          {(request) => (
            <Button
              label={`Reply: ${request().query}`}
              onPress={() => {
                const answered = request();
                answered.reply();
                requests.update((waiting) =>
                  waiting.filter((r) => r !== answered),
                );
              }}
            />
          )}
        </Each>
      </View>
    </Host.Provider>
  );
}
mount(Fixture);
