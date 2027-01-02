import type {
  McpFileScope,
  MemoryGovernanceScope,
  TaskArgs,
  UsageWindow,
} from "@eta/client-contracts";

/** Hierarchical `@tanstack/query-core` key factories shared across client domains. */
export const queryKeys = {
  usage: {
    all: ["usage"] as const,
    reports: () => ["usage", "report"] as const,
    report: (window: UsageWindow, provider: string) =>
      ["usage", "report", window, provider] as const,
    subscriptions: () => ["usage", "subscriptions"] as const,
    modelPrices: () => ["usage", "modelPrices"] as const,
  },
  memory: {
    all: ["memory"] as const,
    scope: (scope: MemoryGovernanceScope, id: string) =>
      ["memory", scope, id] as const,
    overview: (
      scope: MemoryGovernanceScope,
      id: string,
      includeArchived: boolean,
    ) => ["memory", scope, id, "overview", includeArchived] as const,
    search: (scope: MemoryGovernanceScope, id: string, query: string) =>
      ["memory", scope, id, "search", query] as const,
    topic: (scope: MemoryGovernanceScope, id: string, slug: string) =>
      ["memory", scope, id, "topic", slug] as const,
    month: (scope: MemoryGovernanceScope, id: string, month: string) =>
      ["memory", scope, id, "month", month] as const,
  },
  projects: {
    all: ["projects"] as const,
    files: (projectId: string) => ["projects", "files", projectId] as const,
    directory: (projectId: string, dirPath: string) =>
      ["projects", "directory", projectId, dirPath] as const,
    readFile: (projectId: string, path: string) =>
      ["projects", "readFile", projectId, path] as const,
    readPath: (projectId: string | undefined, path: string) =>
      ["projects", "readPath", projectId ?? "", path] as const,
    prMetadata: (repo: string, number: number) =>
      ["projects", "prMetadata", repo.toLowerCase(), number] as const,
  },
  mcp: {
    all: ["mcp"] as const,
    serversAll: () => ["mcp", "servers"] as const,
    servers: (scope: McpFileScope) =>
      scope.kind === "global"
        ? (["mcp", "servers", "global"] as const)
        : (["mcp", "servers", "project", scope.projectId] as const),
  },
  attachments: {
    all: ["attachments"] as const,
    video: (id: string) => ["attachments", "video", id] as const,
    picture: (id: string) => ["attachments", "picture", id] as const,
  },
  conversations: {
    all: ["conversations"] as const,
    skills: (conversationId: string) =>
      ["conversations", "skills", conversationId] as const,
  },
  tasks: {
    changes: (args: TaskArgs["changes"]) => ["tasks", "changes", args] as const,
    source: (taskId: string | undefined) =>
      ["tasks", "source", taskId] as const,
  },
  routines: {
    all: ["routines"] as const,
    webhookInfo: (routineId: string) =>
      ["routines", "webhookInfo", routineId] as const,
  },
  plugins: {
    all: ["plugins"] as const,
    marketPreview: (source: string, name: string) =>
      ["plugins", "marketPreview", source, name] as const,
  },
  artifacts: {
    preview: (artifactId: string, version: number, ask: string) =>
      ["artifacts", "preview", artifactId, version, ask] as const,
  },
  agents: {
    all: ["agents"] as const,
    runtimes: (machineId: string | null | undefined) =>
      ["agents", "runtimes", machineId || null] as const,
  },
  diagnostics: {
    all: ["diagnostics"] as const,
    sources: () => ["diagnostics", "sources"] as const,
  },
  acp: {
    all: ["acp"] as const,
    deletePreview: (machineId: string, id: string) =>
      ["acp", "deletePreview", machineId, id] as const,
  },
  machines: {
    all: ["machines"] as const,
    addresses: () => ["machines", "addresses"] as const,
    sshHosts: () => ["machines", "sshHosts"] as const,
    removePreview: (machineId: string) =>
      ["machines", "removePreview", machineId] as const,
  },
};
