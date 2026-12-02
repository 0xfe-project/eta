// React records renders only where `console.timeStamp` exists; set before React loads.
const devConsole = globalThis.console as unknown as {
  timeStamp?: (...args: unknown[]) => void;
};
devConsole.timeStamp ??= () => {};
