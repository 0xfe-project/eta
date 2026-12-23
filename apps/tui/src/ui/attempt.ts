export function attempt(step: () => void): void {
  try {
    step();
  } catch {}
}
