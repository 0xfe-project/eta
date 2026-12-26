import process from "node:process";
import { vi } from "vitest";

export function fakeTty(columns = 80, rows = 24) {
  let written = "";
  const rawAt: number[] = [];
  const readers = new Set<(data: string) => void>();
  vi.spyOn(process.stdout, "write").mockImplementation((data) => {
    written += String(data);
    return true;
  });
  const stdin = process.stdin;
  vi.spyOn(stdin, "on").mockImplementation((event, listener) => {
    if (String(event) === "data") readers.add(listener);
    return stdin;
  });
  vi.spyOn(stdin, "removeListener").mockImplementation((event, listener) => {
    if (String(event) === "data")
      readers.delete(listener as (data: string) => void);
    return stdin;
  });
  vi.spyOn(stdin, "resume").mockImplementation(() => stdin);
  vi.spyOn(stdin, "pause").mockImplementation(() => stdin);
  vi.spyOn(stdin, "setEncoding").mockImplementation(() => stdin);
  const restores = [
    define(stdin, "setRawMode", (raw: boolean) => {
      if (raw) rawAt.push(written.length);
      return stdin;
    }),
    define(process.stdout, "columns", columns),
    define(process.stdout, "rows", rows),
  ];
  return {
    written: () => written,
    writtenPerRaw: () => rawAt.map((at, i) => written.slice(at, rawAt[i + 1])),
    type: (data: string) => {
      for (const read of [...readers]) read(data);
    },
    restore: () => {
      for (const restore of restores) restore();
    },
  };
}

function define(target: object, name: string, value: unknown): () => void {
  const before = Object.getOwnPropertyDescriptor(target, name);
  Object.defineProperty(target, name, { configurable: true, value });
  return () => {
    if (before) Object.defineProperty(target, name, before);
    else Reflect.deleteProperty(target, name);
  };
}
