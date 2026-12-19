/**
 * Saying on the local network that this host is here: a DNS-SD service of type `_eta._tcp`
 * (mDNS), so the apps on other devices list it without being told its address. Only the LAN
 * listener is advertised, and the TXT record holds the host's id, never its token.
 */
import { Bonjour } from "bonjour-service";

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

/**
 * The real advertiser, with one responder for the host's life. `close` withdraws everything and
 * waits for the goodbye packets to leave before it closes the socket: without them the other
 * devices keep listing the host until their caches expire.
 */
export function createAdvertiser(): {
  advertise: Advertise;
  close: () => Promise<void>;
} {
  let bonjour: Bonjour | undefined;
  const leaving = new Set<Promise<void>>();
  const withdrawn = (withdraw: (done: () => void) => void): void => {
    const left = new Promise<void>((resolve) => withdraw(resolve));
    leaving.add(left);
    void left.then(() => leaving.delete(left));
  };
  return {
    advertise: ({ name, host, port, txt }) => {
      bonjour ??= new Bonjour();
      const service = bonjour.publish({
        name,
        host,
        type: ETA_SERVICE_TYPE,
        port,
        txt,
      });
      return { stop: () => withdrawn((done) => service.stop?.(done)) };
    },
    close: async () => {
      const current = bonjour;
      if (current === undefined) return;
      bonjour = undefined;
      withdrawn((done) => current.unpublishAll(done));
      await Promise.race([
        Promise.all(leaving),
        new Promise((resolve) => setTimeout(resolve, GOODBYE_MS)),
      ]);
      current.destroy();
    },
  };
}
