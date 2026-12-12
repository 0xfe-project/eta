/**
 * `web_search`: web search in the host process for every session. Registered dynamically only when
 * `web.searchable` is true (mode is `searxng` or a configured third-party `provider`).
 */
import type { KernelTool } from "@eta/core";
import type { SessionHooks } from "../session-hooks";
import type { Web, WebSearchOutcome, WebSearchRequest } from "./service";
import { defineTool, text, toKernelTool, toolError } from "@eta/harness";
import { Type } from "typebox";
import { WebSearchError } from "./service";

const failure = (error: unknown) =>
  toolError(
    error instanceof WebSearchError
      ? `${error.code}: ${error.message}`
      : `INTERNAL_ERROR: ${error instanceof Error ? error.message : String(error)}`,
  );

export function webSessionTools(
  web: Web,
): NonNullable<SessionHooks["sessionTools"]> {
  const search = defineTool({
    name: "web_search",
    label: "web_search",
    description:
      "Search the web. Returns ranked results (title, URL, snippet).",
    parameters: Type.Object({
      query: Type.String({ minLength: 1, maxLength: 2000 }),
      limit: Type.Optional(
        Type.Integer({
          minimum: 1,
          maximum: 20,
          description: "Results per source. Defaults to 5.",
        }),
      ),
      sources: Type.Optional(
        Type.Array(Type.Union([Type.Literal("web"), Type.Literal("news")]), {
          description: 'Defaults to ["web"].',
        }),
      ),
      includeDomains: Type.Optional(
        Type.Array(Type.String(), {
          maxItems: 10,
          description: "Only results from these domains (at most 10).",
        }),
      ),
      excludeDomains: Type.Optional(
        Type.Array(Type.String(), {
          maxItems: 50,
          description: "No results from these domains.",
        }),
      ),
      timeRange: Type.Optional(
        Type.Union(
          [
            Type.Literal("day"),
            Type.Literal("week"),
            Type.Literal("month"),
            Type.Literal("year"),
          ],
          {
            description: "Only results from the last day, week, month or year.",
          },
        ),
      ),
      lang: Type.Optional(
        Type.String({ description: "Language code, e.g. en, zh-CN." }),
      ),
    }),
    async execute(args, { call }) {
      if (
        (args.includeDomains?.length ?? 0) > 0 &&
        (args.excludeDomains?.length ?? 0) > 0
      ) {
        return toolError(
          "BAD_REQUEST: includeDomains and excludeDomains cannot both be given",
        );
      }
      const request: WebSearchRequest = {
        query: args.query,
        limit: args.limit ?? 5,
        ...(args.sources === undefined ? {} : { sources: args.sources }),
        ...(args.includeDomains === undefined
          ? {}
          : { includeDomains: args.includeDomains }),
        ...(args.excludeDomains === undefined
          ? {}
          : { excludeDomains: args.excludeDomains }),
        ...(args.timeRange === undefined ? {} : { timeRange: args.timeRange }),
        ...(args.lang === undefined ? {} : { lang: args.lang }),
      };
      try {
        const outcome = await web.search(request, call.signal);
        return text(searchText(outcome), {
          results: outcome.web.length + outcome.news.length,
        });
      } catch (error) {
        return failure(error);
      }
    },
  });

  const none = (): undefined => undefined;
  const searchTool = toKernelTool(search, none) as KernelTool;
  return () => (web.searchable ? [searchTool] : []);
}

function searchText(outcome: WebSearchOutcome): string {
  const parts: string[] = [];
  if (outcome.web.length > 0) {
    parts.push(
      outcome.web
        .map((result, i) =>
          entry(i + 1, result.title, result.url, result.snippet),
        )
        .join("\n\n"),
    );
  }
  if (outcome.news.length > 0) {
    parts.push(
      `News:\n\n${outcome.news
        .map((result, i) =>
          entry(
            i + 1,
            result.title,
            result.url,
            [result.date, result.snippet].filter(Boolean).join(" — "),
          ),
        )
        .join("\n\n")}`,
    );
  }
  if (parts.length === 0) parts.push("No results.");
  if (outcome.warning !== undefined && outcome.warning !== "") {
    parts.push(`Warning: ${outcome.warning}`);
  }
  return parts.join("\n\n");
}

function entry(
  n: number,
  title: string | undefined,
  url: string | undefined,
  snippet: string | undefined,
): string {
  const lines = [
    `${n}. ${title === undefined || title === "" ? "(untitled)" : title}`,
  ];
  if (url !== undefined) lines.push(`   ${url}`);
  if (snippet !== undefined && snippet !== "") lines.push(`   ${snippet}`);
  return lines.join("\n");
}
