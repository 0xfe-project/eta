import { expect, open, test } from "nsh/test";

const styles = [
  {
    name: "Colorful",
    url: "captain",
    id: "next-captain-avatar",
    parts: "next-avatar",
  },
  { name: "Minimalist", url: "legacy", id: "captain-avatar", parts: "avatar" },
];

for (const { name, url, id, parts } of styles) {
  const visit = async (query = "") => {
    const app = await open("./fixtures/next-captain-model.tsx", {
      width: 1280,
      height: 800,
      locale: "en-US",
      urlScheme: `eta://fixture/${url}${query}`,
    });
    await app.waitFor("text:Claude Sonnet");
    return app;
  };

  test(`${name}: the Captain wears a face put together by hand`, async () => {
    const app = await visit();
    await app.press(`id:${parts}-look-trigger`);
    await app.press(`id:${parts}-shape:lemon`);
    await app.press(`id:${parts}-color:mint`);
    expect(app.count(`id:${id}-preview:etavatar:v3:lemon:mint`)).toBe(1);
    expect(app.texts()).not.toContain(
      "captain setAvatar etavatar:v3:lemon:mint",
    );
    await app.press(`id:${parts}-look-use`);
    await app.waitFor("text:captain setAvatar etavatar:v3:lemon:mint");
    expect(app.count(`id:${id}-preview:etavatar:v3:lemon:mint`)).toBe(1);
  });

  test(`${name}: a host that takes no face for the Captain offers none`, async () => {
    const app = await visit("?old-host");
    expect(app.count(`id:${id}`)).toBe(0);
  });
}
