import { defineMessages } from "../../i18n/messages";

export const webMessages = defineMessages({
  en: {
    title: "Web page",
    footer: "Esc to close",
    notShown: "/web: {text}",
    unknownPage: "Unknown page {name}. Pages: {pages}",
    notConnected: "Not connected to a host",
    opened: "Opened {url} in your browser",
    openedHere: "Opened in your browser:",
    ssh: "This terminal is reached over SSH, so no browser was opened. Open this address yourself:",
    noDisplay:
      "There is no graphical session here (no DISPLAY), so no browser was opened. Open this address yourself:",
    failed: "The browser could not be opened. Open this address yourself:",
    unreachable:
      "The host does not answer, so nothing was opened. The address is:",
    missingPage:
      "This host serves no web page, so nothing was opened. A host run from source needs --web-dir with a built web client; released eta-host builds carry one.",
    copied: "The address was sent to the clipboard, if the terminal allows it.",
    forward:
      "{host} is the computer this terminal runs on: forward the port to reach it, e.g. ssh -L {port}:127.0.0.1:{port}.",
    token:
      "If the page asks for an access token, it is in the access-token file in the host's data directory (~/.eta by default) on the host's computer.",
  },
  zh: {
    title: "网页版",
    footer: "Esc 关闭",
    notShown: "/web：{text}",
    unknownPage: "不认识页面 {name}。可用页面：{pages}",
    notConnected: "还没有连上 host",
    opened: "已在浏览器打开 {url}",
    openedHere: "已在浏览器打开：",
    ssh: "这个终端是经 SSH 连进来的，没有打开浏览器。请自己打开这个地址：",
    noDisplay:
      "这里没有图形界面（没有 DISPLAY），没有打开浏览器。请自己打开这个地址：",
    failed: "浏览器打不开。请自己打开这个地址：",
    unreachable: "host 没有回应，什么都没打开。地址是：",
    missingPage:
      "这个 host 不提供网页，什么都没打开。从源码运行的 host 要用 --web-dir 指向构建好的网页；发布版 eta-host 自带网页。",
    copied: "地址已送进剪贴板（终端允许的话）。",
    forward:
      "{host} 指的是运行这个终端的电脑。要访问它，请转发端口，例如 ssh -L {port}:127.0.0.1:{port}。",
    token:
      "网页要访问令牌时，令牌在 host 所在电脑上、host 数据目录（默认 ~/.eta）的 access-token 文件里。",
  },
});
