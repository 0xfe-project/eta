/**
 * The file browser's reads (`projects.directory`, `projects.readFile`), on the project's machine.
 *
 * The reading itself is `@eta/daemon`'s: the primary runs it in this process for its own projects,
 * and a daemon runs the same code for its own behind the `projectFiles` call. A daemon from before
 * that call answers `unknown method`, which is turned into what to do about it.
 */
import type {
  ProjectDirectoryListing,
  ProjectFileContent,
  ProjectFileRequest,
} from "@eta/client-contracts";
import type { MachineHub } from "../machines/hub";
import type { MachineRecord } from "../machines/store";
import { LinkError, serveProjectFiles } from "@eta/daemon";

/** How long a daemon may take over one directory or one preview. */
const TIMEOUT_MS = 15_000;

async function onMachine(
  machine: MachineRecord,
  hub: MachineHub,
  request: ProjectFileRequest,
): Promise<ProjectDirectoryListing | ProjectFileContent> {
  if (machine.kind === "primary") return await serveProjectFiles(request);
  if (machine.kind !== "daemon")
    throw new Error(`${machine.name} cannot be reached from this host yet`);
  const link = hub.link(machine.id);
  if (link === undefined)
    throw new Error(`${machine.name} is ${machine.status}`);
  try {
    return await link.daemon("projectFiles", request, {
      timeoutMs: TIMEOUT_MS,
    });
  } catch (error) {
    if (
      error instanceof LinkError &&
      error.message.includes("unknown method: projectFiles")
    )
      throw new Error(
        `the eta-daemon on ${machine.name} is too old to browse files: upgrade it`,
      );
    throw error;
  }
}

export async function projectDirectoryOn(
  machine: MachineRecord,
  hub: MachineHub,
  root: string,
  path: string,
  limit: number,
): Promise<ProjectDirectoryListing> {
  return (await onMachine(machine, hub, {
    action: "directory",
    root,
    path,
    limit,
  })) as ProjectDirectoryListing;
}

export async function projectFileOn(
  machine: MachineRecord,
  hub: MachineHub,
  root: string,
  path: string,
): Promise<ProjectFileContent> {
  return (await onMachine(machine, hub, {
    action: "readFile",
    root,
    path,
  })) as ProjectFileContent;
}
