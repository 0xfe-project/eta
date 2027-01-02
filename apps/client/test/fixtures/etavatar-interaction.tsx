import type { AgentView } from "@eta/client-contracts";
import { mount, signal, Text, View } from "nsh";
import { EtavatarFace } from "../../src/app/etavatar-face";
import { AgentFace } from "../../src/components/agent-face";
import { CaptainFace } from "../../src/navigation/captain";
import {
  CaptainBloomAvatar,
  WinkfoldAvatar,
  WinkfoldAvatarCollage,
} from "../../src/next/ui/winkfold-avatar";
import { createHost, Host } from "../../src/services/host";

function makeAgent(
  id: string,
  name: string,
  avatarSeed: string | null,
  systemRole: AgentView["systemRole"] = null,
): AgentView {
  return {
    id,
    name,
    instructions: "",
    persona: "",
    runtime: "eta",
    model: null,
    thinkingLevel: null,
    machineId: null,
    plugins: [],
    skippedPlugins: [],
    systemRole,
    avatarSeed,
    avatarSeeds: avatarSeed ? [avatarSeed] : [],
  } as unknown as AgentView;
}

function Fixture() {
  const host = createHost();
  host.state.update((state) => ({
    ...state,
    status: "open",
    targets: {
      ...state.targets,
      agents: {
        version: 1,
        revisions: {},
        sections: {
          list: [
            makeAgent("cap-id", "Captain", "captain-seed", "captain"),
            makeAgent("a1", "Alpha", "seed-alpha"),
            makeAgent("a2", "Beta", null),
          ],
        },
      },
    },
  }));

  const agentFaceHits = signal(0);
  const winkfoldHits = signal(0);
  const captainFaceHits = signal(0);
  const captainBloomHits = signal(0);
  const stackHits = signal(0);
  const interactiveHits = signal(0);

  return (
    <Host.Provider value={host}>
      <View style={{ flex: 1, padding: 16, gap: 12 }}>
        <Text>{`agentFace:${agentFaceHits()} winkfold:${winkfoldHits()} captainFace:${captainFaceHits()} captainBloom:${captainBloomHits()} stack:${stackHits()} interactive:${interactiveHits()}`}</Text>

        <View
          role="button"
          accessibilityLabel="Press AgentFace"
          onPress={() => agentFaceHits.update((n) => n + 1)}
          style={{ width: 64, height: 40, alignItems: "center" }}
        >
          <AgentFace testID="hit-agent-face" id="a1" size={24} />
        </View>

        <View
          role="button"
          accessibilityLabel="Press WinkfoldAvatar"
          onPress={() => winkfoldHits.update((n) => n + 1)}
          style={{ width: 64, height: 40, alignItems: "center" }}
        >
          <WinkfoldAvatar testID="hit-winkfold-avatar" id="a1" size={24} />
        </View>

        <View
          role="button"
          accessibilityLabel="Press CaptainFace"
          onPress={() => captainFaceHits.update((n) => n + 1)}
          style={{ width: 64, height: 40, alignItems: "center" }}
        >
          <View testID="hit-captain-face">
            <CaptainFace size={24} />
          </View>
        </View>

        <View
          role="button"
          accessibilityLabel="Press CaptainBloomAvatar"
          onPress={() => captainBloomHits.update((n) => n + 1)}
          style={{ width: 64, height: 40, alignItems: "center" }}
        >
          <View testID="hit-captain-bloom">
            <CaptainBloomAvatar size={26} />
          </View>
        </View>

        <View
          role="button"
          accessibilityLabel="Press WinkfoldAvatarCollage"
          onPress={() => stackHits.update((n) => n + 1)}
          style={{ width: 80, height: 40, alignItems: "center" }}
        >
          <View testID="hit-avatar-stack">
            <WinkfoldAvatarCollage
              faces={[{ seed: "seed-alpha" }, { seed: "a2" }]}
            />
          </View>
        </View>

        <View
          role="button"
          accessibilityLabel="Press InteractiveEtavatar"
          onPress={() => interactiveHits.update((n) => n + 1)}
          style={{ width: 64, height: 64, alignItems: "center" }}
        >
          <EtavatarFace
            testID="interactive-etavatar"
            seed="seed-alpha"
            size={44}
            frozen={false}
            draggable
          />
        </View>
      </View>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
