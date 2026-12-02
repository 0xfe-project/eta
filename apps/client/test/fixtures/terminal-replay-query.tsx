import { mountTerminal } from "./terminal-mount";

// tmux asked for the device attributes when it started; that question is in what was kept.
mountTerminal("primary", { running: true, replay: "\u001B[c\u001B[>c$ " });
