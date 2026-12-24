import process from "node:process";
import { launchTui } from "../../src/launch";

launchTui({
  args: process.argv.slice(2),
  command: "eta-host tui",
  ownHost: process.execPath,
});
