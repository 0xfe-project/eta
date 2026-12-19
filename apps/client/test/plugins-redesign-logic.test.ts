import type {
  ComposioToolkit,
  MarketCatalog,
  MarketEntry,
  PluginView,
} from "@eta/client-contracts";
import { describe, expect, test } from "nsh/test";
import {
  buildMarketShelfItems,
  collectMarketCategories,
  filterMarketShelfItems,
  parseDotEnvBlock,
  parseGitPluginInput,
  pluginAgentAccessInfo,
} from "../src/shared/plugins-logic";

describe("parseGitPluginInput", () => {
  test("parses owner/repo shorthand", () => {
    expect(parseGitPluginInput("0xfe-project/eta-plugin")).toEqual({
      repo: "https://github.com/0xfe-project/eta-plugin",
      rev: "",
      path: "",
    });
  });

  test("parses GitHub /tree/<rev>/<path> URL", () => {
    expect(
      parseGitPluginInput(
        "https://github.com/anthropics/claude-plugins/tree/main/plugins/sentry",
      ),
    ).toEqual({
      repo: "https://github.com/anthropics/claude-plugins",
      rev: "main",
      path: "plugins/sentry",
    });
  });

  test("parses GitHub /blob/<rev>/<path>/plugin.json URL by stripping filename", () => {
    expect(
      parseGitPluginInput(
        "https://github.com/acme/tools/blob/v1.2.0/mcp/github/plugin.json",
      ),
    ).toEqual({
      repo: "https://github.com/acme/tools",
      rev: "v1.2.0",
      path: "mcp/github",
    });
  });

  test("returns null for blank input", () => {
    expect(parseGitPluginInput("   ")).toBeNull();
  });
});

describe("parseDotEnvBlock", () => {
  test("parses KEY=VAL, export, quotes, comments, and auto-detects secrets", () => {
    const entries = parseDotEnvBlock(`
      # comment line
      export GITHUB_TOKEN="ghp_secret123"
      LOG_LEVEL='debug'
      API_KEY=abc123
      invalid line without equals
    `);
    expect(entries).toEqual([
      { name: "GITHUB_TOKEN", value: "ghp_secret123", secret: true },
      { name: "LOG_LEVEL", value: "debug", secret: false },
      { name: "API_KEY", value: "abc123", secret: true },
    ]);
  });
});

describe("Market facets: categories & status filtering", () => {
  const gitEntry: MarketEntry = {
    name: "sentry",
    description: "Error tracking",
    author: "Sentry",
    version: "1.0.0",
    repo: "https://github.com/getsentry/sentry-mcp",
    path: "",
    rev: "a".repeat(40),
    homepage: null,
    requires: ["npx"],
    installed: "this",
    unsupported: null,
    source: "https://example.com/market.json",
    sourceName: "Eta Verified",
  };
  const toolkit: ComposioToolkit = {
    kind: "composio",
    slug: "linear",
    name: "Linear",
    description: "Issue tracker",
    auth: "oauth",
    authSchemes: ["OAUTH2"],
    managed: true,
    categories: ["Project Management", "Engineering"],
    logo: null,
    appUrl: null,
    toolsCount: 28,
    source: "composio",
    sourceName: "Composio",
  };
  const catalog: MarketCatalog = {
    proxy: "",
    sources: [
      {
        source: {
          url: "https://example.com/market.json",
          name: "Eta Verified",
          enabled: true,
        },
        entries: [gitEntry],
        rejected: [],
        error: null,
      },
      {
        source: {
          url: "composio",
          name: "Composio",
          enabled: true,
          kind: "composio",
        },
        entries: [],
        toolkits: [toolkit],
        rejected: [],
        error: null,
      },
    ],
  };

  test("collectMarketCategories returns sorted unique toolkit categories", () => {
    expect(collectMarketCategories(catalog)).toEqual([
      "Engineering",
      "Project Management",
    ]);
  });

  test("filterMarketShelfItems filters by category and attention status", () => {
    const items = buildMarketShelfItems(catalog);
    const byCat = filterMarketShelfItems(items, "__all__", "", {
      categoryFilter: "Engineering",
    });
    expect(byCat).toHaveLength(1);
    expect(byCat[0]?.kind).toBe("composio");

    const installedNeedsConfig: PluginView = {
      name: "sentry",
      version: "1.0.0",
      description: "Error tracking",
      source: {
        kind: "git",
        repo: gitEntry.repo,
        rev: "main",
        path: "",
        sha: "a".repeat(40),
      },
      enabled: true,
      state: "needs_config",
      problem: null,
      reports: [],
      skills: [],
      servers: [],
      requires: [],
      machines: [],
      fields: [],
      headers: [],
      agents: [],
    };
    const byAttn = filterMarketShelfItems(items, "__all__", "", {
      statusFilter: "attention",
      installedPlugins: [installedNeedsConfig],
    });
    expect(byAttn).toHaveLength(1);
    expect(byAttn[0]?.kind).toBe("git");
  });
});

describe("pluginAgentAccessInfo", () => {
  test("returns plain-language titles and descriptions for all 4 levels", () => {
    for (const level of ["none", "read", "file", "value"] as const) {
      const info = pluginAgentAccessInfo(level);
      expect(info.short.length).toBeGreaterThan(0);
      expect(info.title.length).toBeGreaterThan(0);
      expect(info.description.length).toBeGreaterThan(0);
    }
  });
});
