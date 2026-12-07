import { expect, open, test } from "nsh/test";

test("Captain's replies notify once each, only in the background and when enabled", async () => {
  const shown: { id: string; title: string; body: string }[] = [];
  const app = await open("./fixtures/system-notifications.tsx", {
    modules: {
      nsh: {
        "Notifications.show": (notification: {
          id: string;
          title: string;
          body: string;
        }) => {
          shown.push(notification);
          return true;
        },
      },
    },
  });
  // The first snapshot is history, and eta in front says nothing.
  await app.press("label:Reply");
  expect(shown).toEqual([]);
  await app.setLifecycle("background");
  await app.press("label:Reply");
  expect(shown).toMatchObject([
    {
      id: "eta:captain:captain%2F1",
      title: "Message from Captain",
      body: "New reply",
    },
  ]);
  // A reply that came while the wire was down still gets its banner.
  await app.press("label:Disconnect");
  await app.press("label:Reconnect");
  expect(shown.map((n) => n.body)).toEqual(["New reply", "Missed reply"]);
  await app.press("label:Mute");
  await app.press("label:Reply");
  expect(shown.length).toBe(2);
});
