import type { AgentMessage } from "@eta/core";

/** Normalized prompt payload extracted from user messages for external runtimes. */
export interface RuntimePromptInput {
  text: string;
  images: { data: string; mimeType: string }[];
}

/** Extract concatenated user text and images from a slice of agent messages. */
export function promptInputOf(
  messages: readonly AgentMessage[],
): RuntimePromptInput {
  const texts: string[] = [];
  const images: RuntimePromptInput["images"] = [];
  for (const message of messages) {
    if (message.role !== "user") continue;
    const content =
      typeof message.content === "string"
        ? [{ type: "text" as const, text: message.content }]
        : message.content;
    const words: string[] = [];
    for (const block of content) {
      if (block.type === "text") words.push(block.text);
      else if (block.type === "image")
        images.push({ data: block.data, mimeType: block.mimeType });
    }
    if (words.length > 0) texts.push(words.join(""));
  }
  return { text: texts.join("\n\n"), images };
}

/** Combine multiple normalized prompt inputs into a single prompt. */
export function joinPromptInputs(
  inputs: readonly RuntimePromptInput[],
): RuntimePromptInput {
  return {
    text: inputs
      .map((input) => input.text)
      .filter((text) => text !== "")
      .join("\n\n"),
    images: inputs.flatMap((input) => input.images),
  };
}

/** True when a normalized prompt input has neither text nor images. */
export function isEmptyPromptInput(input: RuntimePromptInput): boolean {
  return input.text === "" && input.images.length === 0;
}
