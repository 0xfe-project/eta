import type { ChannelView } from "@eta/client-contracts";
import { mount, signal, Text, UrlScheme, View } from "nsh";
import { ChannelSettings } from "../../src/pages/settings/channels/channel-list";
import { createHost, Host } from "../../src/services/host";

// Settings › Chat channels over a scripted host. The fixture's address ends in the scenario:
// `unreachable` (a WeChat channel with three listed accounts, two of them that eta cannot send to
// yet: one the user named "Ann Home", one with no name at all; beside a Telegram channel with none),
// `twins` (a WeChat channel with two unnamed accounts that cannot be sent to), `reachable` (the
// same WeChat channel, every account reachable).

const channel = (patch: Partial<ChannelView>): ChannelView => ({
  id: "c1",
  platform: "weixin",
  name: "Home WeChat",
  target: { kind: "captain" },
  language: "en",
  allowedSenders: ["ann@im.wechat", "bo@im.wechat", "cy@im.wechat"],
  senderNames: { "ann@im.wechat": "Ann Home" },
  unreachableSenders: [],
  mirror: true,
  guilds: false,
  enabled: true,
  tokenSet: true,
  status: "connected",
  lastMessageAt: null,
  lastError: null,
  retryAt: null,
  droppedCount: 0,
  createdAt: 0,
  updatedAt: 0,
  ...patch,
});

function Fixture() {
  const host = createHost();
  const scenario = UrlScheme.url()?.split("/").at(-1) ?? "unreachable";
  const action = signal("");
  const wechat =
    scenario === "twins"
      ? channel({
          allowedSenders: ["bo@im.wechat", "cy@im.wechat"],
          senderNames: {},
          unreachableSenders: ["bo@im.wechat", "cy@im.wechat"],
        })
      : scenario === "reachable"
        ? channel({})
        : channel({ unreachableSenders: ["ann@im.wechat", "bo@im.wechat"] });
  const bot = channel({
    id: "c2",
    platform: "telegram",
    name: "Ops bot",
    allowedSenders: ["42"],
    senderNames: {},
  });
  const missing = channel({
    name: "Office bot",
    platform: "sample.office",
    status: "plugin_missing",
    allowedSenders: ["user-x"],
    senderNames: {},
  });
  if (scenario === "missing")
    Object.assign(host, {
      call: async (_target: string, op: string, args: unknown) => {
        action.set(`${op} ${JSON.stringify(args)}`);
        return {};
      },
    });
  host.state.update((s) => ({
    ...s,
    status: "open",
    ops: ["channels.setEnabled", "channels.update", "channels.remove"],
    targets: {
      ...s.targets,
      channels: {
        sections:
          scenario === "missing"
            ? { list: [missing], platforms: [] }
            : { list: [wechat, bot] },
        revisions: {},
        version: 0,
      },
    },
  }));
  const noop = () => {};
  return (
    <Host.Provider value={host}>
      <View style={{ width: 600, height: 600 }}>
        <ChannelSettings
          phone={false}
          adding={false}
          onAdd={noop}
          onAddClose={noop}
          onNetwork={noop}
        />
        <Text>{action()}</Text>
      </View>
    </Host.Provider>
  );
}
mount(Fixture);
