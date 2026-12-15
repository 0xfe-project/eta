import type { EtaRawCallArgs } from "@eta/client-contracts";
import type { EtaAppRouter } from "@eta/client-contracts/trpc";
import type { CallFrame, ErrorProblem } from "@eta/client-wire-proto";
import type { OpContext } from "./registry";
import type { TransportDeps } from "./transport";
import type { WireService } from "./wire-service";
import { RPC_METHOD_KINDS, TRPC_PATH } from "@eta/client-contracts";
import { initTRPC, TRPCError } from "@trpc/server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { UnknownOpError } from "./registry";

export type { EtaAppRouter } from "@eta/client-contracts/trpc";

export interface EtaTrpcContext {
  wire: WireService;
  observe?: TransportDeps["observe"] | undefined;
  request: Request;
}

/**
 * The `problem` an error carries (a stable code and its params, for the client to translate), if
 * it has one. A plugin passes it through unchanged; the transport only forwards it.
 */
export function problemOf(error: unknown): ErrorProblem | undefined {
  if (typeof error !== "object" || error === null || !("problem" in error))
    return undefined;
  const { problem } = error as { problem: unknown };
  if (
    typeof problem !== "object" ||
    problem === null ||
    typeof (problem as { code?: unknown }).code !== "string"
  )
    return undefined;
  return problem as ErrorProblem;
}

const t = initTRPC.context<EtaTrpcContext>().create({
  errorFormatter({ shape, error }) {
    const etaProblem = problemOf(error.cause);
    const etaUnknownOp = error.cause instanceof UnknownOpError;
    return {
      ...shape,
      data: {
        ...shape.data,
        ...(etaProblem === undefined ? {} : { etaProblem }),
        ...(etaUnknownOp ? { etaUnknownOp: true as const } : {}),
      },
    };
  },
});

async function dispatchViaWire(
  ctx: EtaTrpcContext,
  target: string,
  action: string,
  args: unknown,
): Promise<unknown> {
  const started = performance.now();
  const call: CallFrame = {
    op: "call",
    target,
    action,
    ...(args === undefined ? {} : { args }),
  };
  const opContext: OpContext = {
    reply: (frame) => {
      // HTTP calls have no dedicated socket stream; fan out event frames (e.g. billing progress)
      // through the wire service so active subscribers still receive them.
      if (frame.type === "event") ctx.wire.broadcast(frame);
    },
  };
  try {
    const outcome = await ctx.wire.dispatch(call, opContext);
    if (outcome.broadcast !== undefined) ctx.wire.broadcast(outcome.broadcast);
    return outcome.result;
  } catch (error) {
    const message =
      error instanceof UnknownOpError || error instanceof Error
        ? error.message
        : String(error);
    ctx.observe?.({
      kind: "failed",
      socket: 0,
      target,
      action,
      error: message,
      thrown: error,
      durationMs: performance.now() - started,
    });
    if (error instanceof UnknownOpError) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message,
        cause: error,
      });
    }
    throw new TRPCError({
      code: "BAD_REQUEST",
      message,
      cause: error,
    });
  }
}

function parseRawCallArgs(value: unknown): EtaRawCallArgs {
  if (typeof value !== "object" || value === null) {
    throw new Error("raw call input must be an object");
  }
  const { target, action, args } = value as {
    target?: unknown;
    action?: unknown;
    args?: unknown;
  };
  if (typeof target !== "string" || target === "") {
    throw new Error("raw call input requires a non-empty target");
  }
  if (typeof action !== "string" || action === "") {
    throw new Error("raw call input requires a non-empty action");
  }
  return args === undefined ? { target, action } : { target, action, args };
}

/**
 * Builds the `@trpc/server` router programmatically from `RPC_METHOD_KINDS`, delegating every
 * procedure directly into `WireService.dispatch` without altering any Cordis plugin.
 */
export function createEtaTrpcRouter(): EtaAppRouter {
  const routerRecord: Record<string, unknown> = {};
  const passthroughInput = (value: unknown): unknown => value;

  for (const [target, actions] of Object.entries(RPC_METHOD_KINDS)) {
    const targetRecord: Record<string, unknown> = {};
    for (const [action, kind] of Object.entries(actions)) {
      targetRecord[action] =
        kind === "query"
          ? t.procedure
              .input(passthroughInput)
              .query(({ ctx, input }) =>
                dispatchViaWire(ctx, target, action, input),
              )
          : t.procedure
              .input(passthroughInput)
              .mutation(({ ctx, input }) =>
                dispatchViaWire(ctx, target, action, input),
              );
    }
    routerRecord[target] = t.router(targetRecord as never);
  }

  // Uses `_raw.dispatch` rather than `_raw.call` because @trpc/server forbids `call` as a
  // reserved word in `t.router(...)`.
  routerRecord._raw = t.router({
    dispatch: t.procedure
      .input(parseRawCallArgs)
      .mutation(({ ctx, input }) =>
        dispatchViaWire(ctx, input.target, input.action, input.args),
      ),
  });

  return t.router(routerRecord as never) as unknown as EtaAppRouter;
}

/** Creates the Fetch API handler mounted at `/trpc` inside `serveWire`. */
export function createEtaTrpcHandler(
  deps: Pick<TransportDeps, "wire" | "observe">,
): (request: Request) => Promise<Response> {
  const router = createEtaTrpcRouter();
  return (request) =>
    fetchRequestHandler({
      endpoint: TRPC_PATH,
      req: request,
      router,
      createContext: ({ req }) => ({
        wire: deps.wire,
        observe: deps.observe,
        request: req,
      }),
      responseMeta: () => ({
        headers: {
          "cache-control": "no-store",
        },
      }),
    });
}
