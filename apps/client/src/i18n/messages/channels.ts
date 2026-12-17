export const channelsMessages = {
  channelsHint: [
    "Messages from your chat bots, written into a group or Captain's conversation",
    "把聊天机器人收到的消息写进群或 Captain 主对话",
  ],
  channelsAdd: ["Add channel", "添加渠道"],
  channelsLoading: ["Loading chat channels", "正在读取即时通讯渠道"],
  channelsDidNotLoad: [
    "Chat channels did not load",
    "即时通讯渠道没有加载出来",
  ],
  channelsEmptyTitle: ["No chat channels", "还没有即时通讯渠道"],
  channelsEmptyHint: [
    "Connect a bot so messages from people on its allow list appear in a group or Captain's conversation.",
    "连接聊天机器人，把白名单用户发来的消息写进群或 Captain 主对话。",
  ],
  channelTargetCaptain: ["Captain's conversation", "Captain 主对话"],
  channelRowTarget: ["Writes to {{target}}", "写入 {{target}}"],
  channelRowSenders: ["{{count}} allowed", "白名单 {{count}} 人"],
  channelRowNoSenders: ["Allow list empty", "白名单为空"],
  channelLastMessage: ["Last message {{time}}", "最近收到消息 {{time}}"],
  channelNoMessage: ["No messages yet", "还没有收到消息"],
  channelDropped: [
    "{{count}} dropped: sender not on the allow list",
    "{{count}} 条被丢弃：发送者不在白名单",
  ],
  channelUnreachable: [
    "{{names}} can't get pushed messages yet: they need to send the bot a message first",
    "{{names}} 暂时收不到推送：需要先给机器人发一句话",
  ],
  channelNameSeparator: [", ", "、"],
  channelRetryAt: ["Next retry {{time}}", "下次重试 {{time}}"],
  channelLastError: ["Last error: {{error}}", "最近错误：{{error}}"],
  channelPrivateNetworkLink: [
    "Allow it in Network settings",
    "到「网络」设置里放行",
  ],
  channelStatusConnecting: ["Connecting", "连接中"],
  channelStatusConnected: ["Connected", "已连接"],
  channelStatusNeedsReauth: ["Needs reauthorization", "需要重新授权"],
  channelStatusError: ["Error", "出错"],
  channelStatusConflict: ["Conflict", "冲突"],
  channelStatusTargetUnavailable: ["Target unavailable", "目标不可用"],
  channelStatusPluginMissing: ["Plugin unavailable", "插件不可用"],
  channelHintPluginMissing: [
    "Install or enable this channel's plugin on the host to reconnect.",
    "在 host 上安装或启用此渠道的插件，即可重新连接。",
  ],
  channelStatusDisabled: ["Off", "已停用"],
  channelHintNeedsReauth: [
    "Edit the channel and update its sign-in details to reconnect.",
    "请编辑渠道并更新认证信息以重新连接。",
  ],
  channelHintConflict: [
    "Another program is using the same bot.",
    "另一个程序在用同一个 bot。",
  ],
  channelHintTargetUnavailable: [
    "The target group is archived or missing, or Captain is off. Messages stay on the platform and are written once it is back.",
    "目标群已归档或不存在（或 Captain 已关闭）。消息留在平台上，恢复后补写。",
  ],
  channelSwitch: ["Enable {{name}}", "启用 {{name}}"],
  channelMenuEdit: ["Edit", "编辑"],
  channelMenuDelete: ["Delete", "删除"],
  channelAddTitle: ["Add chat channel", "添加即时通讯渠道"],
  channelEditTitle: ["Edit {{name}}", "编辑 {{name}}"],
  channelPlatform: ["Platform", "平台"],
  channelName: ["Name", "名称"],
  channelNamePlaceholder: ["For example: My Telegram", "例如：我的 Telegram"],
  channelNamePlaceholderPlugin: ["For example: Team bot", "例如：团队机器人"],
  channelConfigHint: [
    "Required. Saved on the host and never shown here again.",
    "必填。保存在 host 上，之后不会在此显示。",
  ],
  channelConfigKeep: [
    "Leave blank to keep the saved value.",
    "留空表示保留已保存的值。",
  ],
  channelSendersHintPlugin: [
    "Add senders by their stable platform ID, not their display name.",
    "请填写发送者在平台上的固定 ID，而不是显示名。",
  ],
  channelSenderPlaceholderPlugin: ["Sender ID", "发送者 ID"],
  channelSenderInvalidPlugin: [
    "A sender ID cannot contain spaces or control characters.",
    "发送者 ID 不能包含空格或控制字符。",
  ],
  channelToken: ["Bot token", "Bot token"],
  channelTokenHint: [
    "From @BotFather. It is sealed on the host and never shown again.",
    "在 @BotFather 创建 bot 后获得。它在 host 上加密保存，之后不再显示。",
  ],
  channelTokenSaved: [
    "Credentials saved. Leave blank to keep them.",
    "凭据已保存。留空表示不变。",
  ],
  channelTokenReauth: [
    "{{platform}} refused the saved token. Enter a new one to reconnect.",
    "{{platform}} 拒绝了已保存的 token。填入新 token 才能重新连接。",
  ],
  channelSenders: ["Allowed senders", "发送者白名单"],
  channelSendersHint: [
    "Only direct messages from these Telegram user ids are read. To find your id, message @userinfobot.",
    "只读取这些 Telegram 用户 id 的私聊。查自己的 id：给 @userinfobot 发消息。",
  ],
  channelSenderPlaceholder: [
    "Telegram user id, for example 123456789",
    "Telegram 用户 id，例如 123456789",
  ],
  channelSenderName: ["Name for {{id}}", "{{id}} 的显示名"],
  channelSenderNameHint: [
    "A name is optional. Left empty, a sender is shown by the name the platform gives, or the id.",
    "显示名可以不填。留空时用平台给的名字，没有就显示 id。",
  ],
  channelSenderAdd: ["Add", "添加"],
  channelSenderRemove: ["Remove {{id}}", "移除 {{id}}"],
  channelSenderInvalid: [
    "A Telegram user id is a number.",
    "Telegram 用户 id 是纯数字。",
  ],
  channelSendersEnabledEmpty: [
    "The allow list cannot be empty while the channel is on. Switch the channel off first.",
    "渠道启用时白名单不能为空。请先停用渠道。",
  ],
  channelTarget: ["Target", "写入目标"],
  channelTargetNew: ["Create a new group", "自动新建群"],
  channelTargetNewHint: [
    "A new group with only Captain in it, named “{{platform}} · {{name}}”.",
    "将新建只含 Captain 的群「{{platform}} · {{name}}」。",
  ],
  channelTargetGroup: ["An existing group", "已有群"],
  channelTargetGroupPick: ["Choose a group", "选择一个群"],
  channelTargetGroupNone: ["No groups to choose from", "没有可选的群"],
  channelTargetGroupMissing: ["Choose a group.", "请选择一个群。"],
  channelTargetCaptainOption: ["Captain's conversation", "Captain 主对话"],
  channelCaptainWarningTitle: [
    "External messages will appear in your own conversation with Captain",
    "外部消息会出现在你和 Captain 的主对话里",
  ],
  channelCaptainWarning: [
    "Each one starts with a line naming the channel and the sender. Add only your own account to the allow list.",
    "每条消息的第一行会标明渠道和发送者。请只把自己的账号加进白名单。",
  ],
  channelLanguage: ["Language", "语言"],
  channelLanguageHint: [
    "What eta says to this bot's senders on its own (task prompts, replies to commands, the command menu) is in this language. What people and agents write is not translated. The menu changes the next time the channel connects.",
    "eta 自己对这个 bot 的发送者说的话（任务提示、命令回复、命令菜单）使用这个语言。人和 agent 写的内容不翻译。命令菜单在渠道下次连接时更新。",
  ],
  channelLanguageZh: ["中文", "中文"],
  channelLanguageEn: ["English", "English"],
  channelPlatformTelegram: ["Telegram", "Telegram"],
  channelPlatformWeixin: ["WeChat", "微信"],
  channelNamePlaceholderWeixin: ["For example: My WeChat", "例如：我的微信"],
  channelTokenHintWeixin: [
    "Scan the QR code above, or paste a bot token you already have. It is sealed on the host and never shown again.",
    "扫描上方二维码，或粘贴你已有的 bot token。它在 host 上加密保存，之后不再显示。",
  ],
  channelSendersHintWeixin: [
    "Only direct messages from these WeChat user ids (they end in @im.wechat) are read. Scanning the QR code fills in your own id.",
    "只读取这些微信用户 id（以 @im.wechat 结尾）的私聊。扫码连接会自动填入你自己的 id。",
  ],
  channelSenderPlaceholderWeixin: [
    "WeChat user id, for example abc123@im.wechat",
    "微信用户 id，例如 abc123@im.wechat",
  ],
  channelSenderInvalidWeixin: [
    "A WeChat user id ends in @im.wechat.",
    "微信用户 id 以 @im.wechat 结尾。",
  ],
  channelPlatformFeishu: ["Feishu", "飞书"],
  channelPlatformKook: ["KOOK", "KOOK"],
  channelPlatformQQ: ["QQ Bot", "QQ 官方机器人"],
  channelPlatformWeCom: ["WeCom AI Bot", "企业微信智能机器人"],
  channelPlatformDingTalk: ["DingTalk", "钉钉"],
  channelNamePlaceholderDingTalk: ["My DingTalk bot", "我的 钉钉 机器人"],
  channelTokenHintDingTalk: [
    "Enterprise app bot with Stream enabled. Enter AppKey and CorpId separated by a colon.",
    "企业内部应用机器人需开启 Stream。用英文冒号连接 AppKey 和 CorpId。",
  ],
  channelSendersHintDingTalk: [
    "Member staff ID in the same organization.",
    "同一组织的员工 Staff ID。",
  ],
  channelSenderPlaceholderDingTalk: ["staffId", "staffId"],
  channelSenderInvalidDingTalk: [
    "Member staff ID in the same organization.",
    "同一组织的员工 Staff ID。",
  ],
  channelPlatformMatrix: ["Matrix", "Matrix"],
  channelNamePlaceholderMatrix: ["My Matrix bot", "我的 Matrix 机器人"],
  channelTokenHintMatrix: [
    "Use @bot:host and a user access token. Only unencrypted, invite-only rooms marked as direct are supported.",
    "填写 @bot:域名 和用户访问令牌。仅支持标记为私聊、邀请制的非加密房间，不支持端到端加密。",
  ],
  channelSendersHintMatrix: [
    "Enter a full Matrix user ID.",
    "填写完整 Matrix 用户 ID。",
  ],
  channelSenderPlaceholderMatrix: ["@alice:example.org", "@alice:example.org"],
  channelSenderInvalidMatrix: [
    "Enter a full Matrix user ID.",
    "填写完整 Matrix 用户 ID。",
  ],
  channelPlatformLine: ["LINE", "LINE"],
  channelNamePlaceholderLine: ["My LINE bot", "我的 LINE 机器人"],
  channelTokenHintLine: [
    "Enable Messaging API push and forward only /im/line/<Bot user ID> over HTTPS to ETA_CHANNEL_CALLBACK_PORT.",
    "开启 Messaging API 推送，仅将 HTTPS 路径 /im/line/<机器人用户 ID> 转发到 ETA_CHANNEL_CALLBACK_PORT。",
  ],
  channelSendersHintLine: [
    "Use a LINE user ID starting with U and 32 hexadecimal digits. Outgoing files stay in Eta.",
    "填写以 U 开头、后接 32 位十六进制数字的用户 ID。发出的文件保留在 Eta 中。",
  ],
  channelSenderPlaceholderLine: [
    "U0123456789abcdef0123456789abcdef",
    "U0123456789abcdef0123456789abcdef",
  ],
  channelSenderInvalidLine: [
    "Use a LINE user ID starting with U and 32 hexadecimal digits.",
    "填写以 U 开头、后接 32 位十六进制数字的用户 ID。",
  ],
  channelPlatformWhatsApp: ["WhatsApp Business", "WhatsApp Business"],
  channelNamePlaceholderWhatsApp: [
    "My WhatsApp Business bot",
    "我的 WhatsApp Business 机器人",
  ],
  channelTokenHintWhatsApp: [
    "Cloud API only. Forward only /im/whatsapp/<WABA ID:Phone Number ID> over HTTPS to ETA_CHANNEL_CALLBACK_PORT. Replies expire after 24 hours.",
    "仅 Cloud API。仅将 HTTPS 路径 /im/whatsapp/<WABA ID:号码 ID> 转发到 ETA_CHANNEL_CALLBACK_PORT。回复限 24 小时内。",
  ],
  channelSendersHintWhatsApp: [
    "Enter the numeric WhatsApp ID with country code.",
    "填写含国家代码的纯数字 WhatsApp ID。",
  ],
  channelSenderPlaceholderWhatsApp: ["15551234567", "15551234567"],
  channelSenderInvalidWhatsApp: [
    "Enter the numeric WhatsApp ID with country code.",
    "填写含国家代码的纯数字 WhatsApp ID。",
  ],
  channelPlatformTeams: ["Microsoft Teams", "Microsoft Teams"],
  channelNamePlaceholderTeams: [
    "My Microsoft Teams bot",
    "我的 Microsoft Teams 机器人",
  ],
  channelTokenHintTeams: [
    "Single tenant personal bot. Forward only /im/teams/<app ID:tenant ID> over HTTPS to ETA_CHANNEL_CALLBACK_PORT. Use lowercase IDs. The client secret is for chat only. For files, configure a federated credential on the same bot and set AZURE_CLIENT_ID, AZURE_TENANT_ID and AZURE_FEDERATED_TOKEN_FILE on the host.",
    "使用单租户个人机器人。仅将 HTTPS 路径 /im/teams/<应用 ID:租户 ID> 转发到 ETA_CHANNEL_CALLBACK_PORT。ID 使用小写。客户端密钥仅供聊天。文件收发需在同一机器人上配置联合身份凭据，并在宿主设置 AZURE_CLIENT_ID、AZURE_TENANT_ID 和 AZURE_FEDERATED_TOKEN_FILE。",
  ],
  channelSendersHintTeams: [
    "Use the Teams sender ID starting with 29:. Enable supportsFiles. Uploads require consent. Add File.ReadWriteSelected.User starting January 15, 2027. Publish by March 1, 2027, when the signed URL fallback ends.",
    "填写以 29: 开头的 Teams 发送者 ID。开启 supportsFiles。上传需要私聊同意。自 2027 年 1 月 15 日起可添加 File.ReadWriteSelected.User 权限，须在 2027 年 3 月 1 日前发布。届时停止使用临时签名链接回退。",
  ],
  channelSenderPlaceholderTeams: ["29:…", "29:…"],
  channelSenderInvalidTeams: [
    "Use the Teams sender ID starting with 29:.",
    "填写以 29: 开头的 Teams 发送者 ID。",
  ],
  channelCallbackTokens: [
    "Enter all credentials together without spaces or colons.",
    "请同时填写全部凭据，各项不能包含空格或冒号。",
  ],
  channelPlatformSlack: ["Slack", "Slack"],
  channelNamePlaceholderQQ: ["My QQ bot", "我的 QQ 机器人"],
  channelNamePlaceholderWeCom: ["My WeCom bot", "我的企业微信机器人"],
  channelNamePlaceholderSlack: ["My Slack bot", "我的 Slack 机器人"],
  channelTokenHintQQ: [
    "Enable C2C_MESSAGE_CREATE and INTERACTION_CREATE over WebSocket. Passive replies share a four-message limit per hour per incoming message, including typing.",
    "开启 WebSocket 并订阅 C2C_MESSAGE_CREATE 和 INTERACTION_CREATE。每条单聊消息在一小时内最多被动回复 4 次，含输入提示。",
  ],
  channelTokenHintWeCom: [
    "Use the Bot ID and Secret for long connection mode in the WeCom AI bot settings.",
    "在企业微信智能机器人设置中选择长连接模式，填写 Bot ID 和 Secret。",
  ],
  channelTokenHintSlack: [
    "Enable Socket Mode and message.im. Grant connections:write to the app and im:history, users:read and chat:write to the bot. Add files:read and files:write for files. Enable Interactivity for buttons.",
    "启用 Socket Mode 并订阅 message.im。应用需要 connections:write，机器人需要 im:history、users:read 和 chat:write。收发文件需要 files:read 和 files:write。按钮需要开启 Interactivity。",
  ],
  channelSlackTokens: [
    "Enter both an App Token (xapp-) and a Bot Token (xoxb-).",
    "请同时填写 App Token（xapp-）和 Bot Token（xoxb-）。",
  ],
  channelSlackSaved: [
    "Leave all credential fields blank to keep the saved values. Replace all fields together.",
    "全部凭据留空即可保留原值。更新时请同时填写全部凭据。",
  ],
  channelSendersHintQQ: [
    "Use the user_openid from the bot's C2C event. Use /menu for quick actions. Direct uploads are limited to 5 MB.",
    "填写该机器人的单聊事件中的 user_openid。输入 /menu 查看快捷操作。直接上传文件上限为 5 MB。",
  ],
  channelSendersHintWeCom: [
    "Use the member userid from the private message. Text, transcribed voice, images, files and cards are supported.",
    "填写单聊消息中的成员 userid。可接收文字、语音转写、图片和文件。输入 /menu 查看快捷操作。",
  ],
  channelSendersHintSlack: [
    "Copy the member ID from the Slack profile. Type !help in a DM when Slack handles /help itself.",
    "在 Slack 个人资料中复制成员 ID。在私聊中输入 !help，避免 Slack 拦截 /help。",
  ],
  channelSenderPlaceholderQQ: ["QQ user_openid", "QQ 用户 OpenID"],
  channelSenderPlaceholderWeCom: ["WeCom userid", "企业微信成员 userid"],
  channelSenderPlaceholderSlack: ["Slack member ID", "Slack 成员 ID"],
  channelSenderInvalidQQ: [
    "Enter a valid QQ user_openid.",
    "请填写有效的 QQ 用户 OpenID。",
  ],
  channelSenderInvalidWeCom: [
    "Enter a valid WeCom userid.",
    "请填写有效的企业微信成员 userid。",
  ],
  channelSenderInvalidSlack: [
    "A Slack member ID starts with U or W.",
    "Slack 成员 ID 以 U 或 W 开头。",
  ],
  channelInvalidAccount: [
    "Enter a valid bot ID or App ID.",
    "请填写有效的机器人 ID 或 App ID。",
  ],
  channelNamePlaceholderFeishu: ["My Feishu bot", "我的飞书机器人"],
  channelNamePlaceholderKook: ["My KOOK bot", "我的 KOOK 机器人"],
  channelTokenHintFeishu: [
    "Enable the bot and subscribe to im.message.receive_v1 over a long connection. Grant direct message read and bot send permissions.",
    "开启机器人能力，以长连接订阅 im.message.receive_v1，授予读取单聊和以机器人身份发消息权限。",
  ],
  channelTokenHintKook: [
    "Use the bot token and numeric bot ID from the KOOK developer center. Select WebSocket mode and allow direct messages.",
    "在 KOOK 开发者中心获取机器人令牌和数字 ID，选择 WebSocket 模式并允许私信。",
  ],
  channelSendersHintFeishu: [
    "Use the sender’s Open ID for this app. Grant im:resource for media. Subscribe to card.action.trigger for buttons.",
    "填写发送者在本应用的 Open ID。收发文件请授予 im:resource，按钮请订阅 card.action.trigger。",
  ],
  channelSendersHintKook: [
    "Use the numeric KOOK user ID. Use /menu in a private chat for quick actions.",
    "填写 KOOK 数字用户 ID。在私聊里输入 /menu 查看快捷操作。",
  ],
  channelSenderPlaceholderFeishu: ["Open ID (ou_…)", "Open ID（ou_…）"],
  channelSenderPlaceholderKook: ["KOOK user ID", "KOOK 用户 ID"],
  channelSenderInvalidFeishu: [
    "A Feishu Open ID starts with ou_.",
    "飞书 Open ID 以 ou_ 开头。",
  ],
  channelSenderInvalidKook: [
    "A KOOK user ID contains only digits.",
    "KOOK 用户 ID 只能包含数字。",
  ],
  channelMissingFields: [
    "Enter a channel name and bot credentials.",
    "请填写渠道名称和机器人凭据。",
  ],
  channelPlatformDiscord: ["Discord", "Discord"],
  channelNamePlaceholderDiscord: [
    "For example: My Discord",
    "例如：我的 Discord",
  ],
  channelTokenHintDiscord: [
    "From the Bot page of your application in the Discord Developer Portal (Reset Token). No privileged intent needs switching on unless you turn on server channels. It is sealed on the host and never shown again.",
    "在 Discord 开发者门户里你的应用的 Bot 页获得（Reset Token）。不开启服务器频道就不需要开启任何特权 intent。它在 host 上加密保存，之后不再显示。",
  ],
  channelSendersHintDiscord: [
    "Only direct messages from these Discord user ids are read. To find your id, turn on Developer Mode (Settings, Advanced), then right-click your profile and choose Copy User ID. The bot must be in a server you are in before you can message it.",
    "只读取这些 Discord 用户 id 的私信。查自己的 id：在设置的高级里打开开发者模式，再右键自己的头像，选复制用户 ID。bot 需要先加入你所在的服务器，你才能给它发私信。",
  ],
  channelSenderPlaceholderDiscord: [
    "Discord user id, for example 123456789012345678",
    "Discord 用户 id，例如 123456789012345678",
  ],
  channelSenderInvalidDiscord: [
    "A Discord user id is a number of 17 to 20 digits.",
    "Discord 用户 id 是 17 到 20 位数字。",
  ],
  channelBaseUrl: ["Gateway address", "网关地址"],
  channelBaseUrlHint: [
    "The WeChat gateway the token was issued for. Keep the default unless your token came with another address. It must be https and under weixin.qq.com.",
    "这个 token 对应的微信网关地址。除非 token 附带了其他地址，否则保持默认。必须是 https，且在 weixin.qq.com 下。",
  ],
  channelScanTitle: ["WeChat login", "微信登录"],
  channelScanHint: [
    "Scan with WeChat on your phone and confirm there. The token and your id are filled in below; you still save the channel yourself.",
    "用手机微信扫码并在手机上确认。token 和你的 id 会填入下方，渠道仍需你自己保存。",
  ],
  channelScanStart: ["Scan to connect", "扫码连接"],
  channelScanRetry: ["Try again", "重试"],
  channelScanCancel: ["Cancel scan", "取消扫码"],
  channelScanStarting: ["Getting a QR code…", "正在获取二维码…"],
  channelScanQr: ["WeChat login QR code", "微信登录二维码"],
  channelScanWait: ["Waiting for you to scan the QR code", "等待扫码"],
  channelScanScanned: [
    "Scanned. Confirm on your phone.",
    "已扫码，请在手机上确认。",
  ],
  channelScanVerify: [
    "WeChat asks for a verification code. Enter the number shown on your phone.",
    "微信要求输入验证码。请输入手机上显示的数字。",
  ],
  channelScanCode: ["Verification code", "验证码"],
  channelScanCodeSend: ["Submit code", "提交验证码"],
  channelScanWrongCode: [
    "That code was not accepted. Try again.",
    "验证码不对，请重试。",
  ],
  channelScanRenewedExpired: [
    "The QR code expired. Scan the new one.",
    "二维码已过期，请扫描新的二维码。",
  ],
  channelScanRenewedBlocked: [
    "Too many wrong codes. Scan the new QR code.",
    "验证码错误次数过多，请扫描新的二维码。",
  ],
  channelScanDone: [
    "Connected. The token and gateway address are filled in below.",
    "已连接。token 和网关地址已填入下方。",
  ],
  channelScanBinded: [
    "This WeChat account is already bound, so no new token was issued. If you still have the earlier token, paste it below.",
    "该微信已绑定过，没有拿到新的 token。如果还留着之前的 token，请粘贴到下方。",
  ],
  channelScanExpired: [
    "The QR code expired too many times.",
    "二维码多次过期。",
  ],
  channelScanBlocked: [
    "Too many wrong verification codes.",
    "验证码错误次数过多。",
  ],
  channelScanTimeout: [
    "The scan took longer than 8 minutes.",
    "扫码超过 8 分钟。",
  ],
  channelScanHostRejected: [
    "WeChat gave a gateway address that is not under weixin.qq.com. It was not used.",
    "微信返回的网关地址不在 weixin.qq.com 下，已拒绝使用。",
  ],
  channelScanIncomplete: [
    "WeChat confirmed the login but gave no token.",
    "微信确认了登录，但没有给出 token。",
  ],
  channelMirror: [
    "Send this conversation to the allowed senders",
    "把这个对话的内容发给白名单账号",
  ],
  channelMirrorHint: [
    "Also sends the conversation's agent replies, agent files, Captain posts and your messages to every allowed sender, plus messages from other channels. A channel never gets its own messages back. Only new content is sent.",
    "开启后，对话里 agent 的回复和文件、Captain 的发言、你的消息和其他渠道的消息，都会发给白名单里的每个账号。渠道自己的消息不会发回给它。只发送开启之后的内容。",
  ],
  channelGuilds: ["Answer in server channels", "在服务器频道里回答"],
  channelGuildsHint: [
    "Also answers when an allowed sender @-mentions the bot in a server channel. Turn on Message Content Intent for the bot in the Discord Developer Portal first: without it Discord disconnects the bot, direct messages included. The reply goes to the channel and everyone there sees it, so use this only in a private server.",
    "允许名单里的人在服务器频道里 @ 机器人时，机器人也会回答。需要先在 Discord 开发者后台为机器人打开 Message Content Intent，否则 Discord 会断开机器人的连接，私信也一并不能用。回复会发在频道里，频道里所有人都看得到，只建议用在私人服务器。",
  ],
  channelGuildsPlugin: ["Answer in group chats", "在群聊里回答"],
  channelGuildsHintPlugin: [
    "Replies in a group chat are visible to everyone there, not just the allowed sender.",
    "群聊中的回复对群内所有人可见，不仅限于白名单发送者。",
  ],
  channelEnableNow: ["Enable now", "立即启用"],
  channelEnableNeedsSenders: [
    "Add at least one allowed sender first. The host does not enable a channel that listens to nobody.",
    "先添加至少一个发送者。白名单为空时 host 不会启用渠道。",
  ],
  channelCreate: ["Add channel", "添加渠道"],
  channelDeleteTitle: ["Delete {{name}}?", "删除 {{name}}？"],
  channelDeleteBody: [
    "This only unbinds the channel. It does not delete or archive the group it is bound to, and it does not affect Captain's conversation.",
    "只解除绑定，不会删除或归档它绑定的群，也不会影响 Captain 主对话。",
  ],
  channelDeleteConfirm: ["Delete channel", "删除渠道"],
} as const;
