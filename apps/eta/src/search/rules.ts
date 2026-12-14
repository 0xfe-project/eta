import { IN_FLIGHT } from "../conversations/timeline";

export const FORMAT = 1;

export const IN_FLIGHT_SQL = IN_FLIGHT.map((status) => `'${status}'`).join(
  ", ",
);

export const GROUP_KIND = "group";

export const UNARCHIVED = 0;
export const ARCHIVED = 1;

export const PENDING = 0;
export const UNINDEXED = 1;
export const INDEXED = 2;

export const BATCH_ROWS = 200;
export const CANDIDATE_BATCH = 200;
export const BUDGET_MS = 25;

export const MAX_QUERY_UNITS = 200;
export const DEFAULT_LIMIT = 30;
export const MIN_LIMIT = 1;
export const MAX_LIMIT = 100;

export const SNIPPET_BEFORE = 30;
export const SNIPPET_LENGTH = 120;

export const HAN_RANGES = [
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff],
] as const;
export const HAN_RUN = 2;
export const PLAIN_RUN = 3;
export const HEX_DIGITS = "0123456789abcdef";
export const TOKEN_BYTES_LIMIT = 19;
