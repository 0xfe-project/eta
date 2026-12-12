import type { ChannelConfigField } from "@eta/client-contracts";
import type {
  ChannelAdapterRegistration,
  ChannelPluginSession,
} from "@eta/plugin-sdk";
import type { ChannelAdapter } from "./adapter";
import { Buffer } from "node:buffer";
import {
  ChannelAuthError,
  ChannelConflictError,
  ChannelFileUnavailableError,
  ChannelRouteDeniedError,
  ChannelSenderNotReachableError,
} from "./adapter";

/** Built-ins keep their single token. A plugin's entire declared configuration occupies that same sealed slot. */
export type RegisteredAdapter =
  | (ChannelAdapter & { fields?: never })
  | (Omit<ChannelAdapter, "parseToken" | "open"> & {
      fields: readonly ChannelConfigField[];
      open: (
        input: Parameters<ChannelAdapter["open"]>[0],
      ) => Promise<ChannelPluginSession>;
    });

const MAX_CONFIG_BYTES = 64 * 1024;
const safeKey = (key: string) =>
  !(key in Object.prototype) && key !== "prototype";
const oneLine = (value: unknown): value is string =>
  typeof value === "string" &&
  value.trim() !== "" &&
  value.length <= 80 &&
  !/[\p{C}\u2028\u2029]/u.test(value);

function fieldsOf(
  fields: readonly ChannelConfigField[],
): readonly ChannelConfigField[] {
  if (!Array.isArray(fields) || fields.length > 16)
    throw new Error(
      "A channel plugin must declare a list of at most 16 fields",
    );
  const seen = new Set<string>();
  return Object.freeze(
    Array.from(fields, (field: ChannelConfigField) => {
      if (
        !field ||
        typeof field.key !== "string" ||
        !/^[a-z][\w-]{0,63}$/i.test(field.key) ||
        !safeKey(field.key)
      )
        throw new Error("Invalid channel configuration field key");
      if (seen.has(field.key))
        throw new Error("Duplicate channel configuration field key");
      if (
        !oneLine(field.label) ||
        (field.secret !== undefined && typeof field.secret !== "boolean")
      )
        throw new Error("Invalid channel configuration field metadata");
      seen.add(field.key);
      return Object.freeze({
        key: field.key,
        label: field.label.trim(),
        ...(field.secret === undefined ? {} : { secret: field.secret }),
      });
    }),
  );
}

function readSaved(saved: string): Record<string, unknown> {
  if (Buffer.byteLength(saved) > MAX_CONFIG_BYTES)
    throw new ChannelAuthError(
      "The saved channel configuration exceeds 64 KiB",
    );
  try {
    const value: unknown = JSON.parse(saved);
    if (typeof value === "object" && value !== null && !Array.isArray(value))
      return value as Record<string, unknown>;
  } catch {
    // JSON parser messages can include part of the secret document.
  }
  throw new ChannelAuthError(
    "The saved plugin configuration cannot be read; enter it again",
  );
}

/** Only declared, owned string properties cross into a plugin. Retired fields never survive a merge. */
function configuration(
  fields: readonly ChannelConfigField[],
  saved: string | undefined,
  patch?: Readonly<Record<string, string>>,
): Record<string, string> {
  if (patch !== undefined) {
    if (
      patch === null ||
      typeof patch !== "object" ||
      (Object.getPrototypeOf(patch) !== null &&
        Object.getPrototypeOf(patch) !== Object.prototype)
    )
      throw new Error("Channel configuration must be a plain object");
    for (const key of Object.keys(patch)) {
      if (!fields.some((field) => field.key === key))
        throw new Error("Unknown channel configuration field");
      const value = patch[key];
      if (typeof value !== "string")
        throw new TypeError(`Configuration field ${key} must be a string`);
      if (value.length > MAX_CONFIG_BYTES)
        throw new Error("Channel configuration exceeds 64 KiB");
    }
  }
  const previous = saved === undefined ? undefined : readSaved(saved);
  const result: Record<string, string> = Object.create(null);
  for (const { key } of fields) {
    const given =
      patch !== undefined && Object.hasOwn(patch, key) ? patch[key] : undefined;
    const value =
      given !== undefined && given.trim() !== ""
        ? given
        : previous && Object.hasOwn(previous, key)
          ? previous[key]
          : undefined;
    if (typeof value !== "string" || value.trim() === "")
      throw new ChannelAuthError(`Configuration field ${key} is required`);
    result[key] = value;
  }
  return result;
}

export function credential(
  adapter: RegisteredAdapter,
  token: string | undefined,
  config: Readonly<Record<string, string>> | undefined,
  saved?: string,
): string {
  if (adapter.fields === undefined) {
    if (config !== undefined)
      throw new Error("This platform takes a token, not a configuration");
    if (typeof token !== "string" || token.trim() === "")
      throw new Error("This platform needs a token");
    return adapter.parseToken(token);
  }
  if (token !== undefined)
    throw new Error("This platform takes a configuration, not a token");
  const encoded = JSON.stringify(configuration(adapter.fields, saved, config));
  if (Buffer.byteLength(encoded) > MAX_CONFIG_BYTES)
    throw new Error("Channel configuration exceeds 64 KiB");
  return encoded;
}

// A third-party library's error or warning can quote any part of a credential (including an
// encoded or truncated value). Only the category, never the original diagnostic, crosses back.
export function pluginError(error: unknown, operation: string): Error {
  if (typeof error === "object" && error !== null && "name" in error) {
    if (error.name === "ChannelAuthError")
      return new ChannelAuthError(
        "The platform rejected the channel credentials",
      );
    if (error.name === "ChannelConflictError")
      return new ChannelConflictError(
        "Another reader holds this channel account",
      );
    if (error.name === "ChannelFileUnavailableError")
      return new ChannelFileUnavailableError("image not available");
    if (error.name === "ChannelRouteDeniedError")
      return new ChannelRouteDeniedError();
    if (error.name === "ChannelSenderNotReachableError")
      return new ChannelSenderNotReachableError(
        "The sender cannot be reached yet",
      );
  }
  return new Error(`Channel plugin failed: ${operation}`);
}

function guarded<Args extends unknown[], T>(
  owner: object,
  method: (...args: Args) => Promise<T>,
  operation: string,
): (...args: Args) => Promise<T> {
  return async (...args) => {
    try {
      return await method.apply(owner, args);
    } catch (error) {
      throw pluginError(error, operation);
    }
  };
}

function pluginValue<T>(call: () => T): T {
  try {
    return call();
  } catch (error) {
    throw pluginError(error, "invalid adapter response");
  }
}

function safeSession(
  session: ChannelPluginSession,
  warn: (message: string) => void,
): ChannelPluginSession {
  const close =
    typeof session?.close !== "function"
      ? undefined
      : () => {
          try {
            session.close!();
          } catch {
            warn("The channel plugin failed to close its session");
          }
        };
  if (
    !session ||
    session.kind !== "poll" ||
    typeof session.baseline !== "function" ||
    typeof session.poll !== "function" ||
    typeof session.send !== "function"
  ) {
    close?.();
    throw new Error("Invalid channel plugin poll session");
  }
  const safe: ChannelPluginSession = {
    kind: "poll",
    baseline: guarded(
      session,
      session.baseline,
      "establishing the read position",
    ),
    poll: guarded(session, session.poll, "receiving messages"),
    send: guarded(session, session.send, "sending a message"),
  };
  if (session.setCommands)
    safe.setCommands = guarded(
      session,
      session.setCommands,
      "setting commands",
    );
  if (session.answer)
    safe.answer = guarded(session, session.answer, "answering an interaction");
  if (session.clearButtons)
    safe.clearButtons = guarded(
      session,
      session.clearButtons,
      "removing buttons",
    );
  if (session.typing)
    safe.typing = guarded(
      session,
      session.typing,
      "starting the typing indicator",
    );
  if (session.stopTyping)
    safe.stopTyping = guarded(
      session,
      session.stopTyping,
      "stopping the typing indicator",
    );
  if (session.sendFile)
    safe.sendFile = guarded(session, session.sendFile, "sending a file");
  if (session.canReach)
    safe.canReach = (to) => pluginValue(() => session.canReach!(to));
  if (session.webhook)
    safe.webhook = guarded(
      session,
      session.webhook,
      "handling an inbound webhook",
    );
  if (close) safe.close = close;
  return safe;
}

export function pluginAdapter(
  registration: ChannelAdapterRegistration,
): RegisteredAdapter {
  if (registration?.apiVersion !== 1)
    throw new Error("Unsupported channel adapter API version");
  const { adapter } = registration;
  const id = adapter?.platform;
  if (
    typeof id !== "string" ||
    id.length > 64 ||
    !id.includes(".") ||
    id
      .split(".")
      .some(
        (key) => !safeKey(key) || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(key),
      )
  )
    throw new Error(
      "Invalid plugin platform id: use a namespaced lowercase id, such as example.chat",
    );
  if (
    !oneLine(adapter.name) ||
    !Number.isSafeInteger(adapter.maxText) ||
    adapter.maxText < 2 ||
    !Number.isSafeInteger(adapter.maxCommands) ||
    adapter.maxCommands < 0 ||
    typeof adapter.open !== "function" ||
    typeof adapter.parseSender !== "function" ||
    (adapter.pieces !== undefined && typeof adapter.pieces !== "function") ||
    [adapter.buttons, adapter.guilds, adapter.commandMenu].some(
      (value) => value !== undefined && typeof value !== "boolean",
    )
  )
    throw new Error("Invalid channel plugin adapter metadata");
  const fields = fieldsOf(registration.fields);
  const open = guarded(adapter, adapter.open, "connecting the account");
  return {
    platform: id,
    name: adapter.name.trim(),
    fields,
    maxText: adapter.maxText,
    maxCommands: adapter.maxCommands,
    buttons: adapter.buttons,
    guilds: adapter.guilds,
    commandMenu: adapter.commandMenu,
    parseSender: (raw) => pluginValue(() => adapter.parseSender(raw)),
    pieces:
      adapter.pieces &&
      ((...args) => pluginValue(() => adapter.pieces!(...args))),
    open: async ({ token, guilds, cursor, signal, http, warn }) => {
      if (signal === undefined)
        throw new Error("A plugin channel session needs a cancellation signal");
      const config = Object.freeze(configuration(fields, token));
      const session = await open({
        config,
        guilds,
        cursor,
        signal,
        http,
        warn: () => warn("The channel plugin reported a warning"),
      });
      return pluginValue(() => safeSession(session, warn));
    },
  };
}
