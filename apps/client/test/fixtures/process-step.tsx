import type { LogBlock, RunBlock } from "@eta/client-contracts";
import { mount, View } from "nsh";
import { Markdown, palette, Palette } from "../../src/components";
import { NextTranscriptBlocks } from "../../src/next/pages/chat/process-modal";
import { NextProcessStep } from "../../src/next/pages/chat/process-step";
import { NextMarkdown } from "../../src/next/ui";
import { ProcessStep } from "../../src/pages/chat/process-step";
import { ProcessDetails } from "../../src/services/process-detail";

const steps: RunBlock[] = [
  {
    type: "tool",
    id: "s1",
    name: "esmrun",
    input: { script: "const files = await eta.fs.list('src');" },
    status: "completed",
  },
  {
    type: "tool",
    id: "s2",
    name: "esmrun",
    input: { script: "return await eta.fs.read('src/foo.ts');" },
    details: { effects: [{ name: "view", detail: "src/foo.ts" }] },
    status: "completed",
  },
  {
    type: "tool",
    id: "s3",
    name: "Bash",
    input: { command: "ls -la" },
    output: "total 0",
    status: "completed",
  },
  {
    type: "thinking",
    id: "s4",
    text: "Thinking process line",
  },
  {
    type: "text",
    id: "s5",
    text: "Intermediate note prose",
  },
  {
    type: "steer",
    id: "s6",
  },
];

const logEntries: LogBlock[] = [
  {
    type: "tool",
    id: "l1",
    name: "Bash",
    input: { command: "pwd" },
    output: "/workspace",
    status: "completed",
  },
  {
    type: "thinking",
    id: "l2",
    text: "Modal thinking text",
  },
  {
    type: "summary",
    id: "l3",
    kind: "compaction",
    text: "Modal summary prose",
  },
];

function Fixture() {
  const c = () => palette("light");
  return (
    <Palette.Provider value={c}>
      <ProcessDetails.Provider
        value={{ detail: () => "detailed", set: () => {} }}
      >
        <View style={{ flex: 1, backgroundColor: c().canvas }}>
          <View testID="legacy-process-box">
            {steps.map((step) => (
              <ProcessStep value={step} />
            ))}
          </View>
          <View testID="next-process-box">
            {steps.map((step) => (
              <NextProcessStep value={step} />
            ))}
          </View>
          <NextTranscriptBlocks
            testID="next-transcript-box"
            blocks={logEntries}
            showLabels
            defaultToolOpen
            isStepOpen={() => true}
            onToggleStep={() => {}}
          />
          <View testID="outside-legacy-prose">
            <Markdown value="Outside legacy prose" />
          </View>
          <View testID="outside-next-prose">
            <NextMarkdown text={{ text: "Outside next prose" }} />
          </View>
        </View>
      </ProcessDetails.Provider>
    </Palette.Provider>
  );
}
mount(Fixture);
