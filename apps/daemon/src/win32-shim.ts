/**
 * Where the Windows error-code shim is (`windows-api.ts`): `apps/daemon/native/last-error-x64.dll`,
 * built from `last-error.c` beside it by `scripts/build-win32-shim.ts` and committed. A packed
 * host or daemon carries it as an asset under the same name beside its `main.js`, which Xmas.JS
 * unpacks to `~/.xmas/apps/<hash>/`; run from source it is the checkout's.
 */
import { join } from "node:path";

/** Its name inside an executable, relative to `main.js`, and inside `apps/daemon`. */
export const WIN32_SHIM = "native/last-error-x64.dll";

/** The checkout's copy, which a build packs. */
export const win32ShimFile = (): string =>
  join(import.meta.dirname, "..", WIN32_SHIM);

/** Where to look for it: beside a packed `main.js`, then in the checkout. */
export const win32ShimPaths = (here: string): string[] => [
  join(here, WIN32_SHIM),
  join(here, "..", WIN32_SHIM),
];
