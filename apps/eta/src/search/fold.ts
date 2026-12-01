const ASCII_LIMIT = 0x80;

function pieceOf(char: string): string {
  if (char.length === 1 && char.charCodeAt(0) < ASCII_LIMIT)
    return char.toLowerCase();
  return char.normalize("NFKC").toLowerCase();
}

export function fold(text: string): string {
  let out = "";
  for (const char of text) out += pieceOf(char);
  return out;
}

export function codePointOfFolded(text: string, unit: number): number {
  let units = 0;
  let codePoint = 0;
  for (const char of text) {
    units += pieceOf(char).length;
    if (units > unit) return codePoint;
    codePoint += 1;
  }
  return codePoint;
}
