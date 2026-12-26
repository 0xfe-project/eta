import { spawnSync } from "node:child_process";
import process from "node:process";
import { ProcessTerminal } from "@earendil-works/pi-tui";
import { EtaScreen } from "../../src/ui/screen";

const screen = new EtaScreen(new ProcessTerminal(), true);
screen.take();
await screen.handOver(async () => {
  spawnSync(
    process.execPath,
    ["-e", "process.stdin.setRawMode(true); process.exit(0)"],
    { stdio: "inherit" },
  );
});
screen.setMouse(false);
screen.setMouse(true);
screen.end();
process.exit(0);
