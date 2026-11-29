/**
 * The file browser's reads (`projects.directory`, `projects.readFile`), on the project's machine.
 *
 * The reading itself is `@eta/daemon`'s: the primary runs it in this process for its own projects,
 * and a daemon runs the same code for its own behind the link call of the same name. A daemon from
 * before those calls answers `unknown method`, which is turned into what to do about it.
 */
import type {
  DaemonServiceParams,
  DaemonServiceResults,
} from "@eta/client-contracts";
import type { MachineHub } from "../machines/hub";
import type { MachineRecord } from "../machines/store";
import { LinkError, projectDirectory, projectFile } from "@eta/daemon";

type Browse = "projectDirectory" | "projectFile";

const local: {
  [M in Browse]: (
    params: DaemonServiceParams[M],
  ) => Promise<DaemonServiceResults[M]>;
} = { projectDirectory, projectFile };

/** How long a daemon may take over one directory or one preview. */
const TIMEOUT_MS = 15_000;

export async function browseOn<M extends Browse>(
  machine: MachineRecord,
  hub: MachineHub,
  method: M,
  params: DaemonServiceParams[M],
): Promise<DaemonServiceResults[M]> {
  if (machine.kind === "primary") return await local[method](params);
  if (machine.kind !== "daemon")
    throw new Error(`${machine.name} cannot be reached from this host yet`);
  const link = hub.link(machine.id);
  if (link === undefined)
    throw new Error(`${machine.name} is ${machine.status}`);
  try {
    return await link.daemon(method, params, { timeoutMs: TIMEOUT_MS });
  } catch (error) {
    if (
      error instanceof LinkError &&
      error.message === `unknown method: ${method}`
    )
      throw new Error(
        `the eta-daemon on ${machine.name} is too old to browse files: upgrade it`,
      );
    throw error;
  }
}
