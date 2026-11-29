/**
 * How a project file is shown. Binary is a card. Markdown is rendered, and can
 * be switched to its source. Everything else is source. Source is highlighted
 * when the extension names a language TextView already knows.
 */

export type PreviewKind = "binary" | "markdown" | "code";

export interface CodeLanguage {
  /** The fence info string: what the built-in highlighter keys on. */
  id: string;
  /** What a screen reader calls the source. */
  label: string;
}

const byExtension: Record<string, CodeLanguage> = {
  ts: { id: "typescript", label: "TypeScript" },
  tsx: { id: "tsx", label: "TSX" },
  mts: { id: "typescript", label: "TypeScript" },
  cts: { id: "typescript", label: "TypeScript" },
  js: { id: "javascript", label: "JavaScript" },
  jsx: { id: "jsx", label: "JSX" },
  mjs: { id: "javascript", label: "JavaScript" },
  cjs: { id: "javascript", label: "JavaScript" },
  json: { id: "json", label: "JSON" },
  jsonc: { id: "json", label: "JSON" },
  md: { id: "markdown", label: "Markdown" },
  markdown: { id: "markdown", label: "Markdown" },
  // Highlighted as Markdown: the highlighter has no MDX grammar, and the
  // body is still Markdown.
  mdx: { id: "markdown", label: "MDX" },
  py: { id: "python", label: "Python" },
  go: { id: "go", label: "Go" },
  rs: { id: "rust", label: "Rust" },
  css: { id: "css", label: "CSS" },
  scss: { id: "scss", label: "SCSS" },
  html: { id: "html", label: "HTML" },
  htm: { id: "html", label: "HTML" },
  xml: { id: "xml", label: "XML" },
  yml: { id: "yaml", label: "YAML" },
  yaml: { id: "yaml", label: "YAML" },
  toml: { id: "toml", label: "TOML" },
  sh: { id: "bash", label: "Shell" },
  bash: { id: "bash", label: "Shell" },
  zsh: { id: "bash", label: "Shell" },
  c: { id: "c", label: "C" },
  h: { id: "c", label: "C" },
  cc: { id: "cpp", label: "C++" },
  cpp: { id: "cpp", label: "C++" },
  hpp: { id: "cpp", label: "C++" },
  java: { id: "java", label: "Java" },
  kt: { id: "kotlin", label: "Kotlin" },
  rb: { id: "ruby", label: "Ruby" },
  php: { id: "php", label: "PHP" },
  sql: { id: "sql", label: "SQL" },
  vue: { id: "vue", label: "Vue" },
  svelte: { id: "svelte", label: "Svelte" },
  graphql: { id: "graphql", label: "GraphQL" },
  gql: { id: "graphql", label: "GraphQL" },
};

const byName: Record<string, CodeLanguage> = {
  dockerfile: { id: "dockerfile", label: "Dockerfile" },
  makefile: { id: "makefile", label: "Makefile" },
};

function baseName(relative: string): string {
  const slash = Math.max(relative.lastIndexOf("/"), relative.lastIndexOf("\\"));
  return (slash === -1 ? relative : relative.slice(slash + 1)).toLowerCase();
}

function extension(relative: string): string {
  const name = baseName(relative);
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return "";
  return name.slice(dot + 1);
}

/** Markdown opens rendered. Binary never does, even with a `.md` name. */
export function previewKind(relative: string, binary: boolean): PreviewKind {
  if (binary) return "binary";
  const ext = extension(relative);
  if (ext === "md" || ext === "markdown" || ext === "mdx") return "markdown";
  return "code";
}

/** The highlighter's language for this path, when the extension names one. */
export function codeLanguage(relative: string): CodeLanguage | undefined {
  return byName[baseName(relative)] ?? byExtension[extension(relative)];
}
