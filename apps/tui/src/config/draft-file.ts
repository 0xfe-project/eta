import { existsSync, readFileSync, rmSync } from "node:fs";
import { rename, rm } from "node:fs/promises";
import { dirname } from "node:path";
import process from "node:process";
import {
  makePrivateDirectory,
  temporaryBeside,
  writeFileAtomicallySync,
  writePrivateFile,
} from "./write-file";

export interface DraftFs {
  mkdir: (directory: string) => Promise<void>;
  writeFile: (file: string, text: string) => Promise<void>;
  rename: (from: string, to: string) => Promise<void>;
  rm: (file: string) => Promise<void>;
  replaceNow: (file: string, text: string) => void;
  removeNow: (file: string) => void;
  now: () => number;
  pause: (ms: number) => void;
}

const sleeper = new Int32Array(new SharedArrayBuffer(4));

export const pause = (ms: number): void => {
  Atomics.wait(sleeper, 0, 0, ms);
};

export const draftFs: DraftFs = {
  mkdir: makePrivateDirectory,
  writeFile: writePrivateFile,
  rename: (from, to) => rename(from, to),
  rm: (file) => rm(file, { force: true }),
  replaceNow: writeFileAtomicallySync,
  removeNow: (file) => rmSync(file, { force: true }),
  now: () => Number(process.hrtime.bigint() / 1_000_000n),
  pause,
};

const PAUSE_MS = 1;
const ASYNC_RETRIES = 40;
const ASYNC_RETRY_MS = 5;
const BUSY_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);
const MISSING_CODES = new Set(["ENOENT", "ENOTDIR"]);

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code ?? "";

const later = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

const missingAsNothing = (error: unknown): undefined => {
  if (!MISSING_CODES.has(codeOf(error))) throw error;
  return undefined;
};

type Step =
  | { step: "preparing" }
  | { step: "renaming"; temporary: string }
  | { step: "removing" };

type Going = Step & { outlasted?: boolean };

export type Saved = "saved" | "superseded" | "outlasted";

export class DraftFile {
  private known: string | null | undefined;
  private going: Going | undefined;
  readonly path: string;
  private readonly fs: DraftFs;

  constructor(path: string, fs: DraftFs) {
    this.path = path;
    this.fs = fs;
  }

  get exists(): boolean {
    return this.known !== undefined;
  }

  get vanished(): boolean {
    return typeof this.known === "string" && !existsSync(this.path);
  }

  needs(contents: string | undefined): boolean {
    if (this.vanished) this.known = undefined;
    const changing =
      this.going !== undefined && this.going.step !== "preparing";
    return changing || contents !== this.known;
  }

  read(): string | undefined {
    try {
      return readFileSync(this.path, "utf8");
    } catch (error) {
      return missingAsNothing(error);
    }
  }

  adopt(contents: string | undefined): void {
    this.known = contents;
  }

  cancel(): void {
    this.going = undefined;
  }

  async save(contents: string | undefined): Promise<Saved> {
    const going: Going = { step: "preparing" };
    this.going = going;
    try {
      if (contents === undefined) await this.remove(going);
      else await this.replace(going, contents);
    } catch (error) {
      if (this.going === going) {
        this.going = undefined;
        throw error;
      }
    }
    if (this.going !== going) {
      if (!going.outlasted) return "superseded";
      this.known = null;
      return "outlasted";
    }
    this.going = undefined;
    this.known = contents;
    return "saved";
  }

  saveNow(contents: string | undefined, deadline: number): void {
    const interrupted = this.going;
    this.going = undefined;
    if (interrupted) this.settle(interrupted, deadline);
    this.retrying(deadline, () => {
      if (contents === undefined) this.fs.removeNow(this.path);
      else this.fs.replaceNow(this.path, contents);
    });
    this.known = contents;
  }

  private settle(going: Going, deadline: number): void {
    if (going.step === "renaming")
      going.outlasted = !this.waitUntilGone(going.temporary, deadline, () => {
        try {
          rmSync(going.temporary, { force: true });
        } catch {}
      });
    if (going.step === "removing")
      going.outlasted = !this.waitUntilGone(this.path, deadline);
  }
  private waitUntilGone(
    file: string,
    deadline: number,
    remove?: () => void,
  ): boolean {
    for (;;) {
      remove?.();
      if (!existsSync(file)) return true;
      if (this.fs.now() >= deadline) return false;
      this.fs.pause(PAUSE_MS);
    }
  }

  private retrying(deadline: number, run: () => void): void {
    for (;;) {
      try {
        run();
        return;
      } catch (error) {
        if (!BUSY_CODES.has(codeOf(error)) || this.fs.now() >= deadline)
          throw error;
        this.fs.pause(PAUSE_MS);
      }
    }
  }

  private async retryingLater(
    going: Going,
    step: Step,
    run: () => Promise<unknown>,
  ): Promise<void> {
    for (let attempt = 0; this.going === going; attempt++) {
      Object.assign(going, step);
      try {
        await run();
        return;
      } catch (error) {
        if (this.going === going) going.step = "preparing";
        if (!BUSY_CODES.has(codeOf(error)) || attempt >= ASYNC_RETRIES)
          throw error;
        await later(ASYNC_RETRY_MS);
      }
    }
  }

  private async replace(going: Going, contents: string): Promise<void> {
    const temporary = temporaryBeside(this.path);
    let renamed = false;
    try {
      await this.fs.mkdir(dirname(this.path));
      await this.fs.writeFile(temporary, contents);
      await this.retryingLater(
        going,
        { step: "renaming", temporary },
        async () => {
          await this.fs.rename(temporary, this.path);
          renamed = true;
        },
      );
    } finally {
      if (!renamed) await this.fs.rm(temporary).catch(() => undefined);
    }
  }

  private async remove(going: Going): Promise<void> {
    await this.retryingLater(going, { step: "removing" }, () =>
      this.fs.rm(this.path),
    );
  }
}
