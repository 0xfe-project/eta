const emptyKey = "\u0000";

export function choiceKey(value: string | number): string {
  return value === "" ? emptyKey : String(value);
}
