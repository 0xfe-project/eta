import type { QueryClient } from "@tanstack/query-core";
import type { JSX } from "nsh";
import { cleanup, untracked } from "nsh";
import { useHost } from "../services/host";
import { createScopedQueryClient, QueryClientCtx } from "./client";

/** Provides a host-origin-scoped `QueryClient` to descendant components. */
export function QueryProvider(props: {
  host?: ReturnType<typeof useHost>;
  client?: () => QueryClient;
  children?: JSX.Element;
}) {
  if (props.client) {
    const initial = untracked(props.client);
    initial.mount();
    cleanup(() => initial.unmount());
    return (
      <QueryClientCtx.Provider value={props.client}>
        {props.children}
      </QueryClientCtx.Provider>
    );
  }
  const host = props.host ?? useHost();
  const scoped = createScopedQueryClient(host);
  cleanup(() => scoped.dispose());
  return (
    <QueryClientCtx.Provider value={scoped}>
      {props.children}
    </QueryClientCtx.Provider>
  );
}
