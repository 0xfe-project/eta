import { expect, open, test } from "nsh/test";

const OPEN = { width: 1100, height: 900 };

test("each row of the servers panel says which row its switch belongs to", async () => {
  const app = await open("./fixtures/plugins-rows.tsx", OPEN);
  await app.press("label:rows-plugin");
  // The environment rows of the stdio server.
  await app.waitFor("label:Secret: API_KEY");
  expect(app.count("label:Secret: API_KEY")).toBe(1);
  expect(app.count("label:Secret: REGION")).toBe(1);
  // The header rows of the remote server.
  expect(app.count("label:Secret: Authorization")).toBe(1);
  expect(app.count("label:Secret: X-Api-Key")).toBe(1);
  expect(app.count("label:Allow plain http: Authorization")).toBe(1);
  expect(app.count("label:Allow plain http: X-Api-Key")).toBe(1);
});
