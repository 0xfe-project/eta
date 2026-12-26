import type { DraftStore } from "../../src/config/drafts";

export const noDrafts: DraftStore = {
  open: () => ({
    saved: undefined,
    changed: () => {},
    sending: () => {},
  }),
  flush: () => {},
  close: () => new Set(),
  onProblem: () => () => {},
};
