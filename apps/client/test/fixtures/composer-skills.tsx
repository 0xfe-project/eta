import type { MemberView } from "@eta/client-contracts";
import { mount, signal, Text, View } from "nsh";
import { EditorSurfaceSkin } from "../../src/app/editor-skin";
import { NextComposer } from "../../src/next/pages/chat/composer";
import { Composer } from "../../src/pages/chat/composer";
import { createHost, Host } from "../../src/services/host";

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://example.invalid" });
  host.state.update((state) => ({ ...state, status: "open" }));
  const mode = signal<"next" | "legacy">("next");
  const sent = signal("");
  const skillsCallCount = signal(0);
  let hostSkills = [
    {
      name: "deploy-check",
      description: "Verify production release readiness",
      source: "project",
    },
    {
      name: "review-pr",
      description: "Inspect pull request diffs for regressions",
      source: "plugin",
    },
  ];
  Object.assign(host, {
    agent: (id: string) => ({ id, name: id }),
    tasks: () => [],
    async call(target: string, action: string, args: Record<string, unknown>) {
      if (target === "projects" && action === "files") {
        return { files: ["README.md"] };
      }
      if (target === "conversations" && action === "skills") {
        skillsCallCount.set(skillsCallCount() + 1);
        return { skills: hostSkills };
      }
      if (target === "conversations" && action === "send") {
        sent.set(`SENT:${String(args.text)}`);
        return { message: {} };
      }
      return {};
    },
  });

  const members: MemberView[] = [
    {
      agentId: "ada",
      status: "idle",
      sessionId: "s1",
      lastSeq: 0,
    },
  ];

  return (
    <Host.Provider value={host}>
      <View style={{ padding: 20, gap: 12, flex: 1 }}>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <View
            testID="mode-next"
            role="button"
            onPress={() => mode.set("next")}
          >
            <Text>Next</Text>
          </View>
          <View
            testID="mode-legacy"
            role="button"
            onPress={() => mode.set("legacy")}
          >
            <Text>Legacy</Text>
          </View>
          <View
            testID="add-skill"
            role="button"
            onPress={() => {
              hostSkills = [
                ...hostSkills,
                {
                  name: "hotfix-release",
                  description: "Ship an urgent hotfix",
                  source: "project",
                },
              ];
            }}
          >
            <Text>AddSkill</Text>
          </View>
        </View>
        <Text testID="skills-calls">{`CALLS:${skillsCallCount()}`}</Text>
        <Text testID="sent-result">{sent()}</Text>
        <View style={{ flex: 1, justifyContent: "flex-end" }}>
          <If
            when={mode() === "next"}
            else={
              <EditorSurfaceSkin surface="legacy">
                <Composer
                  id="conv-legacy"
                  name="Legacy"
                  members={members}
                  steward="ada"
                  group={false}
                  projectId="proj-1"
                  tablet={false}
                  writing={false}
                  phone={false}
                  held={[]}
                />
              </EditorSurfaceSkin>
            }
          >
            <EditorSurfaceSkin surface="next">
              <NextComposer
                conversationId="conv-next"
                name="Next"
                members={members}
                steward="ada"
                group={false}
                projectId="proj-1"
                writing={false}
                held={[]}
              />
            </EditorSurfaceSkin>
          </If>
        </View>
      </View>
    </Host.Provider>
  );
}

mount(Fixture);
