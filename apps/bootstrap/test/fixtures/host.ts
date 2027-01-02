/** A compiled host for the launcher test, including the Windows stop pipe. */
import { createServer } from "node:net";
import { join } from "node:path";
import process from "node:process";

const args = process.argv.slice(2);
if (args.join(" ") === "running --connection") {
  console.log(process.env.TEST_RUNNING ?? "null");
  process.exit(0);
}
if (args.slice(0, 3).join(" ") !== "--host 127.0.0.1 --port") process.exit(2);

const { HOME, USER, LOGNAME, PATH, ETA_STOP_PIPE, ETA_DESKTOP_SUMMARY } =
  process.env;
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(args[3]),
  fetch(request) {
    if (new URL(request.url).pathname === "/exit") process.exit(1);
    return Response.json({ pid: process.pid });
  },
});
if (ETA_STOP_PIPE) {
  await new Promise<void>((resolve) => {
    createServer((socket) => {
      socket.once("data", () => process.exit(0));
    }).listen(ETA_STOP_PIPE, resolve);
  });
}
const tokenFile = join(process.cwd(), "access-token");
await Bun.write(tokenFile, "test-token\n");
await Bun.write(
  join(process.cwd(), "launch.json"),
  JSON.stringify({
    HOME,
    USER,
    LOGNAME,
    PATH,
    pid: process.pid,
    summary: ETA_DESKTOP_SUMMARY,
    service: process.env.ETA_DESKTOP_SERVICE,
    token: process.env.ETA_DESKTOP_SERVICE_TOKEN,
    phases: process.env.ETA_HOST_PHASES,
  }),
);
console.log(JSON.stringify({ phase: "migrating" }));
console.log(JSON.stringify({ port: server.port, tokenFile }));
// Bound the lifetime even if a failed test kills the launcher on Windows.
setTimeout(() => process.exit(1), 45_000);
