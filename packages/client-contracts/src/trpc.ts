import type { ErrorProblem } from "@eta/client-wire-proto";
import type {
  TRPC_ERROR_CODE_NUMBER,
  TRPCBuiltRouter,
  TRPCDefaultErrorData,
  TRPCErrorShape,
  TRPCMutationProcedure,
  TRPCQueryProcedure,
} from "@trpc/server";
import type {
  EtaRawCallArgs,
  EtaRawCallResult,
  RpcAction,
  RpcArgs,
  RpcKind,
  RpcResult,
  RpcTarget,
} from "./rpc";

export { TRPC_PATH } from "./link";
export type { ErrorProblem } from "@eta/client-wire-proto";

/** Error `data` attached by Eta's tRPC `errorFormatter` so HTTP callers preserve `ErrorProblem`. */
export interface EtaTrpcErrorData extends TRPCDefaultErrorData {
  etaProblem?: ErrorProblem | undefined;
  etaUnknownOp?: true | undefined;
}

/** Formatted tRPC error payload returned by Eta hosts over `/trpc`. */
export interface EtaTrpcErrorShape extends TRPCErrorShape<EtaTrpcErrorData> {
  code: TRPC_ERROR_CODE_NUMBER;
  message: string;
  data: EtaTrpcErrorData;
}

export interface EtaTrpcRootTypes {
  ctx: object;
  meta: object;
  errorShape: EtaTrpcErrorShape;
  transformer: false;
}

type EtaProcedure<T extends RpcTarget, A extends RpcAction<T>> =
  RpcKind<T, A> extends "query"
    ? TRPCQueryProcedure<{
        input: RpcArgs<T, A>;
        output: RpcResult<T, A>;
        meta: object;
        errorShape: EtaTrpcErrorShape;
      }>
    : TRPCMutationProcedure<{
        input: RpcArgs<T, A>;
        output: RpcResult<T, A>;
        meta: object;
        errorShape: EtaTrpcErrorShape;
      }>;

type EtaBuiltInRouterRecord = {
  [T in RpcTarget]: {
    [A in RpcAction<T>]: EtaProcedure<T, A>;
  };
};

/** Router record type matching `packages/eta-server`'s programmatic `@trpc/server` router. */
export type EtaRouterRecord = EtaBuiltInRouterRecord & {
  _raw: {
    dispatch: TRPCMutationProcedure<{
      input: EtaRawCallArgs;
      output: EtaRawCallResult;
      meta: object;
      errorShape: EtaTrpcErrorShape;
    }>;
  };
};

/** Zero-runtime tRPC router contract shared between `@eta/server` and `@eta/client`. */
export type EtaAppRouter = TRPCBuiltRouter<EtaTrpcRootTypes, EtaRouterRecord>;
