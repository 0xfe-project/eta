import type { Extension } from "../../extensions/types";
import process from "node:process";
import { copyToClipboard } from "../../ui/clipboard";
import { launchBrowser } from "./browser";
import { webCommand } from "./command";
import { webMessages } from "./messages";
import { probeWebPage } from "./probe";

const extension: Extension = {
  id: "web",
  messages: webMessages,
  commands: [
    webCommand({
      env: process.env,
      platform: process.platform,
      probe: probeWebPage,
      launch: launchBrowser,
      copy: copyToClipboard,
    }),
  ],
};

export default extension;
