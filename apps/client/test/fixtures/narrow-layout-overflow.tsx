import { colorScheme, mount, Storage, View, windowSize } from "nsh";
import {
  Fonts,
  ListSkeleton,
  palette,
  Palette,
  SafeArea,
  Screen,
} from "../../src/components";
import { InviteAgents } from "../../src/pages/chat/members";
import { TaskListSkeleton } from "../../src/pages/tasks/skeleton";
import { createHost, Host } from "../../src/services/host";

function Fixture(props: { scene: string; paneWidth: number }) {
  const host = createHost();
  const c = () => palette(colorScheme());
  const fonts = () => ({ interface: "", mono: "" });
  const scene = props.scene;
  const paneWidth = props.paneWidth;

  host.state.update((state) => ({
    ...state,
    status: "open",
    ops: ["conversations.invite"],
    targets: {
      ...state.targets,
      agents: {
        version: 1,
        revisions: {},
        sections: {
          list: [
            {
              id: "agent-lin",
              name: "Lin",
              runtime: "eta",
              status: "online",
            },
          ],
        },
      },
    },
  }));

  const layout = () =>
    scene === "invite-tablet"
      ? "tablet"
      : windowSize().width < 600
        ? "phone"
        : "desktop";

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <Fonts.Provider value={fonts}>
          <Screen.Provider value={layout}>
            <SafeArea style={{ backgroundColor: c().canvas }}>
              <If when={scene === "skeletons"}>
                <View testID="task-skeleton-pane" style={{ width: paneWidth }}>
                  <TaskListSkeleton label="Loading tasks…" />
                </View>
                <View testID="list-skeleton-pane" style={{ width: paneWidth }}>
                  <ListSkeleton label="Loading items…" />
                </View>
              </If>
              <If when={scene === "invite-tablet"}>
                <InviteAgents
                  conversationId="group-1"
                  members={[]}
                  layout="tablet"
                  onClose={() => {}}
                />
              </If>
            </SafeArea>
          </Screen.Provider>
        </Fonts.Provider>
      </Palette.Provider>
    </Host.Provider>
  );
}

void Promise.all([Storage.getItem("scene"), Storage.getItem("paneWidth")]).then(
  ([scene, paneWidth]) =>
    mount(() => (
      <Fixture
        scene={scene ?? "skeletons"}
        paneWidth={Number(paneWidth ?? "300")}
      />
    )),
);
