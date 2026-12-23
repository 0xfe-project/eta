/**
 * Saying on the local network that this host is here: a DNS-SD service of type `_eta._tcp`
 * (mDNS), so the apps on other devices list it without being told its address. Only the LAN
 * listener is advertised, and the TXT record holds the host's id, never its token.
 */
import type { EventEmitter } from "node:events";
import process from "node:process";
import { Bonjour } from "bonjour-service";
import { resolveDirectEndpoints } from "./direct-endpoints";

/** One advertised service, withdrawn by `stop`. */
export interface Advertisement {
  stop: () => void;
}

/**
 * Advertise a service on the local network: an instance name, the host name its address records
 * go under, the port, and its TXT record.
 */
export type Advertise = (service: {
  name: string;
  host: string;
  port: number;
  txt: Record<string, string>;
}) => Advertisement;

/** The DNS-SD service type the apps browse (`_eta._tcp`). */
const ETA_SERVICE_TYPE = "eta";

/** How long a close waits for the goodbye packets that withdraw the services. */
const GOODBYE_MS = 1000;

/** How often the adapters are looked at again: a new network has a new address to say. */
const FOLLOW_MS = 10_000;

type Announced = Parameters<Advertise>[0];
/** Withdraws what was announced; done once its goodbye packets left. */
type Withdraw = () => Promise<void>;

/** This computer's address on each local network it is on. */
const lanAddresses = (): string[] =>
  resolveDirectEndpoints({ host: "0.0.0.0", port: 0 })
    .filter((endpoint) => endpoint.kind === "lan")
    .map((endpoint) => endpoint.address)
    .sort();

/**
 * Announce a service on the network of the adapter with this address. Left to choose, the system
 * sends multicast through one adapter only, and with a proxy or a virtual machine installed that
 * is often theirs. Windows sends from the address a socket is bound to; elsewhere a socket bound
 * to one address hears no multicast, and the interface option chooses the way out.
 */
function announceOn(
  address: string,
  service: Announced,
  warn: (message: string) => void,
): Withdraw {
  // For the library's `multicast-dns`, whose options its own types leave out.
  const socket: object = {
    interface: address,
    ...(process.platform === "win32" ? {} : { bind: "0.0.0.0" }),
  };
  const bonjour = new Bonjour(
    socket,
    // An answer that could not be sent, on a network that just went: the one asking asks again.
    () => {},
  );
  // The library leaves its socket's errors to whoever listens, and one nobody hears ends the
  // process: the adapter can go between being listed and being bound.
  const { mdns } = (bonjour as unknown as { server: { mdns: EventEmitter } })
    .server;
  mdns.on("error", (error: Error) =>
    warn(
      `[eta] LAN access: could not advertise on ${address}: ${error.message}`,
    ),
  );
  // Without probing for the name: the announcements on the other adapters would answer it.
  bonjour.publish({ ...service, type: ETA_SERVICE_TYPE, probe: false });
  return async () => {
    await Promise.race([
      new Promise<void>((resolve) => bonjour.unpublishAll(() => resolve())),
      new Promise((resolve) => setTimeout(resolve, GOODBYE_MS)),
    ]);
    bonjour.destroy();
  };
}

/**
 * The real advertiser: every service is announced on each local network this computer is on, and
 * again when those change. `close` withdraws everything and waits for the goodbye packets to
 * leave: without them the other devices keep listing the host until their caches expire.
 */
export function createAdvertiser(
  warn: (message: string) => void,
  system: {
    addresses: () => string[];
    announceOn: typeof announceOn;
    followMs: number;
  } = { addresses: lanAddresses, announceOn, followMs: FOLLOW_MS },
): {
  advertise: Advertise;
  close: () => Promise<void>;
} {
  const running = new Set<Withdraw>();
  const leaving = new Set<Promise<void>>();
  return {
    advertise: (service) => {
      let addresses: string[] = [];
      let announced: Withdraw[] = [];
      let stopped = false;
      // One change at a time: a goodbye sent after the next announcement would withdraw that too.
      let changing = Promise.resolve();
      const change = (): Promise<void> => {
        changing = changing.then(async () => {
          await Promise.all(announced.map((withdraw) => withdraw()));
          announced = stopped
            ? []
            : addresses.map((address) =>
                system.announceOn(address, service, warn),
              );
        });
        return changing;
      };
      const follow = (): void => {
        const now = system.addresses();
        if (now.join() === addresses.join()) return;
        addresses = now;
        void change();
      };
      follow();
      const timer = setInterval(follow, system.followMs);
      timer.unref();
      const withdraw: Withdraw = () => {
        clearInterval(timer);
        stopped = true;
        running.delete(withdraw);
        const left = change();
        leaving.add(left);
        return left.finally(() => leaving.delete(left));
      };
      running.add(withdraw);
      return { stop: () => void withdraw() };
    },
    close: async () => {
      for (const withdraw of running) void withdraw();
      await Promise.all(leaving);
    },
  };
}
