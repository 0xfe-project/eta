import { expect, test } from "nsh/test";
import { fileIconUrl } from "../src/shared/file-format";
import { FILE_ICONS } from "../src/shared/file-icons";

const DATA_SVG_PREFIX = "data:image/svg+xml,";

function expectValidSvgDataUri(uri: string) {
  expect(uri.startsWith(DATA_SVG_PREFIX)).toBe(true);
  expect(uri.startsWith("http://")).toBe(false);
  expect(uri.startsWith("https://")).toBe(false);
  const decoded = decodeURIComponent(uri.slice(DATA_SVG_PREFIX.length));
  expect(decoded.startsWith("<svg")).toBe(true);
  expect(decoded.endsWith("</svg>")).toBe(true);
}

test("all bundled FILE_ICONS entries are valid local SVG data URIs", () => {
  const entries = Object.entries(FILE_ICONS);
  expect(entries.length).toBe(61);
  for (const [, uri] of entries) {
    expectValidSvgDataUri(uri);
  }
});

test("fileIconUrl resolves local SVG data URIs for closed and expanded folders", () => {
  const appsClosed = fileIconUrl({ name: "apps", dir: true, open: false });
  const appsOpen = fileIconUrl({ name: "apps", dir: true, open: true });
  expectValidSvgDataUri(appsClosed);
  expectValidSvgDataUri(appsOpen);
  expect(appsClosed).toBe(FILE_ICONS["folder-app"]);
  expect(appsOpen).toBe(FILE_ICONS["folder-app-open"]);
  expect(appsClosed).not.toBe(appsOpen);

  const docsClosed = fileIconUrl({ name: "docs", dir: true, open: false });
  const docsOpen = fileIconUrl({ name: "docs", dir: true, open: true });
  expect(docsClosed).toBe(FILE_ICONS["folder-docs"]);
  expect(docsOpen).toBe(FILE_ICONS["folder-docs-open"]);

  // Unmapped directory falls back to folder-base / folder-base-open
  const fallbackClosed = fileIconUrl({ name: ".eta", dir: true, open: false });
  const fallbackOpen = fileIconUrl({ name: ".eta", dir: true, open: true });
  expect(fallbackClosed).toBe(FILE_ICONS["folder-base"]);
  expect(fallbackOpen).toBe(FILE_ICONS["folder-base-open"]);
});

test("fileIconUrl resolves local SVG data URIs for special filenames, extensions, and fallback", () => {
  const cases: [string, string][] = [
    ["package.json", FILE_ICONS.nodejs],
    ["tsconfig.json", FILE_ICONS.tsconfig],
    ["tsconfig.app.json", FILE_ICONS.tsconfig],
    ["Dockerfile", FILE_ICONS.docker],
    ["Dockerfile.dev", FILE_ICONS.docker],
    [".gitignore", FILE_ICONS.git],
    ["eslint.config.mjs", FILE_ICONS.eslint],
    ["bun.lock", FILE_ICONS.bun],
    ["README.md", FILE_ICONS.markdown],
    ["Button.tsx", FILE_ICONS.react_ts],
    ["index.ts", FILE_ICONS.typescript],
    ["styles.css", FILE_ICONS.css],
    ["unknown.xyz", FILE_ICONS.document],
  ];

  for (const [name, expected] of cases) {
    const uri = fileIconUrl({ name, dir: false });
    expectValidSvgDataUri(uri);
    expect(uri).toBe(expected);
  }
});
