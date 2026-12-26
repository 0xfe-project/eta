import type { TranscriptItem } from "../contract";

export function turnToToggle(
  items: readonly TranscriptItem[],
  shown: readonly number[],
): string | undefined {
  const stepsLines = items.filter((item) => item.kind === "steps");
  const turnOfStep = new Map(
    stepsLines.flatMap((line) =>
      line.steps.map((step) => [step.key, line.key]),
    ),
  );
  const lowestFirst = [...shown].reverse().map((index) => items[index]!);
  const shownLine = lowestFirst.find((item) => item.kind === "steps");
  if (shownLine !== undefined) return shownLine.key;
  const shownStep = lowestFirst.find((item) => turnOfStep.has(item.key));
  if (shownStep !== undefined) return turnOfStep.get(shownStep.key);
  return stepsLines.at(-1)?.key;
}
