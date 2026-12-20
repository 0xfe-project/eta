export const connectionMessages = {
  connectCannotReach: ["Can't reach this address", "无法连接此地址"],
  connectCheckAddress: [
    "Check the address, that the host is running, and that this computer can reach it.",
    "请检查地址是否正确、主机是否在运行，以及本机能否连接到主机。",
  ],
  connectWrongHost: ["That isn't an eta host", "这不是 Eta 主机"],
  connectCheckPort: ["Check the address and the port.", "请检查地址和端口。"],
  connectUnreachableDetail: [
    "Nothing answered at this address. Check it, and that the host is running and reachable from this phone.",
    "这个地址没有响应。请检查地址，并确认主机在运行、这台手机能连到它。",
  ],
  connectNoToken: [
    "This host asks for an access token",
    "这台主机需要访问令牌",
  ],
  connectNoTokenDetail: [
    "The link had no token and the token field is empty. Scan a new code, or paste the token.",
    "链接里没有令牌，令牌栏也是空的。请重新扫码，或粘贴令牌。",
  ],
  connectTokenRefused: ["The host refused this token", "主机拒绝了这个令牌"],
  nearbyHosts: ["On this network", "此网络中"],
  hostMoved: ["{{name}} changed its address", "{{name}} 换了地址"],
  hostMovedTo: ["Now at {{address}}", "现在在 {{address}}"],
  nearbyHostsDenied: [
    "Allow Local Network for Eta in System Settings to find the hosts on this network.",
    "在系统设置里允许 Eta 访问本地网络，才能找到此网络中的主机。",
  ],
  connectTokenWhere: [
    "On a device already connected to this host: Settings → Machines → Connect phone → Copy connect link, and paste it as the address. On the host's computer: the file ~/.eta/access-token (/data/.eta/access-token in Docker).",
    "在已连上这台主机的设备上：设置 → 机器 → 连接手机 → 复制连接链接，粘贴到地址栏。在主机所在的电脑上：文件 ~/.eta/access-token（Docker 里是 /data/.eta/access-token）。",
  ],
  connectTokenRefusedDetail: [
    "It doesn't match the host's token. Scan a new code, or paste the current token.",
    "它和主机的令牌不一致。请重新扫码，或粘贴当前的令牌。",
  ],
  connectNotOpened: [
    "The host answered, but the connection didn't open",
    "主机有响应，但连接没有建立",
  ],
  connectNotOpenedDetail: [
    "Its reply is below. Retry, or check the host's log.",
    "主机的答复如下。请重试，或查看主机日志。",
  ],
  connectNotAConnectCode: [
    "That isn't an Eta connect code.",
    "这不是 Eta 的连接二维码。",
  ],
  connectStartFailed: ["eta couldn't start the host", "Eta 无法启动主机"],
  connectFixOrSwitch: [
    "Fix it and retry, or connect to an existing host.",
    "修复后重试，或连接已有主机。",
  ],
  connectDatabaseDamaged: [
    "Its database is damaged. Restore one of its backups.",
    "数据库已损坏。恢复其中一份备份即可。",
  ],
  connectDatabaseMigration: [
    "Upgrading its database failed. The database from before was backed up: restore that backup.",
    "数据库升级失败。升级前的数据库已备份，恢复这份备份即可。",
  ],
  connectDatabaseRolledBack: [
    "Its database reverted to an older state and lost what was written since. A newer backup exists: restore it.",
    "数据库回到了较早的状态，之后写入的内容已丢失。有一份更新的备份，恢复它即可。",
  ],
  connectDatabaseDisk: [
    "Its database could not be written: the disk is full, or the data directory cannot be written to.",
    "数据库无法写入：磁盘已满，或数据目录没有写入权限。",
  ],
  connectRemoteDatabase: [
    "The host stopped at its database",
    "主机因数据库问题停止了",
  ],
  connectRemoteDatabaseWhere: [
    "Run these on the host's computer. This window goes back by itself once the host is up.",
    "请在主机所在的电脑上执行。主机恢复后，此窗口会自动返回。",
  ],
  connectCopyBackups: ["Copy command to list backups", "复制列出备份的命令"],
  connectCopyBundle: [
    "Copy command to write a diagnostics bundle",
    "复制生成诊断包的命令",
  ],
  connectDownloadOffline: [
    "Can't reach the download server",
    "无法连接下载服务器",
  ],
  connectRetryNetwork: [
    "Check the network and retry, or connect to an existing host.",
    "检查网络后重试，或连接已有主机。",
  ],
  connectChecksumFailure: ["The download didn't check out", "下载校验失败"],
  connectChecksumDetails: [
    "It doesn't match the release's SHA256SUMS, so it was deleted without running. Retry downloads it again.",
    "下载内容与该版本的 SHA256SUMS 不匹配。文件已删除，未运行。重试会重新下载。",
  ],
  connectLostTitle: ["Lost the connection to the host", "主机连接已断开"],
  connectAgentsContinue: [
    "Agents keep running on the host. This window goes back by itself once it answers.",
    "智能体仍在主机上运行。主机恢复响应后，此窗口会自动返回。",
  ],
  connectScannerUnavailable: [
    "This device can't scan. Paste the connect link or fill in the form.",
    "此设备无法扫码。请粘贴连接链接，或填写表单。",
  ],
  addHost: ["Add host", "添加主机"],
  changeConnection: ["Change connection", "更改连接"],
  connecting: ["Connecting", "正在连接…"],
  connectToAnExistingHost: ["Connect to an existing host", "连接现有主机"],
  connectToOneHostReachEvery: [
    "Connect to one host, reach every machine.",
    "连接一台主机，即可访问所有机器。",
  ],
  downloadingTheHost: ["Downloading the host", "正在下载主机"],
  findingARelease: ["Finding a release…", "正在查找版本…"],
  flatpakLocalHostFooter: [
    "Running inside Flatpak. Install eta-host on your host OS so agents can reach your projects and tools.",
    "当前运行于 Flatpak 沙箱。请在宿主机安装 eta-host，以便智能体访问你的项目和本地工具。",
  ],
  flatpakLocalHostUnavailable: [
    "Unavailable inside Flatpak. Install eta-host on your system and connect to it below (e.g. http://127.0.0.1:8787).",
    "Flatpak 沙箱内无法启动本机主机。请在宿主机安装 eta-host 并在下方连接（如 http://127.0.0.1:8787）。",
  ],
  hostActions: ["Actions for {{name}}", "{{name}} 的操作"],
  hostAddressOrEtaLink: ["Host address or Eta link", "主机地址或 Eta 链接"],
  hostCurrent: ["Connected", "已连接"],
  hostLastConnected: ["Last used {{time}}", "上次使用 {{time}}"],
  hostLocal: ["This computer", "本机"],
  hostMenuRemove: ["Remove", "移除"],
  hostMenuRename: ["Rename", "重命名"],
  hostReconnecting: ["Reconnecting", "重连中"],
  hostRenameHint: [
    "Leave blank to use the host address.",
    "留空将显示主机地址。",
  ],
  hostRenameLabel: ["Host name", "主机名称"],
  hostRenameTitle: ["Rename {{name}}", "重命名 {{name}}"],
  hostVersion: ["Version {{version}}", "版本 {{version}}"],
  hostsHint: [
    "Switch between saved Eta hosts or connect to a new host on this device.",
    "在此设备上切换已保存的 Eta 主机，或连接新主机。",
  ],
  hostToken: ["Host token", "主机令牌"],
  hostUpdateInProgress: ["Host update in progress", "主机正在更新"],
  lastOnline: [
    " · Last online {{toLocaleTimeString}}",
    " · 上次在线 {{toLocaleTimeString}}",
  ],
  loadingEta: ["Loading Eta", "正在加载 Eta"],
  noSavedHosts: ["No saved hosts yet", "还没有保存的主机"],
  noSavedHostsHint: [
    "Connect to a host and it will be saved here for quick switching.",
    "连接主机后会自动保存在这里，方便随时切换。",
  ],
  onlyTheFirstTimeAfterThis: [
    "Only the first time. After this the host updates on its own from Settings.",
    "仅首次需要下载。之后可在设置中更新主机。",
  ],
  runOnThisComputer: ["Run on this computer", "在本机运行"],
  savedHosts: ["Saved hosts", "已保存的主机"],
  scanAgain: ["Scan again", "重新扫描"],
  scanTheCodeOnYourComputer: [
    "Scan the code on your computer",
    "扫电脑上的二维码",
  ],
  startingTheNewVersion: ["Starting the new version", "正在启动新版本"],
  switchHost: ["Switch host", "切换主机"],
  switchHostCurrent: [
    "Switch host, current: {{name}}",
    "切换主机，当前：{{name}}",
  ],
  addHostMenu: ["Add host…", "添加主机…"],
  manageHosts: ["Manage hosts…", "管理主机…"],
  theHostAndItsDataStay: [
    "The host and its data stay on this computer.",
    "主机和数据保留在这台电脑上。",
  ],
  thePhoneIsOnlyAScreen: [
    "The phone is only a screen. Agents, memory and conversations stay on your machines.",
    "手机仅用于访问。智能体、记忆和对话数据仍保存在你的机器上。",
  ],
  theTwoKeepSeparateDataSwitching: [
    "The two keep separate data. Switching doesn't move anything.",
    "两台主机的数据各自保存，切换时不会迁移数据。",
  ],
  thisComputerIsOnlyAScreen: [
    "This computer is only a screen. Data stays on that host.",
    "此电脑仅用于访问，数据保留在主机上。",
  ],
  tokenFromComputer: [
    "The token comes with the code on your computer: Settings → Machines → Connect phone.",
    "令牌包含在电脑上的二维码里：设置 → 机器 → 连接手机。",
  ],
  updatingTheHost: ["Updating the host", "正在更新主机"],
  updatingTo: ["Updating to {{to}}", "正在更新到 {{to}}"],
  useAnotherHost: ["Use another host", "使用其他主机"],
  whereShouldEtaRun: ["Where should eta run?", "你想在哪里运行 Eta？"],
  yourMachinesInYourPocket: [
    "Your machines, in your pocket.",
    "随身访问你的机器。",
  ],
  connectRestoreBackup: ["Restore a backup…", "从备份恢复…"],
  connectSaveBundle: ["Save diagnostics bundle", "保存诊断包"],
  connectChooseBackup: ["Choose a backup", "选择备份"],
  connectNoBackups: [
    "There is no backup that passed its check.",
    "没有通过检查的备份。",
  ],
} as const;
