import { expect, test } from "bun:test";
import { catalogFrom, modelCatalog } from "./catalog.mjs";

const first = [
  {
    value: "smodel",
    displayName: "Sonus",
    isVl: true,
    defaultContextWindow: 200000,
  },
  { value: "disabled", isEnabled: false },
];
const second = [
  {
    value: "qmodel_latest",
    displayName: "Qwen4-Max",
    isVl: false,
    isDefault: true,
  },
];

test("after account change the picker contains current enabled IDs, not display names or prior entitlements", async () => {
  let records = first;
  const published = [];
  const catalog = modelCatalog(
    async () => catalogFrom(records),
    async (models, initial) => published.push({ models, initial }),
  );
  await catalog.refresh();
  expect(catalog.current()).toEqual([
    {
      id: "smodel",
      name: "Sonus",
      isDefault: false,
      input: ["text", "image"],
      contextWindow: 200000,
    },
  ]);
  records = second;
  await Promise.all([catalog.refresh(), catalog.refresh()]);
  expect(catalog.current()).toEqual([
    {
      id: "qmodel_latest",
      name: "Qwen4-Max",
      isDefault: true,
      input: ["text"],
    },
  ]);
  expect(published.map((p) => p.initial)).toEqual([true, false]);
});

test("failed discovery or registration never replaces the working account catalog with an empty or unsaved result", async () => {
  let records = first;
  const catalog = modelCatalog(
    async () => catalogFrom(records),
    async (_, initial) => {
      if (!initial) throw new Error("host offline");
    },
  );
  const before = await catalog.refresh();
  records = [];
  await expect(catalog.refresh()).rejects.toThrow("no enabled models");
  records = second;
  await expect(catalog.refresh()).rejects.toThrow("host offline");
  expect(catalog.current()).toEqual(before);
});

test("a timed-out explicit discovery cannot publish its late SDK result", async () => {
  const late = Promise.withResolvers();
  const published = [];
  let result = catalogFrom(first);
  const catalog = modelCatalog(
    () => result,
    (models) => published.push(models),
  );
  const before = await catalog.refresh();
  result = late.promise;
  const controller = new AbortController();
  const explicit = catalog.refresh(controller.signal);
  const joined = catalog.refresh();
  controller.abort(new Error("deadline"));
  await expect(explicit).rejects.toThrow("deadline");
  late.resolve(catalogFrom(second));
  await expect(joined).rejects.toThrow("deadline");
  expect(catalog.current()).toEqual(before);
  expect(published).toEqual([before]);
  result = catalogFrom(second);
  expect(await catalog.refresh()).toEqual(result);
});

test("a disconnected caller joining an independent poll does not cancel that poll", async () => {
  const late = Promise.withResolvers();
  const catalog = modelCatalog(
    () => late.promise,
    () => {},
  );
  const poll = catalog.refresh();
  const controller = new AbortController();
  const joined = catalog.refresh(controller.signal);
  controller.abort(new Error("disconnected"));
  await expect(joined).rejects.toThrow("disconnected");
  late.resolve(catalogFrom(first));
  expect(await poll).toEqual(catalogFrom(first));
});
