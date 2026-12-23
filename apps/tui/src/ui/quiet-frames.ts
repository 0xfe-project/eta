const ESCAPE = String.fromCharCode(27);
const BEGIN = `${ESCAPE}[?2026h`;
const CURSOR_ONLY = new RegExp(
  `^${ESCAPE}\\[\\?2026h(?:${ESCAPE}\\[\\d+;\\d+H)?${ESCAPE}\\[\\?25[hl]${ESCAPE}\\[\\?2026l$`,
);

export function withoutQuietFrames(
  write: (data: string) => void,
): (data: string) => void {
  let previous = "";
  return (data) => {
    const quiet =
      CURSOR_ONLY.test(data) && previous.endsWith(data.slice(BEGIN.length));
    if (quiet) return;
    previous = data;
    write(data);
  };
}
