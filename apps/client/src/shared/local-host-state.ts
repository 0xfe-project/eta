import { signal } from "nsh";

/** The origin of the host this app started itself, not one it found already running. */
export const startedHost = signal<string | undefined>(undefined);
