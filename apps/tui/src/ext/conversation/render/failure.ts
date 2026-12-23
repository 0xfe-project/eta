import { terminalOutput } from "../../../connection/clean";

const NOISE =
  /^(?:at\s|File "|Traceback\b|Stack trace:|[\^~]+$|Command exited with code\b|\[exit\b)/;
const HEADLINE = /^(?:[\w.]*(?:error|exception)\b|fatal\b|错误)[^:：]*[:：]/i;
const TELLING =
  /error|exception|fail|denied|not found|no such|cannot|can't|错误|失败|拒绝/i;

function message(output: string): string {
  if (!output.startsWith("{")) return output;
  try {
    const found = JSON.parse(output) as Record<string, unknown>;
    const text = found.content ?? found.error ?? found.message;
    return typeof text === "string" ? text : output;
  } catch {
    return output;
  }
}

export function failureReason(output: string): string | undefined {
  const lines = terminalOutput(message(output))
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !NOISE.test(line));
  return (
    lines.find((line) => HEADLINE.test(line)) ??
    [...lines].reverse().find((line) => TELLING.test(line)) ??
    lines.at(-1)
  );
}
