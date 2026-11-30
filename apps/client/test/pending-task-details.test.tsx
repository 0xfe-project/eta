import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/pending-task-details.tsx";

/**
 * The phone's Pending rows are written in the app's own words: every string a
 * user reads comes from the message bundle, so a phone set to Chinese reads
 * Chinese. The rows used to be written in English on the phone only.
 */
const rows = {
  "zh-CN": {
    decision: "等待你的决定 · Release coordination",
    review: "等你看",
    question: "来自 智能体 的问题 · 对话",
  },
  "en-US": {
    decision: "Needs your decision · Release coordination",
    review: "For you to check",
    question: "Question from Agent · Conversation",
  },
} as const;

for (const locale of ["zh-CN", "en-US"] as const) {
  test(`the phone's Pending rows say it in the app's language (${locale})`, async () => {
    const app = await open(fixture, {
      width: 390,
      height: 844,
      locale,
    });
    await app.waitFor("text:#12 Decide the blocked release");
    expect(app.shows(`text:${rows[locale].decision}`)).toBe(true);
    expect(app.shows(`text:${rows[locale].review}`)).toBe(true);
    expect(app.shows(`text:${rows[locale].question}`)).toBe(true);
  });
}
