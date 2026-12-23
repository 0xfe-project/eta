import type { DraftFs } from "../../src/config/draft-file";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { draftFs } from "../../src/config/draft-file";

export const eagerDraftFs: DraftFs = {
  ...draftFs,
  mkdir: async (directory) => {
    mkdirSync(directory, { recursive: true });
  },
  writeFile: async (file, text) => writeFileSync(file, text),
  rename: async (from, to) => renameSync(from, to),
  rm: async (file) => rmSync(file, { force: true }),
};
