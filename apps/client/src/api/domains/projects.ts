import type { ApiTransport } from "../transport";
import { queryOptions, skipToken } from "tanstack-query-nsh";
import { queryKeys } from "../keys";

export const projectsApi = {
  queries: {
    directory: (transport: ApiTransport, projectId: string, dirPath: string) =>
      queryOptions({
        queryKey: queryKeys.projects.directory(projectId, dirPath),
        queryFn: projectId
          ? () =>
              transport.trpc.projects.directory.query({
                projectId,
                ...(dirPath ? { path: dirPath } : {}),
              })
          : skipToken,
        staleTime: 15_000,
        meta: { errorPolicy: "inline" as const },
      }),

    readFile: (
      transport: ApiTransport,
      projectId: string,
      path: string,
      options?: { enabled?: boolean; errorPolicy?: "inline" | "silent" },
    ) =>
      queryOptions({
        queryKey: queryKeys.projects.readFile(projectId, path),
        queryFn:
          projectId && path && options?.enabled !== false
            ? () => transport.trpc.projects.readFile.query({ projectId, path })
            : skipToken,
        staleTime: 15_000,
        meta: { errorPolicy: options?.errorPolicy ?? ("inline" as const) },
      }),

    readPath: (
      transport: ApiTransport,
      path: string,
      projectId?: string,
      options?: { enabled?: boolean; errorPolicy?: "inline" | "silent" },
    ) =>
      queryOptions({
        queryKey: queryKeys.projects.readPath(projectId, path),
        queryFn:
          path && options?.enabled !== false
            ? () =>
                transport.trpc.projects.readPath.query({
                  path,
                  ...(projectId === undefined ? {} : { projectId }),
                })
            : skipToken,
        staleTime: 15_000,
        meta: { errorPolicy: options?.errorPolicy ?? ("inline" as const) },
      }),
  },
};
