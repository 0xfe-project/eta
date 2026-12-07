/**
 * Runtime-agnostic SQLite loader for upgrade-e2e scripts that run under Bun in CI
 * (`host-upgrade-e2e.yml`, `upgrade-cross.yml`) and are also imported by Xmas.JS tests.
 */
import type { Database as SqliteDatabase } from "xmas:sqlite";

const isBun = typeof (globalThis as { Bun?: unknown }).Bun === "object";
const sqliteSpecifier = isBun ? ["bun", "sqlite"].join(":") : "xmas:sqlite";
const { Database: RuntimeDatabase } = (await import(sqliteSpecifier)) as {
  Database: typeof SqliteDatabase;
};

export type Database = SqliteDatabase;
export const Database: typeof SqliteDatabase = RuntimeDatabase;
