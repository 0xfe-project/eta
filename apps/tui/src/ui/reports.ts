const ESCAPE = String.fromCharCode(27);
const REPORT = new RegExp(`^${ESCAPE}\\[(?:<|M|6;|[IO]$)`);

export function isReport(data: string): boolean {
  return REPORT.test(data);
}
