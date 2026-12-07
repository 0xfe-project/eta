/** A host that stopped at its database and stays on its port: what it tells whoever connects. */
import type { HostDatabaseFailure } from "@eta/client-contracts";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATABASE_FAILURE_PATH } from "@eta/client-contracts";
import { afterEach, describe, expect, it } from "xmas:test";
import { DatabaseFailure } from "../src/database-failure";
import { serveDatabaseFailure } from "../src/database-stopped";
import { databasePath } from "../src/db";
import { until } from "./support/client";
import { tempDir } from "./support/host";

const TOKEN = "a-token-of-enough-length";
const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

async function stopped(
  options: { token?: boolean; exposed?: boolean; onChanged?: () => void } = {},
): Promise<{ origin: string; dataDir: string }> {
  const dataDir = await tempDir("eta-stopped-");
  writeFileSync(databasePath(dataDir), "not a database at all, x");
  if (options.token === true)
    writeFileSync(join(dataDir, "access-token"), TOKEN);
  const served = serveDatabaseFailure({
    dataDir,
    hostname: "127.0.0.1",
    port: 0,
    failure: new DatabaseFailure("corrupt", "database disk image is malformed"),
    program: "/opt/eta/eta-host",
    exposed: options.exposed,
    onChanged: options.onChanged ?? (() => {}),
    watchMs: 20,
  });
  stops.push(served.stop);
  return { origin: `http://127.0.0.1:${served.port}`, dataDir };
}

describe("a host that stays after it stopped at its database", () => {
  it("says on /up that it is not up, and which kind of trouble, to anyone", async () => {
    const { origin } = await stopped({ token: true });
    const answer = await fetch(`${origin}/up`);
    expect(answer.status).toBe(503);
    expect(await answer.json()).toEqual({
      failure: "database",
      kind: "corrupt",
    });
  });

  it("adds its own words and how to run it, for whoever has the token", async () => {
    const { origin } = await stopped({ token: true });
    const answer = await fetch(`${origin}${DATABASE_FAILURE_PATH}`, {
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
    expect((await answer.json()) as HostDatabaseFailure).toEqual({
      failure: "database",
      kind: "corrupt",
      detail: "database disk image is malformed",
      program: "/opt/eta/eta-host",
    });
  });

  it("keeps those from a request without the token", async () => {
    const { origin } = await stopped({ token: true });
    const answer = await fetch(`${origin}${DATABASE_FAILURE_PATH}`);
    expect(answer.status).toBe(401);
  });

  it("gives them without a token on a host that never had one", async () => {
    const { origin } = await stopped();
    const answer = await fetch(`${origin}${DATABASE_FAILURE_PATH}`);
    expect(answer.status).toBe(200);
  });

  it("keeps them behind a token on a host started for Tailscale HTTPS or a tunnel, token file or not", async () => {
    const { origin } = await stopped({ exposed: true });
    const answer = await fetch(`${origin}${DATABASE_FAILURE_PATH}`);
    expect(answer.status).toBe(401);
  });

  it("serves nothing else", async () => {
    const { origin } = await stopped();
    expect((await fetch(`${origin}/ws`)).status).toBe(503);
  });

  it("says when the database file is another one, so the host can start again", async () => {
    let changed = false;
    const { dataDir } = await stopped({ onChanged: () => (changed = true) });
    writeFileSync(databasePath(dataDir), "another file, of another length");
    await until(() => changed);
  });
});
