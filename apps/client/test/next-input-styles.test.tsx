import { readdir, readFile } from "fs/promises";
import { platform } from "os";
import { themeIds } from "@eta/client-contracts/themes";
import { expect, open, test } from "nsh/test";
import { settingsSearchInputStyle } from "../src/next/pages/settings/settings-nav";
import { setInputStyle } from "../src/next/pages/settings/settings-primitives";
import { flavors } from "../src/shared/palettes";
import { nextElevation, palette } from "../src/shared/theme";

const smallFace = { size: 12, line: 16, prose: 18 };

function hexLuminance(hex: string): number {
  const clean = hex.replace("#", "");
  if (clean.length < 6) return -1;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function isTokenColor(value: string, allowedProps: readonly string[]): boolean {
  const trimmed = value.trim();
  if (/^#|^rgba?\(/i.test(trimmed)) return false;
  return allowedProps.some((prop) => new RegExp(`\\.${prop}\\b`).test(trimmed));
}

function readBalancedBlock(
  source: string,
  openIndex: number,
  openChar: string,
  closeChar: string,
): string {
  let depth = 0;
  let quote: string | undefined;
  for (let i = openIndex; i < source.length; i++) {
    const ch = source[i]!;
    if (quote) {
      if (ch === "\\" && i + 1 < source.length) {
        i++;
      } else if (ch === quote) {
        quote = undefined;
      }
      continue;
    }
    if (ch === "/" && source[i + 1] === "/") {
      while (i < source.length && source[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      i += 2;
      while (
        i + 1 < source.length &&
        !(source[i] === "*" && source[i + 1] === "/")
      ) {
        i++;
      }
      i++;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === openChar) depth++;
    else if (ch === closeChar) {
      depth--;
      if (depth === 0) return source.slice(openIndex, i + 1);
    }
  }
  return source.slice(openIndex);
}

function extractHelperBody(source: string, fnName: string): string | null {
  const fnMatch = new RegExp(`(?:export\\s+)?function\\s+${fnName}\\b`).exec(
    source,
  );
  if (fnMatch) {
    const parenIdx = source.indexOf("(", fnMatch.index + fnMatch[0].length);
    if (parenIdx !== -1) {
      const params = readBalancedBlock(source, parenIdx, "(", ")");
      const afterParams = parenIdx + params.length;
      const bodyOpenIdx = source.indexOf("{", afterParams);
      if (bodyOpenIdx !== -1) {
        return readBalancedBlock(source, bodyOpenIdx, "{", "}");
      }
    }
  }
  const arrowMatch = new RegExp(
    `const\\s+${fnName}\\s*=\\s*(?:\\([^)]*\\)|[a-z_]\\w*)\\s*=>\\s*(?:\\(\\{|\\{)`,
    "i",
  ).exec(source);
  if (arrowMatch) {
    const openIdx = arrowMatch.index + arrowMatch[0].length - 1;
    return readBalancedBlock(source, openIdx, "{", "}");
  }
  return null;
}

function extractPropertyValue(source: string, prop: string): string | null {
  const re = new RegExp(`(?:^|[,{\\s])${prop}\\s*:\\s*([^,}\\n]+)`);
  const match = re.exec(source);
  return match ? match[1]!.trim() : null;
}

function extractInputTags(source: string): { line: number; tag: string }[] {
  const tags: { line: number; tag: string }[] = [];
  const re = /<Input\b/g;
  let match = re.exec(source);
  while (match !== null) {
    const start = match.index;
    const line = source.slice(0, start).split("\n").length;
    let braceDepth = 0;
    let quote: string | undefined;
    let end = start;
    for (let i = start; i < source.length; i++) {
      const ch = source[i]!;
      if (quote) {
        if (ch === "\\" && i + 1 < source.length) {
          i++;
        } else if (ch === quote) {
          quote = undefined;
        }
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
        continue;
      }
      if (ch === "{") braceDepth++;
      else if (ch === "}" && braceDepth > 0) braceDepth--;
      else if (braceDepth === 0 && ch === "/" && source[i + 1] === ">") {
        end = i + 2;
        break;
      }
    }
    tags.push({ line, tag: source.slice(start, end) });
    match = re.exec(source);
  }
  return tags;
}

async function collectTsFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      files.push(...(await collectTsFiles(full)));
    } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      files.push(full);
    }
  }
  return files.sort();
}

test("settingsSearchInputStyle and setInputStyle emit legible color, placeholderColor, and caretColor across dark and light palettes", () => {
  const lightInk = palette("light").ink;
  const darkPalettes = [
    palette("dark"),
    ...themeIds.map((id) => palette("dark", id)),
    ...flavors.map((flavor) => palette("dark", "catppuccin", flavor)),
  ];

  for (const c of darkPalettes) {
    const el = nextElevation(c);
    const cardLum = hexLuminance(el.card);
    const inputLum = hexLuminance(el.input);

    const searchStyle = settingsSearchInputStyle(c, smallFace);
    expect(searchStyle.color).toBe(c.ink);
    expect(searchStyle.placeholderColor).toBe(c.faint);
    expect(searchStyle.caretColor).toBe(c.ink);
    expect(searchStyle.color).not.toBe(lightInk);
    expect(searchStyle.placeholderColor).not.toBe(lightInk);
    expect(hexLuminance(String(searchStyle.color))).toBeGreaterThan(cardLum);
    expect(hexLuminance(String(searchStyle.placeholderColor))).toBeGreaterThan(
      cardLum,
    );

    const singleStyle = setInputStyle({ c, face: smallFace, multiline: false });
    expect(singleStyle.color).toBe(c.ink);
    expect(singleStyle.placeholderColor).toBe(c.faint);
    expect(singleStyle.caretColor).toBe(c.ink);
    expect(singleStyle.backgroundColor).toBe(el.input);
    expect(hexLuminance(String(singleStyle.color))).toBeGreaterThan(inputLum);
    expect(hexLuminance(String(singleStyle.placeholderColor))).toBeGreaterThan(
      inputLum,
    );

    const multiStyle = setInputStyle({
      c,
      face: smallFace,
      multiline: true,
      invalid: true,
    });
    expect(multiStyle.color).toBe(c.ink);
    expect(multiStyle.placeholderColor).toBe(c.faint);
    expect(multiStyle.caretColor).toBe(c.ink);
    expect(multiStyle.borderColor).toBe(c.red);
  }

  const light = palette("light");
  const lightSearch = settingsSearchInputStyle(light, smallFace);
  expect(lightSearch.color).toBe(light.ink);
  expect(lightSearch.placeholderColor).toBe(light.faint);
  expect(lightSearch.caretColor).toBe(light.ink);

  const lightSet = setInputStyle({ c: light, face: smallFace });
  expect(lightSet.color).toBe(light.ink);
  expect(lightSet.placeholderColor).toBe(light.faint);
  expect(lightSet.caretColor).toBe(light.ink);
  expect(lightSet.backgroundColor).toBe(light.canvas);
});

test("NextSettingsPage search input and SetInput accept input cleanly in Dark Mode", async () => {
  const app = await open("./fixtures/next-settings.tsx", {
    width: 1280,
    height: 820,
    locale: "zh-CN",
    colorScheme: "dark",
    urlScheme: "eta://fixture/dark",
  });

  await app.waitFor("id:next-settings-nav");
  await app.waitFor("id:next-settings-search-input");
  await app.type("id:next-settings-search-input", "外观");
  await app.waitFor("id:next-settings-search-results");
  expect(app.value("id:next-settings-search-input")).toBe("外观");
  await app.press("id:next-settings-search-clear");
  expect(app.value("id:next-settings-search-input")).toBe("");

  await app.press("id:next-settings-nav-agents");
  await app.waitFor("id:next-agents-new-btn");
  await app.press("id:next-agents-new-btn");
  await app.waitFor("id:next-agent-modal");
  await app.type("id:next-agent-name-input", "Reviewer");
  expect(app.value("id:next-agent-name-input")).toBe("Reviewer");
});

function nextSrcDir(): string {
  const raw = import.meta.url.replaceAll("\\", "/");
  const base = /^[a-z]:\//i.test(raw)
    ? `file:///${raw}`
    : raw.replace(/^asset:\/\/([a-z]:)/i, "asset:///$1");
  const pathname = decodeURIComponent(new URL("../src/next", base).pathname);
  return /^\/[a-z]:\//i.test(pathname) ? pathname.slice(1) : pathname;
}

test("every <Input> in src/next/ explicitly sets reactive color, placeholderColor, and caretColor", async () => {
  let files: string[];
  try {
    files = await collectTsFiles(nextSrcDir());
  } catch (error) {
    if (
      platform() === "windows" &&
      /capabilities\.fs\.read/.test(String(error))
    ) {
      return;
    }
    throw error;
  }

  let total = 0;
  const violations: string[] = [];

  for (const file of files) {
    const source = await readFile(file, "utf8");
    const tags = extractInputTags(source);
    for (const { line, tag } of tags) {
      total++;
      const styleIdx = tag.indexOf("style={");
      if (styleIdx === -1) {
        violations.push(`${file}:${line}: missing style prop`);
        continue;
      }
      const styleExpr = readBalancedBlock(
        tag,
        styleIdx + "style=".length,
        "{",
        "}",
      )
        .slice(1, -1)
        .trim();

      if (/^[a-z_]\w*$/i.test(styleExpr)) {
        violations.push(
          `${file}:${line}: style={${styleExpr}} must be inline or a reactive helper call`,
        );
        continue;
      }

      let styleSource = styleExpr;
      const callNames = new Set<string>();
      for (const m of styleExpr.matchAll(/\b([a-z_]\w*)\s*\(/gi)) {
        callNames.add(m[1]!);
      }
      for (const bareSpread of styleExpr.matchAll(
        /\.\.\.\s*([a-z_]\w*)\b(?!\s*\()/gi,
      )) {
        const spreadName = bareSpread[1]!;
        if (spreadName !== "props") {
          violations.push(
            `${file}:${line}: spread ...${spreadName} must call a reactive helper function`,
          );
        }
      }
      for (const name of callNames) {
        const body = extractHelperBody(source, name);
        if (body) styleSource += `\n${body}`;
      }

      const color = extractPropertyValue(styleSource, "color");
      const placeholderColor = extractPropertyValue(
        styleSource,
        "placeholderColor",
      );
      const caretColor = extractPropertyValue(styleSource, "caretColor");

      if (!color || !isTokenColor(color, ["ink"])) {
        violations.push(
          `${file}:${line}: invalid or missing color (${color ?? "missing"})`,
        );
      }
      if (
        !placeholderColor ||
        !isTokenColor(placeholderColor, ["faint", "muted"])
      ) {
        violations.push(
          `${file}:${line}: invalid or missing placeholderColor (${placeholderColor ?? "missing"})`,
        );
      }
      if (!caretColor || !isTokenColor(caretColor, ["ink"])) {
        violations.push(
          `${file}:${line}: invalid or missing caretColor (${caretColor ?? "missing"})`,
        );
      }
    }
  }

  expect(total).toBeGreaterThanOrEqual(53);
  expect(violations).toEqual([]);
});
