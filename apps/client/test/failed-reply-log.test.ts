import type { MessageView } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import { failedReplyDetails } from "../src/shared/chat-message-helpers";

const failed = {
  id: "m1",
  status: "failed",
  text: '500: {"error":{"message":"overloaded"}}',
  data: {},
} as unknown as MessageView;

test("why a reply failed goes to the console once, however often it is drawn", () => {
  const warn = console.warn;
  const lines: unknown[][] = [];
  console.warn = (...args: unknown[]) => void lines.push(args);
  try {
    for (let i = 0; i < 3; i++) failedReplyDetails(failed, false);
  } finally {
    console.warn = warn;
  }
  expect(lines).toEqual([["[eta]", failed.text]]);
  expect(failedReplyDetails(failed, false).rawDetail).toBe(failed.text);
});
