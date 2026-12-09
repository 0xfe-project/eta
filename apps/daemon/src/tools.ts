/**
 * The primary's tools, as a session on a daemon sees them.
 *
 * The tools a product adds to a session (reaching other members, the task board, memory,
 * publishing) belong to the product and need its database, so they cannot run here. The primary
 * sends their names, descriptions and schemas when it opens a session, and each is registered as a
 * tool whose execution is one call back to the primary, which runs the real tool for that session
 * and returns what it returned. The model cannot tell the difference, and nothing that decides
 * what a tool does is on this machine.
 *
 * Except the files: a parameter that names a directory (`ToolSpec.directories`) names one on this
 * machine, which the primary cannot read. Every runtime's call to a primary's tool ends here, eta's
 * own loop and the MCP server an external runtime is given alike, so this is where the directory
 * is read: here, by the rules the primary reads its own by (`listTree`), and sent ahead of the call
 * in pieces small enough for one frame each (`tool.upload`). The primary counts the bytes as they
 * arrive against its own limits; the ones in the spec only spare reading what would be refused.
 */
import type {
  DirectoryParameter,
  ToolSpec,
  UploadPiece,
} from "@eta/client-contracts";
import type { KernelTool, ToolCallInfo } from "@eta/core";
import type { Peer } from "./link/peer";
import { Buffer } from "node:buffer";
import {
  ARTIFACT_SELECTION_VERSION,
  UPLOAD_PIECE_BYTES,
} from "@eta/client-contracts";
import { toolError } from "@eta/harness";
import {
  artifactSelectionProblem,
  listTree,
  readTreeFile,
  TreeError,
} from "@eta/places";
import { LinkError } from "./link/peer";

/** A product tool's call may include its own work on this machine (reading files to publish). */
const TOOL_TIMEOUT_MS = 5 * 60 * 1000;

export function proxyTools(options: {
  session: string;
  /** The session's working directory, which a relative directory parameter is taken against. */
  cwd: string;
  specs: readonly ToolSpec[];
  peer: () => Peer | undefined;
}): KernelTool[] {
  return options.specs.map((spec) => {
    const tool: KernelTool & { parameters: unknown } = {
      name: spec.name,
      ...(spec.description === undefined
        ? {}
        : { description: spec.description }),
      parameters: spec.parameters,
      async execute(args: unknown, call: ToolCallInfo) {
        const peer = options.peer();
        if (peer === undefined || peer.lost) {
          throw new Error(
            `${spec.name} runs on the primary, and the primary is not reachable`,
          );
        }
        const timing = {
          timeoutMs: TOOL_TIMEOUT_MS,
          ...(call.signal === undefined ? {} : { signal: call.signal }),
        };
        const directories: Record<string, string> = {};
        const values = (args ?? {}) as Record<string, unknown>;
        const selection = spec.artifactSelection;
        if (selection) {
          if (selection.version !== ARTIFACT_SELECTION_VERSION)
            return toolError("upgrade this daemon to deliver artifacts");
          const problem = artifactSelectionProblem(values);
          if (problem !== undefined) return toolError(problem);
        }
        for (const parameter of selection?.oneOf ?? spec.directories ?? []) {
          const path = values[parameter.name];
          // Not given, or not a string: the primary's own check of the arguments says so.
          if (typeof path !== "string") continue;
          const upload = `${call.toolCallId}:${parameter.name}`;
          try {
            if (selection)
              await peer.call(
                "tool.upload",
                {
                  session: options.session,
                  name: spec.name,
                  parameter: parameter.name,
                  upload,
                  pieces: [],
                  begin: true,
                },
                timing,
              );
            await sendDirectory({
              peer,
              session: options.session,
              tool: spec.name,
              parameter,
              upload,
              cwd: options.cwd,
              path,
              timing,
              signal: call.signal,
            });
          } catch (error) {
            // Whatever arrived is of no use now.
            void peer
              .call(
                "tool.upload",
                {
                  session: options.session,
                  name: spec.name,
                  parameter: parameter.name,
                  upload,
                  pieces: [],
                  drop: true,
                },
                timing,
              )
              .catch(() => undefined);
            // The directory could not be read here, or the primary refused it (over its limits):
            // either way it is the tool's answer, said as the tool says its own refusals.
            if (
              error instanceof TreeError ||
              (error instanceof LinkError && error.kind === "remote")
            )
              return toolError(error.message);
            throw error;
          }
          directories[parameter.name] = upload;
        }
        return await peer.call(
          "tool.call",
          {
            session: options.session,
            name: spec.name,
            toolCallId: call.toolCallId,
            args,
            ...(Object.keys(directories).length === 0 ? {} : { directories }),
          },
          timing,
        );
      },
    };
    return tool;
  });
}

/**
 * Read a directory here and send its files to the primary, a file at a time, in calls of at most
 * `UPLOAD_PIECE_BYTES` raw bytes: small files share a call, a big one is cut across several. Only
 * one file is held in memory at a time.
 */
async function sendDirectory(input: {
  peer: Peer;
  session: string;
  tool: string;
  parameter: DirectoryParameter;
  upload: string;
  cwd: string;
  path: string;
  timing: { timeoutMs: number; signal?: AbortSignal };
  signal: AbortSignal | undefined;
}): Promise<void> {
  const { parameter } = input;
  const entries = await listTree(
    input.cwd,
    input.path,
    parameter,
    input.signal,
  );
  let pieces: UploadPiece[] = [];
  let held = 0;
  let sent = false;
  const flush = async (): Promise<void> => {
    // An empty directory is still an upload, one the call can name.
    if (pieces.length === 0 && sent) return;
    sent = true;
    const sending = pieces;
    pieces = [];
    held = 0;
    await input.peer.call(
      "tool.upload",
      {
        session: input.session,
        name: input.tool,
        parameter: parameter.name,
        upload: input.upload,
        pieces: sending,
      },
      input.timing,
    );
  };
  for (const entry of entries) {
    const bytes = await readTreeFile(entry, input.signal);
    let offset = 0;
    // An empty file is a piece too: it is a file of the directory.
    do {
      if (held >= UPLOAD_PIECE_BYTES) await flush();
      const take = Math.min(
        bytes.byteLength - offset,
        UPLOAD_PIECE_BYTES - held,
      );
      pieces.push({
        file: entry.name,
        size: bytes.byteLength,
        offset,
        data: Buffer.from(
          bytes.buffer,
          bytes.byteOffset + offset,
          take,
        ).toString("base64"),
      });
      held += take;
      offset += take;
    } while (offset < bytes.byteLength);
  }
  await flush();
}
