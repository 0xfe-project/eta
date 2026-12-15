const POSIX_HOME_RE = /^\/(?:home|Users)\/[^/]+(?=\/|$)/;
const WINDOWS_HOME_RE = /^[a-z]:[/\\]Users[/\\][^/\\]+(?=[/\\]|$)/i;

/**
 * Shortens a leading OS home-directory prefix (`/home/<user>`, `/Users/<user>`,
 * `<Drive>:\Users\<user>`) to `~` for compact display while preserving the
 * original path separator and leaving non-home paths unchanged.
 */
export function shortenHomePath(path: string): string {
  if (!path) return path;
  if (POSIX_HOME_RE.test(path)) {
    return path.replace(POSIX_HOME_RE, "~");
  }
  if (WINDOWS_HOME_RE.test(path)) {
    return path.replace(WINDOWS_HOME_RE, "~");
  }
  return path;
}
