/** Copy of the Terminal tab, the shell in a project's directory. Tuples are [English, 中文]. */
export const filesMessages = {
  terminalLabel: ["Terminal", "终端"],
  terminalUnavailable: ["No terminal on this machine", "这台机器没有终端"],
  terminalUnavailableDetail: [
    "A project on an SSH machine has no shell here. Install the eta daemon on it to get one.",
    "通过 SSH 连接的机器上的项目没有终端。在那台机器上装上 eta daemon 才有。",
  ],
  terminalUnsupported: ["This host has no terminal", "这个 host 没有终端"],
  terminalUnsupportedDetail: [
    "The host that is connected does not offer a shell.",
    "连上的 host 不提供 shell。",
  ],
  terminalOffline: ["{{name}} is offline", "{{name}} 离线了"],
  terminalOfflineDetail: [
    "The shell there keeps running. It shows again when the machine is back.",
    "那边的 shell 还在运行，机器回来后会接着显示。",
  ],
  terminalFailed: ["The terminal did not open", "终端没有打开"],
  terminalExited: ["The shell exited ({{code}})", "shell 已退出（{{code}}）"],
  terminalExitedPlain: ["The shell exited", "shell 已退出"],
  terminalGone: [
    "This terminal ended when its machine restarted",
    "机器重启了，这个终端已结束",
  ],
  terminalRestart: ["Open again", "重新打开"],
};
