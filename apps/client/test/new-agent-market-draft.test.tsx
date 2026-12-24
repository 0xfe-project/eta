import { expect, open, test } from "nsh/test";

// Regression test for #1396: jumping from New Agent step 3 (Plugins) to Plugins Market must
// preserve the drafted name, instructions, and step, provide a clean return path back to New
// Agent, and clear the draft only on explicit Cancel or Create.
const fixture = "./fixtures/new-agent-market-draft.tsx";

const longInstructions = "Detailed research instructions. ".repeat(55).trim();

async function openDesktop() {
  const app = await open(fixture, {
    width: 1440,
    height: 900,
    locale: "en-US",
    platform: "web",
  });
  await app.waitFor("label:Settings");
  return app;
}

async function openNewAgent(app: Awaited<ReturnType<typeof openDesktop>>) {
  await app.press("label:Settings");
  await app.waitFor("label:New");
  await app.press("label:New");
  await app.waitFor("text:1/3");
  expect(app.shows("label:From a template")).toBe(false);
  expect(app.texts()).not.toContain("From a template");
}

test("desktop: browsing Plugins Market from New Agent preserves draft and returns to step 3", async () => {
  const app = await openDesktop();
  await openNewAgent(app);

  // Step 1/3: fill name and select model.
  await app.type("label:Name", "Researcher");
  await app.press("label:Model");
  await app.waitFor("label:Flash");
  await app.press("label:Flash");
  await app.press("label:Next");

  // Step 2/3: enter long instructions (~1,700 chars as in #1396).
  await app.waitFor("text:2/3");
  await app.type("label:Instructions", longInstructions);
  await app.press("label:Next");

  // Step 3/3: click Browse the market from empty Plugins state.
  await app.waitFor("text:3/3");
  await app.waitFor("label:Browse the market >> nth=1");
  await app.press("label:Browse the market >> nth=1");

  // Market opens with a clear Back to New agent button.
  await app.waitFor("label:Back to New agent");
  await app.press("label:Back to New agent");

  // Restores directly to step 3/3.
  await app.waitFor("text:3/3");

  // Step 2/3 still holds the full instructions.
  await app.press("label:Previous");
  await app.waitFor("text:2/3");
  expect(app.value("label:Instructions")).toBe(longInstructions);

  // Step 1/3 still holds the drafted name.
  await app.press("label:Previous");
  await app.waitFor("text:1/3");
  expect(app.value("label:Name")).toBe("Researcher");

  // Create succeeds with the preserved draft and clears it afterwards.
  await app.press("label:Next");
  await app.waitFor("text:2/3");
  await app.press("label:Next");
  await app.waitFor("text:3/3");
  await app.press("label:Create");
  await app.waitFor("id:created-agent");
  const createdLine = app.texts().find((entry) => entry.startsWith("Created:"));
  expect(JSON.parse(createdLine?.slice("Created:".length) ?? "{}")).toEqual({
    name: "Researcher",
    instructions: longInstructions,
    model: "proxy:flash",
  });

  // Reopening New Agent after Create starts fresh at step 1/3 with empty fields.
  await app.waitFor("label:New");
  await app.press("label:New");
  await app.waitFor("text:1/3");
  expect(app.value("label:Name")).toBe("");
});

test("desktop: explicit Cancel clears the preserved New Agent draft", async () => {
  const app = await openDesktop();
  await openNewAgent(app);

  await app.type("label:Name", "Draft Bot");
  await app.press("label:Model");
  await app.waitFor("label:Flash");
  await app.press("label:Flash");
  await app.press("label:Next");
  await app.waitFor("text:2/3");
  await app.type("label:Instructions", "Keep me until cancelled.");
  await app.press("label:Next");
  await app.waitFor("text:3/3");

  // Jump to Plugins Market and reopen Settings -> New manually (without using Back to New agent).
  await app.press("label:Browse the market >> nth=1");
  await app.waitFor("label:Back to New agent");
  await app.press("label:Settings");
  await app.waitFor("label:New");
  await app.press("label:New");

  // Reopening New Agent still restores step 3/3 and the drafted instructions.
  await app.waitFor("text:3/3");
  await app.press("label:Previous");
  await app.waitFor("text:2/3");
  expect(app.value("label:Instructions")).toBe("Keep me until cancelled.");

  // Explicit Cancel discards the draft.
  await app.press("label:Cancel");
  await app.waitFor("label:New");
  await app.press("label:New");
  await app.waitFor("text:1/3");
  expect(app.value("label:Name")).toBe("");
});

test("phone: back button from Plugins Market returns to New Agent step 3 with draft intact", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    locale: "en-US",
    platform: "ios",
  });
  await app.waitFor("label:More");
  await app.press("label:More");
  await app.waitFor("label:Settings");
  await app.press("label:Settings");
  await app.waitFor("label:Agents");
  await app.press("label:Agents");
  await app.waitFor("label:New");
  await app.press("label:New");
  await app.waitFor("text:1/3");
  expect(app.shows("label:From a template")).toBe(false);
  expect(app.texts()).not.toContain("From a template");

  await app.type("label:Name", "Mobile Agent");
  await app.press("label:Model");
  await app.waitFor("label:Flash");
  await app.press("label:Flash");
  await app.press("label:Next");
  await app.waitFor("text:2/3");
  await app.type("label:Instructions", "Phone draft instructions.");
  await app.press("label:Next");
  await app.waitFor("text:3/3");

  await app.press("label:Browse the market >> nth=1");
  await app.waitFor("label:Back");
  await app.press("label:Back");

  await app.waitFor("text:3/3");
  await app.press("label:Previous");
  await app.waitFor("text:2/3");
  expect(app.value("label:Instructions")).toBe("Phone draft instructions.");
});
