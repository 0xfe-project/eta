export type PageProbe = "page" | "missing" | "unreachable";

const PROBE_MS = 3_000;

export async function probeWebPage(origin: string): Promise<PageProbe> {
  try {
    const response = await fetch(`${origin}/`, {
      headers: { accept: "text/html" },
      redirect: "manual",
      signal: AbortSignal.timeout(PROBE_MS),
    });
    await response.body?.cancel();
    return response.status === 404 || response.status === 401
      ? "missing"
      : "page";
  } catch {
    return "unreachable";
  }
}
