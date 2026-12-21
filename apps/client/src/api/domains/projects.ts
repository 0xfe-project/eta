import type { ApiTransport } from "../transport";
import { keepPreviousData, queryOptions, skipToken } from "tanstack-query-nsh";
import { queryKeys } from "../keys";

export const projectsApi = {
  queries: {
    files: (
      transport: ApiTransport,
      projectId: string,
      options?: { enabled?: boolean },
    ) =>
      queryOptions({
        queryKey: queryKeys.projects.files(projectId),
        queryFn:
          projectId && options?.enabled !== false
            ? ({ signal }) =>
                transport.trpc.projects.files.query(
                  { projectId },
                  { context: { silent: true }, signal },
                )
            : skipToken,
        staleTime: 2_000,
        placeholderData: keepPreviousData,
        retry: false,
        meta: { errorPolicy: "silent" as const },
      }),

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

    prMetadata: (
      transport: ApiTransport,
      repo: string,
      number: number,
      options?: { enabled?: boolean },
    ) =>
      queryOptions({
        queryKey: queryKeys.projects.prMetadata(repo, number),
        queryFn:
          repo && number > 0 && options?.enabled !== false
            ? async () => {
                try {
                  const res = await transport.trpc.projects.prMetadata.query(
                    { repo, number },
                    { context: { silent: true } },
                  );
                  return res.pr;
                } catch {
                  // Progressive enhancement: older hosts without `projects.prMetadata` or offline.
                  return null;
                }
              }
            : skipToken,
        staleTime: 60_000,
        retry: false,
        meta: { errorPolicy: "silent" as const },
      }),
  },
};
