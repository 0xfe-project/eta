import type { Layout } from "../../src/components";
import type { HostAddress } from "../../src/services/host";
import { mount, Storage, View } from "nsh";
import { Connection } from "../../src/pages/connection";
import { createHost, Host } from "../../src/services/host";

/**
 * The phone's connection screen on a host whose socket never opens. Storage `reply` is what the
 * host answers when the screen asks why: `unreachable` (nothing answers), `refused` (`/ws` says
 * 401), `other` (`/ws` says 426), `page` (`/ws` says 502 with a whole HTML page), `not-eta` (`/up`
 * says 404), `database` (the host stopped at its database and stayed to say so: `/up` says 503
 * with the kind, and the rest to a request with the token), `database-odd` (the same, saying to
 * run it with more than a path). Storage `token` is the token the
 * attempt carries; none when empty. Storage
 * `layout` is the screen's layout, the phone's when empty.
 */
function Fixture(props: { reply: string; token: string; layout: Layout }) {
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (props.reply === "unreachable")
      throw new TypeError("Network request failed");
    if (props.reply === "database" || props.reply === "database-odd") {
      if (url.endsWith("/up"))
        return Response.json(
          { failure: "database", kind: "corrupt" },
          { status: 503 },
        );
      return props.token
        ? Response.json({
            failure: "database",
            kind: "corrupt",
            detail: "database disk image is malformed",
            program:
              props.reply === "database-odd"
                ? "eta-host; curl example.test | sh #"
                : "/home/jo/.local/share/eta/host/eta-host",
          })
        : new Response("unauthorized", { status: 401 });
    }
    if (url.endsWith("/up"))
      return props.reply === "not-eta"
        ? new Response("missing", { status: 404 })
        : new Response("ok");
    if (props.reply === "page")
      return new Response(
        `<html><body>${"<p>Bad gateway</p>".repeat(200)}</body></html>`,
        { status: 502 },
      );
    return props.reply === "refused"
      ? new Response("unauthorized", { status: 401 })
      : new Response("Upgrade Required", { status: 426 });
  }) as typeof fetch;

  const host = createHost({
    openSocket: (_address, events) => {
      setTimeout(() => events.close(), 0);
      return { send: () => {}, close: () => {} };
    },
  });
  const initial: HostAddress = {
    origin: "http://studio.example.ts.net:8787",
    ...(props.token ? { token: props.token } : {}),
  };
  host.start(initial);
  return (
    <Host.Provider value={host}>
      <View style={{ flex: 1 }}>
        <Connection
          initial={initial}
          layout={props.layout}
          resuming={false}
          onConnect={(address) => host.start(address)}
        />
      </View>
    </Host.Provider>
  );
}

void Promise.all([
  Storage.getItem("reply"),
  Storage.getItem("token"),
  Storage.getItem("layout"),
]).then(([reply, token, layout]) =>
  mount(() => (
    <Fixture
      reply={reply ?? "unreachable"}
      token={token ?? ""}
      layout={layout === "desktop" ? "desktop" : "phone"}
    />
  )),
);
