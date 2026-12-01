import type { WireSocketEvents } from "@eta/client-contracts/wire";
import type { HostAddress } from "../src/services/host";
import { expect, test } from "nsh/test";
import { syncLocalSessionAuth } from "../src/pages/settings/machines/remote-access";
import { createHost } from "../src/services/host";

test("host.setToken updates address and subsequent reconnects open with the new token", async () => {
  const opened: HostAddress[] = [];
  let lastEvents: WireSocketEvents | undefined;

  const host = createHost({
    openSocket: (address, events) => {
      opened.push({ ...address });
      lastEvents = events;
      return {
        send: () => {},
        close: () => {},
      };
    },
  });

  host.start({ origin: "http://127.0.0.1:8787" });
  expect(opened).toEqual([{ origin: "http://127.0.0.1:8787" }]);
  expect(host.address()).toEqual({ origin: "http://127.0.0.1:8787" });

  // Setting the token updates host.address() without tearing down the live wire.
  host.setToken("tok-1");
  expect(host.address()).toEqual({
    origin: "http://127.0.0.1:8787",
    token: "tok-1",
  });
  expect(opened).toHaveLength(1);

  // When the socket later drops and reconnects, openSocket receives the updated token.
  lastEvents?.close();
  host.reconnect();
  expect(opened).toEqual([
    { origin: "http://127.0.0.1:8787" },
    { origin: "http://127.0.0.1:8787", token: "tok-1" },
  ]);

  // syncLocalSessionAuth on non-web routes through host.setToken for future reconnects too.
  const synced = await syncLocalSessionAuth(host, "tok-2", { os: "macos" });
  expect(synced).toBe(true);
  expect(host.address()).toEqual({
    origin: "http://127.0.0.1:8787",
    token: "tok-2",
  });

  lastEvents?.close();
  host.reconnect();
  expect(opened.at(-1)).toEqual({
    origin: "http://127.0.0.1:8787",
    token: "tok-2",
  });

  host.start(null);
});
