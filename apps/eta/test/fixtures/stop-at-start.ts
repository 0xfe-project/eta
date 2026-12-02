/** Preloaded: the process is told to stop the moment it says its migrations run. */
const log = console.log.bind(console);
console.log = (...args: unknown[]) => {
  log(...args);
  if (String(args[0]).includes('"migrating"'))
    process.kill(process.pid, "SIGTERM");
};
