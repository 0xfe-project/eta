import { expect, test } from "nsh/test";
import { baseMessages, uiText } from "../src/i18n";
import { clientMessageGroups } from "../src/i18n/messages";

test("client i18n message modules have no duplicate or colliding keys", () => {
  const seen = new Map<string, string>();
  const duplicates: string[] = [];

  for (const key of Object.keys(baseMessages)) {
    seen.set(key, "i18n/index.ts");
  }

  for (const [groupName, group] of Object.entries(clientMessageGroups)) {
    for (const key of Object.keys(group)) {
      const existing = seen.get(key);
      if (existing) {
        duplicates.push(`${key} (${existing} vs messages/${groupName}.ts)`);
      } else {
        seen.set(key, `messages/${groupName}.ts`);
      }
    }
  }

  expect(duplicates).toEqual([]);
});

test("sourceModelCount interpolates count cleanly", () => {
  expect(uiText("sourceModelCount", { count: 3 })).toMatch(
    /^3 (models|个模型)$/,
  );
});
