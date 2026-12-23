const HTTP_STATUS = /\b[45]\d\d\b/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const statusIn = (value: unknown) =>
  (typeof value === "number" || typeof value === "string") &&
  /^[45]\d\d$/.test(String(value))
    ? String(value)
    : undefined;

export function providerError(raw: string): string | undefined {
  const from = raw.indexOf("{");
  if (from < 0) return undefined;
  const body = parsed(raw.slice(from, raw.lastIndexOf("}") + 1));
  if (!isRecord(body)) return undefined;
  const error = isRecord(body.error) ? body.error : body;
  const message = [error.message, body.message, body.error, body.detail].find(
    (value): value is string =>
      typeof value === "string" && value.trim() !== "",
  );
  if (message === undefined) return undefined;
  const status =
    HTTP_STATUS.exec(raw.slice(0, from))?.[0] ??
    [error.status, error.code, body.status, body.code]
      .map(statusIn)
      .find((value) => value !== undefined);
  return status === undefined ? message : `${status}: ${message}`;
}
