import { cleanText } from "../connection/clean";

const START = "\u001B[200~";
const END = "\u001B[201~";

export function cleanPaste(data: string): string {
  if (!data.startsWith(START) || !data.endsWith(END)) return data;
  const text = data.slice(START.length, -END.length);
  const broken = text.replace(/\r\n?/g, "\n");
  return `${START}${cleanText(broken)}${END}`;
}
