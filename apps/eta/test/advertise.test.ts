import { describe, expect, it } from "vitest";
import { createAdvertiser } from "../src/machines/advertise";

const service = {
  name: "Studio",
  host: "eta-h1.local",
  port: 8787,
  txt: { hostId: "h1" },
};

/** An advertiser on made-up adapters, with a log of what is announced and withdrawn where. */
function onAdapters(...first: string[]) {
  const log: string[] = [];
  const adapters = { current: first };
  const advertiser = createAdvertiser(() => {}, {
    addresses: () => adapters.current,
    announceOn: (address, announced) => {
      log.push(`${announced.name} on ${address}`);
      return async () => {
        await Promise.resolve();
        log.push(`gone from ${address}`);
      };
    },
    followMs: 5,
  });
  return { advertiser, adapters, log };
}

describe("advertising on the local networks", () => {
  it("announces on every network, and withdraws from each before it closes", async () => {
    const { advertiser, log } = onAdapters("10.0.0.2", "192.168.1.3");
    advertiser.advertise(service);
    await expect
      .poll(() => log)
      .toEqual(["Studio on 10.0.0.2", "Studio on 192.168.1.3"]);
    await advertiser.close();
    expect(log.slice(2)).toEqual([
      "gone from 10.0.0.2",
      "gone from 192.168.1.3",
    ]);
  });

  it("moves to the new address when the network changes, once the old one is withdrawn", async () => {
    const { advertiser, adapters, log } = onAdapters("192.168.1.3");
    advertiser.advertise(service);
    await expect.poll(() => log).toEqual(["Studio on 192.168.1.3"]);
    adapters.current = ["192.168.31.34"];
    await expect
      .poll(() => log)
      .toEqual([
        "Studio on 192.168.1.3",
        "gone from 192.168.1.3",
        "Studio on 192.168.31.34",
      ]);
    await advertiser.close();
  });

  it("says nothing more after it was stopped", async () => {
    const { advertiser, adapters, log } = onAdapters("192.168.1.3");
    advertiser.advertise(service).stop();
    adapters.current = ["192.168.31.34"];
    await advertiser.close();
    expect(log).toEqual([]);
  });
});
