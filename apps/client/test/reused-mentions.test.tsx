import { expect, open, test } from "nsh/test";
import { readsDirectly, viewSource } from "../src/shared/markdown-view";

test("a reused message updates both mention labels and press targets", async () => {
  const app = await open("./fixtures/reused-mentions.tsx", {
    platform: "web",
    width: 640,
    height: 480,
    locale: "en-US",
  });
  const check = async (name: string, id: string) => {
    expect(app.count(`text:@${name}`)).toBe(2);
    await app.press(`label:@${name}`);
    expect(app.shows(`text:next ${id}`)).toBe(true);
    await app.press(`label:Open ${name}`);
    expect(app.shows(`text:legacy ${id}`)).toBe(true);
  };
  await app.waitFor("label:Replace");
  await check("Ada", "a");
  await app.press("label:Replace");
  await check("Bob", "b");
  expect(app.count("text:@Ada")).toBe(0);
  // The same label can refer to a different member.
  await app.press("label:Replace");
  await check("Bob", "other");
  await app.press("label:Replace");
  await check("Ada", "a");
  await check("Bob", "b");
  expect(app.texts().join(" ")).toContain("review");
});

test("only resolved mentions need their identity in the document", () => {
  const direct = (text: string) => {
    const source = viewSource({ text, mentions: [{ id: "a", label: "Ada" }] });
    return readsDirectly(source.markdown, source.stands);
  };
  expect(direct("hello")).toBe(true);
  expect(direct("hello @unknown")).toBe(true);
  expect(direct("hello @Ada")).toBe(false);
});
