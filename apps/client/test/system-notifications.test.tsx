import { expect, open, test } from "nsh/test";

test("Captain messages notify only when backgrounded and enabled", async () => {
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
  await app.press("label:Message");
  expect(shown.length).toBe(0);
  await app.setLifecycle("background");
  await app.press("label:Message");
  expect(shown.length).toBe(1);
  expect(shown[0].title).toBe("Message from Captain");
  expect(shown[0].body).toBe("Planning: A new update");
  expect(shown[0].id).toBe("eta:captain:group%2F1");
  await app.press("label:Disconnect");
  expect(shown.length).toBe(1);
  await app.press("label:Open stale snapshot");
  expect(shown.length).toBe(1);
  await app.press("label:Reconnect with seen message");
  expect(shown.map((notification) => notification.body)).toEqual([
    "Planning: A new update",
  ]);
  await app.press("label:Reconnect with new message");
  expect(shown.length).toBe(2);
  expect(shown[1].body).toBe("Planning: Missed update");
  await app.press("label:Replace wire");
  await app.press("label:Message");
  expect(shown.length).toBe(3);
  await app.press("label:Disconnect");
  await app.press("label:Reconnect with burst update");
  expect(shown.length).toBe(4);
  expect(shown[3].body).toBe("Planning: A newer update · 1 more");
  await app.press("label:Mute");
  await app.press("label:Message");
  expect(shown.length).toBe(4);
});

test("waiting and Captain banners use distinct system ids", async () => {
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
  await app.setLifecycle("background");
  await app.press("label:Question");
  await app.press("label:Message");
  expect(shown.map((notification) => notification.id)).toEqual([
    "eta:waiting:group%2F1",
    "eta:captain:group%2F1",
  ]);
});

test("waiting questions still notify after the initial snapshot", async () => {
  const shown: { title: string; body: string }[] = [];
  const app = await open("./fixtures/system-notifications.tsx", {
    modules: {
      nsh: {
        "Notifications.show": (notification: {
          title: string;
          body: string;
        }) => {
          shown.push(notification);
          return true;
        },
      },
    },
  });
  await app.setLifecycle("background");
  await app.press("label:Question");
  expect(shown.length).toBe(1);
  expect(shown[0].body).toBe("Need your answer");
});
