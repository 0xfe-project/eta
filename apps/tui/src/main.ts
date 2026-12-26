import process from "node:process";
import { launchTui } from "./launch";

launchTui({ args: process.argv.slice(2), command: "eta" });
