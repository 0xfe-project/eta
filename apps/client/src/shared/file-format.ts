const LANGUAGES: Record<string, string> = {
  bash: "bash",
  c: "c",
  cc: "cpp",
  cjs: "javascript",
  cpp: "cpp",
  cs: "csharp",
  css: "css",
  cts: "typescript",
  cxx: "cpp",
  dockerfile: "dockerfile",
  go: "go",
  graphql: "graphql",
  h: "c",
  hpp: "cpp",
  htm: "html",
  html: "html",
  ini: "ini",
  java: "java",
  js: "javascript",
  json: "json",
  jsonc: "json",
  jsx: "jsx",
  kt: "kotlin",
  kts: "kotlin",
  less: "less",
  lua: "lua",
  makefile: "makefile",
  markdown: "markdown",
  md: "markdown",
  mjs: "javascript",
  mts: "typescript",
  php: "php",
  py: "python",
  rb: "ruby",
  rs: "rust",
  scss: "scss",
  sh: "bash",
  sql: "sql",
  svelte: "html",
  swift: "swift",
  toml: "toml",
  ts: "typescript",
  tsx: "tsx",
  vue: "html",
  xml: "xml",
  yaml: "yaml",
  yml: "yaml",
  zsh: "bash",
};

/** Best-effort highlight language from a relative file path. */
export function languageForPath(path: string): string {
  const name = (path.split("/").pop() ?? path).toLowerCase();
  if (name === "dockerfile" || name.startsWith("dockerfile."))
    return "dockerfile";
  if (name === "makefile" || name === "gnumakefile") return "makefile";
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return "";
  return LANGUAGES[name.slice(dot + 1)] ?? "";
}

const MARKDOWN_EXTENSIONS = new Set(["md", "markdown"]);

/** True when the preview of `path` may be rendered as Markdown (`readme.md`). */
export function isMarkdownPath(path: string): boolean {
  const name = (path.split("/").pop() ?? path).toLowerCase();
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return false;
  return MARKDOWN_EXTENSIONS.has(name.slice(dot + 1));
}

/** Wrap `code` in a Markdown code fence longer than any backtick run inside it. */
export function fencedCode(code: string, language: string): string {
  const longest = Math.max(
    0,
    ...(code.match(/`+/g) ?? []).map((run) => run.length),
  );
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}${language}\n${code.replace(/\n+$/, "")}\n${fence}`;
}

/** Compact byte size for file headers and truncation notices. */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(1)} GB`;
}

/** Clickable breadcrumb segments for a relative POSIX directory path. */
export function directoryCrumbs(
  path: string,
): { label: string; path: string }[] {
  if (!path) return [];
  const parts = path.split("/").filter(Boolean);
  return parts.map((label, index) => ({
    label,
    path: parts.slice(0, index + 1).join("/"),
  }));
}

/** Immediate parent of a relative POSIX path, or `""` at the project root. */
export function parentDirectory(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

const FILE_ICON_BASE =
  "https://cdn.jsdelivr.net/gh/PKief/vscode-material-icon-theme@main/icons";

const DIR_ICON_MAP: Record<string, string> = {
  apps: "folder-app",
  client: "folder-client",
  src: "folder-src",
  pages: "folder-views",
  views: "folder-views",
  components: "folder-components",
  packages: "folder-packages",
  test: "folder-test",
  tests: "folder-test",
  scripts: "folder-scripts",
  docs: "folder-docs",
  assets: "folder-images",
  i18n: "folder-i18n",
  config: "folder-config",
  shared: "folder-shared",
  services: "folder-api",
  ui: "folder-ui",
  next: "folder-views",
  navigation: "folder-routes",
};

const EXT_ICON_MAP: Record<string, string> = {
  tsx: "react_ts",
  jsx: "react",
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  md: "markdown",
  markdown: "markdown",
  json: "json",
  jsonc: "json",
  yml: "yaml",
  yaml: "yaml",
  css: "css",
  scss: "sass",
  html: "html",
  htm: "html",
  svg: "svg",
  png: "image",
  jpg: "image",
  jpeg: "image",
  webp: "image",
  gif: "image",
  py: "python",
  rs: "rust",
  go: "go",
  sh: "console",
  bash: "console",
  zsh: "console",
  toml: "toml",
  sql: "database",
  lock: "lock",
  txt: "document",
  pdf: "pdf",
};

/**
 * Resolves a `vscode-material-icon-theme` SVG URL for a file or folder node,
 * matching concept v73's modern IDE file tree.
 */
export function fileIconUrl(node: {
  name: string;
  dir?: boolean;
  open?: boolean;
}): string {
  const base = (node.name.split("/").pop() ?? node.name).toLowerCase();
  if (node.dir) {
    const iconName = DIR_ICON_MAP[base] ?? "folder-base";
    return `${FILE_ICON_BASE}/${iconName}${node.open ? "-open" : ""}.svg`;
  }
  if (base === "package.json") return `${FILE_ICON_BASE}/nodejs.svg`;
  if (base.startsWith("tsconfig") && base.endsWith(".json"))
    return `${FILE_ICON_BASE}/tsconfig.svg`;
  if (base === "dockerfile" || base.startsWith("dockerfile."))
    return `${FILE_ICON_BASE}/docker.svg`;
  if (base === ".gitignore" || base === ".gitattributes")
    return `${FILE_ICON_BASE}/git.svg`;
  if (base.startsWith("eslint")) return `${FILE_ICON_BASE}/eslint.svg`;
  if (base === "bun.lock" || base === "bun.lockb")
    return `${FILE_ICON_BASE}/bun.svg`;
  const dot = base.lastIndexOf(".");
  if (dot > 0 && dot < base.length - 1) {
    const ext = base.slice(dot + 1);
    const mapped = EXT_ICON_MAP[ext];
    if (mapped) return `${FILE_ICON_BASE}/${mapped}.svg`;
  }
  return `${FILE_ICON_BASE}/document.svg`;
}
