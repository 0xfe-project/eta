import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-chat.tsx";

const desktop = {
  width: 1280,
  height: 800,
  locale: "en-US",
  platform: "macos",
} as const;

function dialogs(available: boolean, save?: (...args: unknown[]) => unknown) {
  const revealed: string[] = [];
  return {
    modules: {
      "nsh-file-dialogs": {
        "FileDialogs.available": () => available,
        "FileDialogs.save": (...args: unknown[]) => save?.(...args) ?? null,
        "FileDialogs.reveal": (path: string) => {
          revealed.push(path);
        },
      },
    },
    revealed,
  };
}

test("a file's menu opens it, mentions it, and disables the disk actions without a dialog", async () => {
  const fake = dialogs(false);
  const app = await open(fixture, {
    reducedMotion: true,
    ...desktop,
    modules: fake.modules,
  });
  await app.press("id:next-rtab-files");
  await app.waitFor("id:next-file-node-package.json");

  await app.rightClick("id:next-file-node-package.json");
  await app.waitUntil(() => app.menu() !== null);
  expect(
    app.menu()?.map((item) => ({ label: item.label, disabled: item.disabled })),
  ).toEqual([
    { label: "Open", disabled: false },
    { label: "Open folder", disabled: true },
    { label: "Save as…", disabled: true },
    { label: "Mention", disabled: false },
  ]);

  await app.chooseMenuItem("Open");
  await app.waitFor("id:next-local-file-viewer");
  expect(fake.revealed).toEqual([]);
  await app.press("label:Close");
  await app.waitFor("id:next-local-file-viewer", { state: "gone" });

  await app.rightClick("id:next-file-node-package.json");
  await app.waitUntil(() => app.menu() !== null);
  await app.chooseMenuItem("Mention");
  await app.waitUntil(
    () =>
      app.value("id:next-composer-input")?.includes("@package.json") === true,
  );
  expect(app.shows("id:next-local-file-viewer")).toBe(false);
  expect(fake.revealed).toEqual([]);
});

test("opening a folder expands it and does not collapse one that is already open", async () => {
  const fake = dialogs(false);
  const app = await open(fixture, {
    reducedMotion: true,
    ...desktop,
    modules: fake.modules,
  });
  await app.press("id:next-rtab-files");
  await app.waitFor("id:next-file-node-apps");

  await app.rightClick("id:next-file-node-apps");
  await app.waitUntil(() => app.menu() !== null);
  expect(app.menu()?.map((item) => item.label)).toEqual([
    "Open",
    "Open folder",
    "Mention",
  ]);
  await app.chooseMenuItem("Open");
  await app.waitFor("id:next-file-node-apps/chat-page.tsx");

  await app.rightClick("id:next-file-node-apps");
  await app.chooseMenuItem("Open");
  expect(app.shows("id:next-file-node-apps/chat-page.tsx")).toBe(true);
  expect(fake.revealed).toEqual([]);
});

test("save as writes the file the host read and never asks the file manager", async () => {
  const saved: unknown[][] = [];
  const fake = dialogs(true, (...args) => {
    saved.push(args);
    return "/tmp/package.json";
  });
  const app = await open(fixture, {
    reducedMotion: true,
    ...desktop,
    modules: fake.modules,
  });
  await app.press("id:next-rtab-files");
  await app.waitFor("id:next-file-node-package.json");
  await app.rightClick("id:next-file-node-package.json");
  await app.waitUntil(() => app.menu() !== null);
  expect(
    app.menu()?.find((item) => item.label === "Open folder")?.disabled,
  ).toBe(true);
  expect(app.menu()?.find((item) => item.label === "Save as…")?.disabled).toBe(
    false,
  );
  await app.chooseMenuItem("Save as…");
  await app.waitUntil(() => saved.length === 1);
  expect(saved[0]?.[0]).toBe("package.json");
  expect(saved[0]?.[1]).toBe(
    "export function NextChatPage() {\n  return null;\n}",
  );
  expect(fake.revealed).toEqual([]);
});

test("the web menu shows the same four actions, with the disk ones disabled", async () => {
  const fake = dialogs(false);
  const app = await open(fixture, {
    reducedMotion: true,
    ...desktop,
    locale: "zh-CN",
    platform: "web",
    modules: fake.modules,
  });
  await app.press("id:next-rtab-files");
  await app.waitFor("id:next-file-node-package.json");
  await app.rightClick("id:next-file-node-package.json");
  await app.waitFor("id:next-file-context-menu");
  expect(app.texts()).toContain("打开");
  expect(app.texts()).toContain("打开文件夹");
  expect(app.texts()).toContain("另存为");
  expect(app.texts()).toContain("引用");
  expect(app.accessibility("id:next-file-menu-reveal")?.disabled).toBe(true);
  expect(app.accessibility("id:next-file-menu-save")?.disabled).toBe(true);
  await app.press("id:next-file-context-menu >> text:打开");
  await app.waitFor("id:next-local-file-viewer");
  expect(fake.revealed).toEqual([]);
});
