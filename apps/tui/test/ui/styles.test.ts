import type { Theme } from "../../src/config/types";
import {
  resetCapabilitiesCache,
  setCapabilities,
} from "@earendil-works/pi-tui";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createStyles } from "../../src/ui/styles";
import { testConfig } from "../ui-support/config";

const E = "\u001B";

function themed(overrides: Partial<Theme> = {}): Theme {
  return { ...testConfig().theme, ...overrides };
}

function capabilities(trueColor: boolean): void {
  setCapabilities({ images: null, trueColor, hyperlinks: true });
}

beforeEach(() => capabilities(true));
afterEach(() => resetCapabilitiesCache());

const fg = (value: string, env: NodeJS.ProcessEnv = {}) =>
  createStyles(() => themed(), env).fg(value)("x");

describe("colours", () => {
  it.each([
    ["black", 30],
    ["red", 31],
    ["green", 32],
    ["yellow", 33],
    ["blue", 34],
    ["magenta", 35],
    ["cyan", 36],
    ["white", 37],
    ["gray", 90],
    ["grey", 90],
    ["blackBright", 90],
    ["redBright", 91],
    ["greenBright", 92],
    ["yellowBright", 93],
    ["blueBright", 94],
    ["magentaBright", 95],
    ["cyanBright", 96],
    ["whiteBright", 97],
  ])("%s is the terminal's own colour %i", (name, code) => {
    expect(fg(name)).toBe(`${E}[${code}mx${E}[39m`);
  });

  it("writes a hex colour in 24 bits where the terminal has them", () => {
    expect(fg("#d78700")).toBe(`${E}[38;2;215;135;0mx${E}[39m`);
    expect(fg("#f00")).toBe(`${E}[38;2;255;0;0mx${E}[39m`);
  });

  it("rounds a hex colour to the 256 colours where it does not", () => {
    capabilities(false);
    expect(fg("#f00")).toBe(`${E}[38;5;196mx${E}[39m`);
  });

  it("adds nothing for default", () => {
    expect(fg("default")).toBe("x");
  });

  it("adds no colour under NO_COLOR, and keeps the attributes", () => {
    const styles = createStyles(
      () => themed({ accent: "cyan", selection: "blue" }),
      { NO_COLOR: "1" },
    );
    expect(styles.accent("x")).toBe("x");
    expect(styles.selection("x")).toBe("x");
    expect(styles.fg("#f00")("x")).toBe("x");
    expect(styles.bold("x")).toBe(`${E}[1mx${E}[22m`);
    expect(styles.markdown.highlightCode?.("const a = 1;", "ts")).toEqual([
      "const a = 1;",
    ]);
  });

  it("treats an empty NO_COLOR as unset", () => {
    expect(fg("red", { NO_COLOR: "" })).toBe(`${E}[31mx${E}[39m`);
  });

  it("fills the background for selection", () => {
    const styles = createStyles(() => themed({ selection: "blue" }), {});
    expect(styles.selection("x")).toBe(`${E}[44mx${E}[49m`);
    const hex = createStyles(() => themed({ selection: "#010203" }), {});
    expect(hex.selection("x")).toBe(`${E}[48;2;1;2;3mx${E}[49m`);
  });
});

describe("tokens", () => {
  const tokens = [
    "text",
    "muted",
    "accent",
    "warning",
    "error",
    "success",
    "border",
    "brand",
  ] as const;

  it.each(tokens)("%s reads the theme each time it is called", (token) => {
    let theme = themed({ [token]: "red" });
    const styles = createStyles(() => theme, {});
    const paint = styles[token];
    expect(paint("x")).toBe(`${E}[31mx${E}[39m`);
    theme = themed({ [token]: "green" });
    expect(paint("x")).toBe(`${E}[32mx${E}[39m`);
  });
});

describe("attributes", () => {
  const styles = createStyles(() => themed(), {});

  it.each([
    ["bold", 1, 22],
    ["dim", 2, 22],
    ["italic", 3, 23],
    ["underline", 4, 24],
    ["inverse", 7, 27],
  ] as const)("%s", (name, open, close) => {
    expect(styles[name]("x")).toBe(`${E}[${open}mx${E}[${close}m`);
  });
});

describe("composition", () => {
  const styles = createStyles(
    () => themed({ accent: "cyan", muted: "gray" }),
    {},
  );

  it("keeps the outer colour after an inner one ends", () => {
    expect(styles.accent(`a${styles.muted("b")}c`)).toBe(
      `${E}[36ma${E}[90mb${E}[39m${E}[36mc${E}[39m`,
    );
  });

  it("colours each line of its own and leaves empty lines and text bare", () => {
    expect(styles.accent("a\n\nb")).toBe(
      `${E}[36ma${E}[39m\n\n${E}[36mb${E}[39m`,
    );
    expect(styles.accent("")).toBe("");
  });
});

describe("pi-tui themes", () => {
  it("follow the theme of the moment, one stable object each", () => {
    let theme = themed({ accent: "red" });
    const styles = createStyles(() => theme, {});
    const { markdown, editor, selectList } = styles;
    expect(markdown.heading("x")).toContain(`${E}[31m`);
    expect(selectList.selectedText("x")).toContain(`${E}[31m`);
    theme = themed({ accent: "green", border: "yellow" });
    expect(markdown.heading("x")).toContain(`${E}[32m`);
    expect(selectList.selectedPrefix("x")).toContain(`${E}[32m`);
    expect(editor.borderColor("x")).toContain(`${E}[33m`);
    expect(editor.selectList).toBe(selectList);
    expect(styles.markdown).toBe(markdown);
  });

  it("highlights the code of a language it knows, line by line", () => {
    const styles = createStyles(
      () => themed({ accent: "blue", success: "green", muted: "gray" }),
      {},
    );
    const lines = styles.markdown.highlightCode?.(
      'const a = "one";\n// two',
      "ts",
    );
    expect(lines).toHaveLength(2);
    expect(lines?.[0]).toContain(`${E}[34m`);
    expect(lines?.[0]).toContain(`${E}[32m`);
    expect(lines?.[1]).toContain(`${E}[90m`);
  });

  it("leaves code of an unknown or unnamed language uncoloured", () => {
    const styles = createStyles(() => themed(), {});
    for (const language of [undefined, "nosuchlanguage"])
      expect(
        styles.markdown.highlightCode?.("const a = 1;\nb", language),
      ).toEqual(["const a = 1;", "b"]);
  });

  it("keeps a token that spans lines coloured on each of them", () => {
    const styles = createStyles(() => themed({ muted: "gray" }), {});
    const lines = styles.markdown.highlightCode?.("/* a\n\nb */", "js") ?? [];
    expect(lines).toEqual([`${E}[90m/* a${E}[39m`, "", `${E}[90mb */${E}[39m`]);
  });
});
