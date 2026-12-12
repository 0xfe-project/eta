import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-captain-review.tsx";

test("NextMessageStream renders structured and legacy Captain reviews without falling through to SystemNoticeRow", async () => {
  const app = await open(fixture, {
    width: 1024,
    height: 800,
    locale: "en-US",
  });

  // 2 Captain review cards, 1 regular system notice (not 3 system notices)
  expect(app.count("id:next-captain-review")).toBe(2);
  expect(app.count("id:next-system-notice")).toBe(1);
  expect(app.shows("text:Neon is now the steward.")).toBe(true);

  // Tone dots for neutral, danger, attention
  expect(app.count("id:next-captain-review-dot-neutral")).toBe(1);
  expect(app.count("id:next-captain-review-dot-danger")).toBe(1);
  expect(app.count("id:next-captain-review-dot-attention")).toBe(1);

  // Bodies and localized labels
  expect(app.shows("text:Structured settled observation.")).toBe(true);
  expect(app.shows("text:Structured offline observation.")).toBe(true);
  expect(app.shows("text:Legacy waiting observation.")).toBe(true);
  expect(app.shows("text:SETTLED")).toBe(true);
  expect(app.shows("text:MACHINE OFFLINE")).toBe(true);
  expect(app.shows("text:WAITING FOR USER")).toBe(true);

  // Expandable raw details
  expect(app.shows("text:Installer complete.")).toBe(false);
  await app.press("id:next-captain-review-detail-toggle-r1");
  await app.waitFor("id:next-captain-review-detail-r1");
  expect(app.shows("text:Installer complete.")).toBe(true);

  // Interactive jump to task & pending inbox
  await app.press("label:Task #7");
  expect(app.shows("text:OPENED_TASK:task-7")).toBe(true);

  await app.press("label:Inbox");
  expect(app.shows("text:OPENED_PENDING:q:int-11")).toBe(true);
});
