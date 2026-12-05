import type { AccessibilityNode } from "nsh/test";
import { expect, open, test } from "nsh/test";

function hasRole(node: AccessibilityNode | null, role: string): boolean {
  if (!node) return false;
  if (node.role === role) return true;
  return node.children.some((child) => hasRole(child, role));
}

test("a report card's retry control is not nested inside its open button", async () => {
  const app = await open("./fixtures/routine-report-cards.tsx", {
    width: 900,
    height: 500,
    locale: "en-US",
  });
  const buttons: AccessibilityNode[] = [];
  const visit = (node: AccessibilityNode | null) => {
    if (!node) return;
    if (node.role === "button") buttons.push(node);
    node.children.forEach(visit);
  };
  visit(app.accessibility());
  const reportButtons = buttons.filter((node) => node.label === "No report");
  expect(reportButtons).toHaveLength(2);
  for (const card of reportButtons)
    expect(card.children.some((child) => hasRole(child, "button"))).toBe(false);

  // Wide cards stack the retry under the open button; compact cards put it beside it.
  const wideBody = app.layout("label:No report >> nth=0")!;
  const wideRetry = app.layout("label:Retry >> nth=0")!;
  expect(wideRetry.y).toBeGreaterThanOrEqual(wideBody.y + wideBody.height);
  const compactBody = app.layout("label:No report >> nth=1")!;
  const compactRetry = app.layout("label:Retry >> nth=1")!;
  expect(compactRetry.x).toBeGreaterThanOrEqual(
    compactBody.x + compactBody.width,
  );

  await app.press("label:Retry >> nth=0");
  expect(app.shows("id:retries")).toBe(true);
  expect(app.accessibility("id:retries")?.label).toBe("Retries: 1");
  await app.press("label:No report >> nth=0");
  expect(app.accessibility("id:opened")?.label).toBe("Opened: 1");
});
