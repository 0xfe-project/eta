/**
 * A v4 UUID, from `crypto.getRandomValues`.
 *
 * Not `crypto.randomUUID`: a page that is not a secure context (plain HTTP on an address other
 * than localhost, which is how a host on a tailnet is reached) has no `randomUUID`, and nsh's
 * web stand-in for it calls itself. Every send that needed an id failed before it left the
 * composer, and nothing said why. `getRandomValues` is there on every platform.
 */
export function randomUUID(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
