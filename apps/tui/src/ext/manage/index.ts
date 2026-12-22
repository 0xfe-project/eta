import type { Extension } from "../../extensions/types";
import { manageCommands } from "./commands";
import { manageMessages } from "./messages";

const FOLLOWED = ["agents", "projects"];

const extension: Extension = {
  id: "manage",
  messages: manageMessages,
  commands: manageCommands,
  activate: (ctx) => {
    const releases = FOLLOWED.map((target) => ctx.wire.subscribe(target));
    return () => {
      for (const release of releases) release();
    };
  },
};

export default extension;
