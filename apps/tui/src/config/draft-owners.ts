import {
  existsSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { stat, utimes } from "node:fs/promises";
import { uptime } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { pause } from "./draft-file";
import { processExists } from "./process-exists";

export interface Machine {
  pid: number;
  bootedAt: () => number;
  runs: (pid: number) => boolean;
}

export const thisMachine: Machine = {
  pid: process.pid,
  bootedAt: () => Date.now() - uptime() * 1_000,
  runs: processExists,
};

export const SUFFIX = ".json";
export const SIGN_OF_LIFE_MS = 60 * 1_000;
export const CLAIMING = ".claim";
export const CLAIM_STALE_MS = 60 * 1_000;
const OWNER_SILENT_MS = 24 * 60 * 60 * 1_000;
const BOOT_SLACK_MS = 60_000;
const CLAIM_ATTEMPTS = 12;
const LONGEST_BACK_OFF_MS = 64;
const OWNED = /^[^.]+\.(\d+)-(\d+)-([0-9a-f]+)(?:-[0-9a-f]+)?\.json$/;
const RELEASED = /^[^.]+\.free-[0-9a-f]+\.json$/;

const living = new Set<string>();

const unique = () => crypto.randomUUID().replaceAll("-", "");

const statOf = (path: string) => {
  try {
    return statSync(path);
  } catch {
    return undefined;
  }
};

const renamed = (from: string, to: string): boolean => {
  try {
    renameSync(from, to);
    return true;
  } catch {
    return false;
  }
};

const removed = (path: string): void => {
  try {
    rmSync(path, { force: true });
  } catch {}
};

const showAccess = (path: string): void => {
  const file = statOf(path);
  if (file === undefined) return;
  try {
    utimesSync(path, new Date(), file.mtime);
  } catch {}
};

export interface Claimed {
  path: string;
  writtenAt: number;
}

export type Refusal =
  | { path: string; why: "busy" }
  | { path: string; why: "failed"; error: unknown };

export interface Claim {
  claimed: Claimed[];
  refused?: Refusal;
}

export interface DraftOwners {
  pathFor: (key: string) => string;
  claim: (key: string) => Claim;
  abandoned: (name: string) => boolean;
  release: (key: string, path: string) => void;
  showLife: (paths: readonly string[]) => void;
  retire: () => void;
}

export function draftOwners(directory: string, machine: Machine): DraftOwners {
  const token = unique();
  const owner = `${machine.pid}-${Date.now()}-${token}`;
  living.add(token);

  const pathFor = (key: string) => join(directory, `${key}.${owner}${SUFFIX}`);

  const abandoned = (name: string): boolean => {
    if (RELEASED.test(name)) return true;
    const found = OWNED.exec(name);
    if (found === null) return false;
    const [, pid, startedAt, holder] = found;
    if (holder === token) return false;
    if (Number(pid) === machine.pid) return !living.has(holder!);
    if (!machine.runs(Number(pid))) return true;
    const file = statOf(join(directory, name));
    if (file === undefined) return false;
    const lastSign = Math.max(file.atimeMs, file.mtimeMs);
    const bootedSince = machine.bootedAt() - BOOT_SLACK_MS;
    if (Number(startedAt) < bootedSince && lastSign < bootedSince) return true;
    return Date.now() - lastSign > OWNER_SILENT_MS;
  };

  const namesFor = (key: string): string[] => {
    try {
      return readdirSync(directory).filter((name) =>
        name.startsWith(`${key}.`),
      );
    } catch {
      return [];
    }
  };

  const isOwn = (name: string) => OWNED.exec(name)?.[3] === token;

  const leftBehind = (name: string): boolean => {
    const written = statOf(join(directory, name))?.mtimeMs;
    if (written !== undefined && Date.now() - written > CLAIM_STALE_MS)
      return true;
    return abandoned(name.slice(0, -CLAIMING.length) + SUFFIX);
  };

  const contested = (key: string, marker: string): boolean =>
    namesFor(key).some((name) => {
      if (!name.endsWith(CLAIMING) || join(directory, name) === marker)
        return false;
      if (!leftBehind(name)) return true;
      removed(join(directory, name));
      return false;
    });

  const alone = (key: string, path: string, take: () => Claim): Claim => {
    const marker = join(directory, `${key}.${owner}${CLAIMING}`);
    let refused: Refusal = { path, why: "busy" };
    for (let attempt = 0; attempt < CLAIM_ATTEMPTS; attempt++) {
      try {
        writeFileSync(marker, "");
        if (!contested(key, marker)) return take();
        refused = { path, why: "busy" };
      } catch (error) {
        refused = { path, why: "failed", error };
      } finally {
        removed(marker);
      }
      pause(Math.random() * Math.min(2 ** attempt, LONGEST_BACK_OFF_MS));
    }
    return { claimed: [], refused };
  };

  const take = (key: string, names: readonly string[]): Claim => {
    const result: Claim = { claimed: [] };
    for (const name of names) {
      const source = join(directory, name);
      let path = source;
      if (!isOwn(name)) {
        path = join(directory, `${key}.${owner}-${unique()}${SUFFIX}`);
        try {
          renameSync(source, path);
        } catch (error) {
          if (existsSync(source))
            result.refused = { path: source, why: "failed", error };
          continue;
        }
        showAccess(path);
      }
      const writtenAt = statOf(path)?.mtimeMs;
      if (writtenAt !== undefined) result.claimed.push({ path, writtenAt });
    }
    return result;
  };

  const claim = (key: string): Claim => {
    const claimable = () =>
      namesFor(key).filter(
        (name) =>
          name.endsWith(SUFFIX) &&
          join(directory, name) !== pathFor(key) &&
          (isOwn(name) || abandoned(name)),
      );
    const [first] = claimable();
    if (first === undefined) return { claimed: [] };
    const result = alone(key, join(directory, first), () =>
      take(key, claimable()),
    );
    return claimable().length === 0 ? { claimed: result.claimed } : result;
  };

  return {
    pathFor,
    claim,
    abandoned,
    release: (key, path) => {
      renamed(path, join(directory, `${key}.free-${unique()}${SUFFIX}`));
    },
    showLife: (paths) => {
      const now = new Date();
      for (const path of paths)
        stat(path)
          .then(({ mtime }) => utimes(path, now, mtime))
          .catch(() => undefined);
    },
    retire: () => {
      living.delete(token);
    },
  };
}
