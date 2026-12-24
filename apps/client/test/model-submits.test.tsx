import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

const start = async (view: string) => {
  const app = await open("./fixtures/model-submits.tsx", {
    platform: "macos",
    width: 1280,
    height: 1400,
    locale: "en-US",
  });
  await app.press(`label:show ${view}`);
  return app;
};

const line = (app: App, prefix: string) =>
  app.texts().find((text) => text.startsWith(prefix)) ?? "";

const calls = (app: App) =>
  line(app, "calls: ").slice("calls: ".length).split(" ; ").filter(Boolean);

const sent = async (app: App, count: number) => {
  await app.waitUntil(() => calls(app).length === count);
  expect(calls(app).length).toBe(count);
};

const answer = async (
  app: App,
  how: "resolve" | "refuse" | "moved" | "refuse key",
) => {
  await app.waitFor(`label:${how}`);
  await app.press(`label:${how}`);
};

const checked = (app: App, target: string) =>
  app.accessibility(target)?.checked;

const quiet = (app: App) => {
  expect(line(app, "banner: ")).toBe("banner: ");
  expect(line(app, "toasts: ")).toBe("toasts: ");
};

const shows = async (app: App, text: string) => {
  await app.waitFor(`text:${text}`);
};

const inline = async (app: App, text: string) => {
  await shows(app, text);
  quiet(app);
};

const banner = async (app: App) => {
  await app.waitUntil(() => line(app, "banner: ") !== "banner: ");
  expect(line(app, "banner: ")).toContain("Host said no");
  expect(line(app, "toasts: ")).toBe("toasts: ");
};

const press = (app: App, target: string) => app.press(target).catch(() => {});

const disabled = (app: App, target: string) =>
  app.accessibility(target)?.disabled === true;

const argsOf = (call: string) =>
  JSON.parse(call.slice(call.indexOf("{"), call.lastIndexOf("}") + 1));

const gone = async (app: App, text: string) => {
  await app.waitUntil(() => !app.texts().some((shown) => shown.includes(text)));
};

const changed =
  "The config was changed elsewhere and has been read again. Take a look, then save once more.";

test("next models: a connection test is sent once and its failure stays in the dialog", async () => {
  const app = await start("next-models");
  await app.press("id:next-model-edit-source");
  await app.press("id:next-model-modal-test");
  await press(app, "id:next-model-modal-test");
  await sent(app, 1);
  expect(calls(app)).toEqual(['providers.check{"id":"source"}']);
  await answer(app, "refuse");
  await inline(app, "Host said no");
  await app.press("id:next-model-modal-test");
  await sent(app, 2);
  await answer(app, "resolve");
  await inline(app, "Connection verified");
});

test("next models: save and delete share one lock, a moved config is read again", async () => {
  const app = await start("next-models");
  await app.press("id:next-model-edit-source");
  await app.press("id:next-model-modal-save");
  await press(app, "id:next-model-modal-save");
  await press(app, "id:next-model-modal-delete");
  await sent(app, 1);
  expect(calls(app)[0]!.startsWith('providers.save{"revision":"rev-1"')).toBe(
    true,
  );
  await answer(app, "moved");
  await sent(app, 2);
  expect(calls(app)[1]).toBe("providers.reload{}");
  await shows(app, "That didn't go through. The host reported a problem.");
  quiet(app);
  await app.press("id:next-model-modal-save");
  await sent(app, 3);
  await answer(app, "resolve");
  await app.waitFor("id:next-model-edit-modal", { state: "gone" });
  quiet(app);
});

test("next models: a delete in flight blocks save, a moved config is read again", async () => {
  const app = await start("next-models");
  await app.press("id:next-model-edit-source");
  await app.press("id:next-model-modal-delete");
  await press(app, "id:next-model-modal-save");
  await sent(app, 1);
  await answer(app, "moved");
  await sent(app, 2);
  expect(calls(app)[1]).toBe("providers.reload{}");
});

test("next models: a failed delete shows in the list, or in the open dialog", async () => {
  const app = await start("next-models");
  await app.press("id:next-model-delete-source");
  await press(app, "id:next-model-delete-source");
  await sent(app, 1);
  expect(calls(app)).toEqual([
    'providers.delete{"revision":"rev-1","id":"source"}',
  ]);
  await answer(app, "refuse");
  await inline(app, "Host said no");
  await app.press("id:next-model-edit-source");
  await app.press("id:next-model-modal-delete");
  await sent(app, 2);
  await answer(app, "refuse");
  await inline(app, "Host said no");
  await app.press("label:Cancel");
  await gone(app, "Host said no");
  await app.press("id:next-model-edit-source");
  await app.press("id:next-model-modal-delete");
  await sent(app, 3);
  await answer(app, "resolve");
  await app.waitFor("id:next-model-edit-modal", { state: "gone" });
});

test("next models: the catalog is read once, a changed address asks discover", async () => {
  const app = await start("next-models");
  await app.press("id:next-model-edit-source");
  await app.press("id:next-model-modal-discover");
  await press(app, "id:next-model-modal-discover");
  await press(app, "id:next-model-modal-save");
  await sent(app, 1);
  expect(calls(app)).toEqual(['providers.refresh{"id":"source"}']);
  await answer(app, "refuse");
  await inline(app, "Host said no");
  await app.clear("id:next-model-url-input");
  await app.type("id:next-model-url-input", "https://llm.example.com/v1");
  await app.press("id:next-model-modal-discover");
  await sent(app, 2);
  expect(calls(app)[1]!.startsWith('providers.discover{"id":"source"')).toBe(
    true,
  );
  expect(calls(app)[1]!.endsWith("@60000")).toBe(true);
  await press(app, "id:next-model-modal-save");
  await press(app, "label:Cancel");
  await sent(app, 2);
  expect(app.count("id:next-model-edit-modal")).toBe(1);
  await answer(app, "resolve");
  await shows(app, "Alpha");
});

test("next models: a newly typed key is what discover is asked with", async () => {
  const app = await start("next-models");
  await app.press("id:next-model-edit-source");
  await app.type("id:next-model-key-input", "sk-fresh");
  await app.press("id:next-model-modal-discover");
  await sent(app, 1);
  expect(calls(app)[0]!.startsWith('providers.discover{"id":"source"')).toBe(
    true,
  );
  expect(argsOf(calls(app)[0]!).apiKey).toBe("sk-fresh");
});

test("next models: discover names the config it read, and a removed key is not sent to a new address", async () => {
  const app = await start("next-models");
  await app.press("id:next-model-edit-source");
  await app.press("label:Clear key");
  await app.clear("id:next-model-url-input");
  await app.type("id:next-model-url-input", "https://other.example.com/v1");
  await app.press("id:next-model-modal-discover");
  await sent(app, 1);
  const asked = argsOf(calls(app)[0]!);
  expect(asked.apiKey).toBeNull();
  expect(typeof asked.revision).toBe("string");
});

test("next models: subscriptions are refreshed once, with a toast on success", async () => {
  const app = await start("next-models");
  await app.press("id:next-models-refresh-subs-btn");
  await press(app, "id:next-models-refresh-subs-btn");
  await sent(app, 1);
  expect(calls(app)).toEqual(["llm.refresh{}"]);
  await answer(app, "refuse");
  await inline(app, "Host said no");
  await app.press("id:next-models-refresh-subs-btn");
  await sent(app, 2);
  await answer(app, "resolve");
  await app.waitFor("text:toasts: Refresh list");
});

test("next models: an account switch flips at once and returns when refused", async () => {
  const app = await start("next-models");
  const toggle = "id:next-model-sub-toggle-one";
  expect(checked(app, toggle)).toBe("true");
  await app.press(toggle);
  expect(checked(app, toggle)).toBe("false");
  await sent(app, 1);
  expect(calls(app)).toEqual(['llm.setEnabled{"id":"one","enabled":false}']);
  await answer(app, "refuse");
  await app.waitUntil(() => checked(app, toggle) === "true");
  await inline(app, "Host said no");
});

test("next models: two account switches go out side by side, then follow the host", async () => {
  const app = await start("next-models");
  const one = "id:next-model-sub-toggle-one";
  const two = "id:next-model-sub-toggle-two";
  await app.press(one);
  await app.press(two);
  await sent(app, 2);
  expect(calls(app)[1]).toBe('llm.setEnabled{"id":"two","enabled":false}');
  await answer(app, "resolve");
  expect(checked(app, one)).toBe("false");
  await app.waitUntil(() => checked(app, one) === "true", { timeout: 5000 });
  expect(checked(app, two)).toBe("false");
});

test("next models: a refused older switch leaves the newest choice standing", async () => {
  const app = await start("next-models");
  const toggle = "id:next-model-sub-toggle-one";
  await app.press(toggle);
  await app.press(toggle);
  await app.press(toggle);
  await sent(app, 3);
  await answer(app, "resolve");
  await answer(app, "refuse");
  await inline(app, "Host said no");
  expect(checked(app, toggle)).toBe("false");
});

test("next models: signing out is sent once, a failure stays in the dialog", async () => {
  const app = await start("next-models");
  await app.press("id:next-model-sub-one");
  await app.press("label:Connection");
  await app.press("id:next-model-sub-signout-one");
  await app.press("id:next-model-sub-signout-confirm-one");
  await press(app, "id:next-model-sub-signout-confirm-one");
  await sent(app, 1);
  expect(calls(app)).toEqual(['llm.remove{"id":"one"}']);
  await answer(app, "refuse");
  await inline(app, "Host said no");
  await app.press("id:next-model-sub-signout-confirm-one");
  await sent(app, 2);
  await answer(app, "resolve");
  await app.waitFor("id:next-model-sub-signout-one");
  expect(app.count("id:next-model-sub-detail-modal")).toBe(1);
});

test("next models: signing out the only account of a connector closes its dialog", async () => {
  const app = await start("next-models");
  await app.press("id:next-model-sub-key");
  await app.press("label:Connection");
  await app.press("id:next-model-sub-signout-key");
  await app.press("id:next-model-sub-signout-confirm-key");
  await sent(app, 1);
  await answer(app, "resolve");
  await app.waitFor("id:next-model-sub-detail-modal", { state: "gone" });
});

test("detail: every submit shares one lock and a refusal goes to the banner", async () => {
  const app = await start("detail");
  await app.press("label:Model A");
  await sent(app, 1);
  await press(app, "label:Check");
  await press(app, "label:Model A");
  await press(app, "label:Refresh list");
  await sent(app, 1);
  expect(argsOf(calls(app)[0]!)).toEqual({
    revision: "rev-1",
    provider: {
      id: "source",
      name: "Source",
      baseUrl: "https://api.deepseek.com",
      kind: "deepseek",
      models: [{ id: "model-b", name: "Model B" }],
    },
  });
  await answer(app, "refuse");
  await banner(app);
  await app.press("label:Check");
  await sent(app, 2);
  expect(calls(app)[1]).toBe('providers.check{"id":"source"}');
  await app.waitFor("text:banner: ");
  await press(app, "label:Model A");
  await sent(app, 2);
  await answer(app, "resolve");
  await inline(app, "Working");
  await app.press("label:Refresh list");
  await sent(app, 3);
  expect(calls(app)[2]).toBe('providers.refresh{"id":"source"}');
  await press(app, "label:Check");
  await press(app, "label:Model A");
  await sent(app, 3);
  await answer(app, "resolve");
  await app.waitFor("label:Model New");
});

test("detail: a changed key drops the last check", async () => {
  const app = await start("detail");
  await app.press("label:Check");
  await answer(app, "resolve");
  await shows(app, "Working");
  await app.press("label:Connection");
  await app.press("label:Change API key");
  await app.type("label:New API key", "sk-new");
  await app.press("label:Save API key");
  await sent(app, 2);
  await answer(app, "resolve");
  await app.waitFor("label:Change API key");
  await gone(app, "Working");
});

test("detail: a refused address or header save says why beside the field", async () => {
  const app = await start("detail");
  await app.press("label:Connection");
  await app.press("label:Advanced: URL, headers");
  await app.press("label:Change URL");
  await app.clear("label:URL");
  await app.type("label:URL", "https://llm.example.com/v1");
  await app.press("label:Save URL");
  await sent(app, 1);
  await answer(app, "refuse");
  await inline(app, "Host said no");
  await app.press("label:Cancel URL edit");
  await gone(app, "Host said no");
  await app.press("label:Change headers");
  await app.press("label:Add header");
  await app.type("label:Header name >> nth=0", "X-Team");
  await app.type("label:Header value >> nth=0", "core");
  await app.press("label:Save headers");
  await sent(app, 2);
  await answer(app, "refuse");
  await inline(app, "Host said no");
});

test("detail: a rename submitted while a check runs is not sent", async () => {
  const app = await start("detail");
  await app.press("label:Connection");
  await app.press("label:Check");
  await sent(app, 1);
  await app.clear("label:Name");
  await app.type("label:Name", "Renamed");
  await app.keyboard.press("enter");
  await sent(app, 1);
  await answer(app, "resolve");
  await inline(app, "Working");
  await app.clear("label:Name");
  await app.type("label:Name", "Renamed");
  await app.keyboard.press("enter");
  await sent(app, 2);
  expect(calls(app)[1]!.includes('"name":"Renamed"')).toBe(true);
});

test("detail: an inline save keeps its failure beside the field", async () => {
  const app = await start("detail");
  await app.press("label:Connection");
  await app.press("label:Change API key");
  await app.type("label:New API key", "sk-new");
  await app.press("label:Save API key");
  await press(app, "label:Save API key");
  await press(app, "label:Check");
  await sent(app, 1);
  expect(calls(app)[0]).toContain('"apiKey":"sk-new"');
  await answer(app, "moved");
  await sent(app, 2);
  expect(calls(app)[1]).toBe("providers.reload{}");
  await inline(app, changed);
  await app.press("label:Save API key");
  await sent(app, 3);
  await answer(app, "resolve");
  await app.waitFor("label:Change API key");
  quiet(app);
});

test("detail: removing leaves only once the host has removed it", async () => {
  const app = await start("detail");
  await app.press("label:Connection");
  await app.press("label:Remove this source");
  await app.press("label:Remove source");
  await press(app, "label:Remove source");
  await sent(app, 1);
  expect(disabled(app, "label:Cancel")).toBe(true);
  expect(disabled(app, "label:Check")).toBe(true);
  await banner(app);
  await sent(app, 1);
  expect(app.texts()).toContain("view: detail");
  await press(app, "label:Cancel");
  await app.press("label:Remove this source");
  await app.press("label:Remove source");
  await sent(app, 2);
  await app.waitFor("text:view: none");
});

test("subscription: refresh is sent once, banner on refusal, toast on success", async () => {
  const app = await start("subscription");
  await app.press("label:Refresh list");
  await press(app, "label:Refresh list");
  await sent(app, 1);
  await answer(app, "refuse");
  await banner(app);
  await app.press("label:Refresh list");
  await sent(app, 2);
  await answer(app, "resolve");
  await app.waitFor("text:toasts: Refresh list");
});

test("source list: a refused account switch raises a toast that can retry", async () => {
  const app = await start("list");
  await app.press("label:Lab");
  await app.press("label:Disable");
  await sent(app, 1);
  expect(calls(app)).toEqual(['llm.setEnabled{"id":"one","enabled":false}']);
  await answer(app, "refuse");
  await app.waitFor("text:toasts: Couldn’t save");
  expect(line(app, "banner: ")).toBe("banner: ");
  await app.press("label:Retry");
  await sent(app, 2);
  expect(calls(app)[1]).toBe(calls(app)[0]!);
});

for (const view of ["add", "next-add"]) {
  const keyInput = (testID: string, label: string) =>
    view === "add" ? `label:${label}` : `id:${testID}`;
  const sourceKey = keyInput("next-model-wizard-key-input", "DeepSeek API key");
  const pick = (app: App, id: string, label: string) =>
    app.press(view === "add" ? `label:${label}` : `id:next-model-preset-${id}`);
  const listed = async (app: App) => {
    await pick(app, "deepseek", "DeepSeek");
    await app.type(sourceKey, "sk-good");
    await app.press("label:Connect");
  };
  const submitTwice = async (app: App) => {
    await app.keyboard.press("enter");
    await app.keyboard.press("enter");
  };

  test(`${view}: connecting is sent once and its failure stays on the step`, async () => {
    const app = await start(view);
    await pick(app, "deepseek", "DeepSeek");
    await app.type(sourceKey, "sk-good");
    await submitTwice(app);
    await press(app, "label:Connect");
    await sent(app, 1);
    expect(
      calls(app)[0]!.startsWith('providers.discover{"kind":"deepseek"'),
    ).toBe(true);
    expect(calls(app)[0]!.endsWith("@60000")).toBe(true);
    await answer(app, "refuse");
    await inline(app, "Host said no");
    await app.press("label:Connect");
    await sent(app, 2);
    await answer(app, "resolve");
    await app.waitFor("label:Done");
  });

  test(`${view}: a key typed for one source is not sent to the next`, async () => {
    const app = await start(view);
    await pick(app, "deepseek", "DeepSeek");
    await app.type(sourceKey, "sk-good");
    await app.press("label:Back");
    await pick(app, "openrouter", "OpenRouter");
    await app.waitUntil(() => disabled(app, "label:Connect"));
  });

  test(`${view}: saving is sent once, a moved config is read again, then checked`, async () => {
    const app = await start(view);
    await listed(app);
    await answer(app, "resolve");
    await app.press("label:Done");
    await press(app, "label:Done");
    await sent(app, 2);
    expect(calls(app)[1]!.startsWith('providers.save{"revision":"rev-1"')).toBe(
      true,
    );
    expect(calls(app)[1]).toContain('"apiKey":"sk-good"');
    await answer(app, "moved");
    await sent(app, 3);
    expect(calls(app)[2]).toBe("providers.reload{}");
    await inline(app, changed);
    await app.press("label:Done");
    await sent(app, 4);
    await answer(app, "resolve");
    await sent(app, 5);
    expect(argsOf(calls(app)[3]!).provider.id).toBe("deepseek-2");
    expect(calls(app)[4]).toBe('providers.check{"id":"deepseek-2"}');
    await app.waitFor("text:view: none");
  });

  test(`${view}: a gateway key signs in as one submit and stops at the first refusal`, async () => {
    const app = await start(view);
    const key = keyInput(
      "next-model-gateway-key-input",
      "Google AI Studio API key",
    );
    await pick(app, "gemini", "Google AI Studio");
    await app.type(key, "g-key");
    await submitTwice(app);
    await sent(app, 1);
    expect(calls(app)).toEqual(['llm.loginStart{"connector":"gemini"}']);
    await answer(app, "refuse");
    await inline(app, "Host said no");
    await sent(app, 1);
    await app.press("label:Connect");
    await sent(app, 2);
    expect(disabled(app, "label:Cancel")).toBe(true);
    await answer(app, "resolve");
    await sent(app, 3);
    expect(calls(app)[2]).toBe(
      'llm.loginSubmit{"id":"login-gemini","apiKey":"g-key"}',
    );
    await answer(app, "refuse key");
    await shows(app, "The API key is invalid. Enter it again.");
    expect(disabled(app, "label:Cancel")).toBe(false);
    await app.press("label:Connect");
    await sent(app, 4);
    await answer(app, "resolve");
    await answer(app, "refuse");
    await inline(app, "Host said no");
    await app.press("label:Connect");
    await sent(app, 6);
    await answer(app, "resolve");
    await answer(app, "resolve");
    await app.waitFor("text:Google AI Studio is connected, with 0 models.");
  });

  test(`${view}: a device sign-in retries after a refusal and is cancelled on leaving`, async () => {
    const app = await start(view);
    await pick(app, "codex", "Codex");
    await sent(app, 1);
    expect(calls(app)).toEqual(['llm.loginStart{"connector":"codex"}']);
    await answer(app, "refuse");
    await inline(app, "Host said no");
    await app.press("label:Retry");
    await sent(app, 2);
    await answer(app, "resolve");
    await app.waitUntil(() => app.texts().includes("ABCD-1234"));
    await app.press("label:Cancel");
    await app.waitUntil(() =>
      calls(app).includes('llm.loginCancel{"id":"login-codex"}'),
    );
  });

  test(`${view}: a sign-in whose polling fails says so`, async () => {
    const app = await start(view);
    await app.keyboard.press("f6");
    await pick(app, "codex", "Codex");
    await answer(app, "resolve");
    await app.waitUntil(() => app.texts().includes("Poll refused"), {
      timeout: 5000,
    });
  });

  test(`${view}: a sign-in that starts after the dialog closed is cancelled`, async () => {
    const app = await start(view);
    await pick(app, "codex", "Codex");
    await sent(app, 1);
    await app.press("label:Cancel");
    await answer(app, "resolve");
    await app.waitUntil(() =>
      calls(app).includes('llm.loginCancel{"id":"login-codex"}'),
    );
  });
}

test("detail: the last model of a service stays on, and the page says why", async () => {
  const app = await start("last-model");
  await app.press("label:Only");
  await app.waitFor("text:toasts: Keep at least one model on");
  await sent(app, 0);
});
