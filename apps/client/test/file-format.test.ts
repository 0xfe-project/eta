import { expect, test } from "nsh/test";
import { fileIconUrl } from "../src/shared/file-format";

const EXPECTED_BASE =
  "https://cdn.jsdelivr.net/npm/material-icon-theme@5.16.0/icons";

test("fileIconUrl resolves pinned material-icon-theme URLs for closed and expanded folders", () => {
  expect(fileIconUrl({ name: "apps", dir: true, open: false })).toBe(
    `${EXPECTED_BASE}/folder-app.svg`,
  );
  expect(fileIconUrl({ name: "apps", dir: true, open: true })).toBe(
    `${EXPECTED_BASE}/folder-app-open.svg`,
  );

  expect(fileIconUrl({ name: "docs", dir: true, open: false })).toBe(
    `${EXPECTED_BASE}/folder-docs.svg`,
  );
  expect(fileIconUrl({ name: "docs", dir: true, open: true })).toBe(
    `${EXPECTED_BASE}/folder-docs-open.svg`,
  );

  // Unmapped directory falls back to folder-base / folder-base-open
  expect(fileIconUrl({ name: ".eta", dir: true, open: false })).toBe(
    `${EXPECTED_BASE}/folder-base.svg`,
  );
  expect(fileIconUrl({ name: ".eta", dir: true, open: true })).toBe(
    `${EXPECTED_BASE}/folder-base-open.svg`,
  );
});

test("fileIconUrl resolves pinned material-icon-theme URLs for files", () => {
  expect(fileIconUrl({ name: "package.json", dir: false })).toBe(
    `${EXPECTED_BASE}/nodejs.svg`,
  );
  expect(fileIconUrl({ name: "tsconfig.json", dir: false })).toBe(
    `${EXPECTED_BASE}/tsconfig.svg`,
  );
  expect(fileIconUrl({ name: "README.md", dir: false })).toBe(
    `${EXPECTED_BASE}/markdown.svg`,
  );
  expect(fileIconUrl({ name: "Button.tsx", dir: false })).toBe(
    `${EXPECTED_BASE}/react_ts.svg`,
  );
  expect(fileIconUrl({ name: "unknown.xyz", dir: false })).toBe(
    `${EXPECTED_BASE}/document.svg`,
  );
});
