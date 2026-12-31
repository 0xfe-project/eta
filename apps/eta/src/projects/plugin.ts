/**
 * The `projects` plugin: directories on machines.
 *
 * A project is `machine + absolute path`, unique per machine. Making one checks the path is a
 * directory on that machine (for the primary, this filesystem); making one that exists returns
 * the one that exists. A project has no steward: that is each group's own (`conversations`).
 */
import type { ProjectView, PullRequestMetadata } from "@eta/client-contracts";
import type { WindowsPtyLoader } from "@eta/daemon";
import type { MachineHub } from "../machines/hub";
import type { MachineRecord, MachineStore } from "../machines/store";
import type { MediaService } from "../media";
import type { MachinePlaces } from "../places/on-machine";
import type { PlaceStore } from "../places/store";
import type { MachinePathPlace } from "./files";
import type { ProjectRecord, ProjectStore } from "./store";
import process from "node:process";
import { MANAGED_GROUP_DIR, managedGroupSlug } from "@eta/client-contracts";
import { terminalSize } from "@eta/daemon";
import { PlaceError } from "@eta/places";
import { transportOn } from "../machines/shell";
import { wireFailure } from "../places/on-machine";
import { Args, productPlugin, publish } from "../wire";
import {
  DEFAULT_DIRECTORY_LIMIT,
  DEFAULT_FILE_LIMIT,
  listProjectDirectory,
  listProjectFiles,
  readMachinePath,
  readProjectFile,
} from "./files";
import { ProjectTerminals } from "./terminals";

export interface ProjectsDeps {
  dataDir: string;
  machines: MachineStore;
  hub: MachineHub;
  projects: ProjectStore;
  /** Recent use, which making a project is. */
  places: PlaceStore;
  /** Paths are the machine's: `~`, drives and backslashes are answered there. */
  onMachine: MachinePlaces;
  changed: () => void;
  /** Where `node-pty` comes from on Windows (`./windows-pty.ts`). */
  windowsPty?: WindowsPtyLoader | undefined;
  /** Cached read-only lookup of GitHub PR metadata (`projects.prMetadata`). */
  prMetadata?: (input: {
    repo: string;
    number: number;
  }) => Promise<PullRequestMetadata | null>;
  /** Signed media URL issuer for streaming video previews. */
  media?: Pick<MediaService, "signFile"> | undefined;
}

/** Where a path named with a project (or none) is read: the project's machine and directory, or
 * the primary's home. */
function placeOf(
  deps: Pick<ProjectsDeps, "machines" | "projects">,
  projectId: string | undefined,
): { machine: MachineRecord; place: MachinePathPlace } {
  const project =
    projectId === undefined ? undefined : deps.projects.get(projectId);
  if (projectId !== undefined && project === undefined)
    throw new Error(`no such project: ${projectId}`);
  const machine =
    project === undefined
      ? deps.machines.primary()
      : deps.machines.get(project.machineId);
  if (machine === undefined) throw new Error("no such machine");
  return {
    machine,
    place: {
      machine: machine.name,
      ...(project === undefined ? {} : { base: project.path }),
      windows:
        machine.kind === "primary"
          ? process.platform === "win32"
          : machine.os === "win32",
    },
  };
}

/** Maximum slug allocation attempts before giving up on a saturated group folder. */
const MAX_MANAGED_ATTEMPTS = 24;

/** Ensure `parentPath/childName` exists as a directory on `machine` via `places`. */
async function ensureChildDirectory(
  deps: Pick<ProjectsDeps, "onMachine">,
  machine: MachineRecord,
  parentPath: string,
  childName: string,
): Promise<string> {
  const target = deps.onMachine.rules(machine).join(parentPath, childName);
  let found = await deps.onMachine.ask(machine, {
    op: "resolve",
    path: target,
  });
  if (!found.exists) {
    try {
      await deps.onMachine.ask(machine, {
        op: "mkdir",
        parent: parentPath,
        name: childName,
      });
    } catch (error) {
      if (!(error instanceof PlaceError) || error.failure.code !== "exists")
        throw error;
    }
    found = await deps.onMachine.ask(machine, { op: "resolve", path: target });
  }
  if (!found.directory) throw new PlaceError("not_directory", found.path);
  return found.path;
}

/** Ensure `<dataDir>/group` (primary) or `~/.eta/group` (remote daemon) exists on `machine`. */
async function ensureManagedGroupRoot(
  deps: Pick<ProjectsDeps, "dataDir" | "onMachine">,
  machine: MachineRecord,
): Promise<string> {
  if (machine.kind === "primary") {
    const root = await deps.onMachine.ask(machine, {
      op: "resolve",
      path: deps.dataDir,
    });
    if (!root.exists) throw new PlaceError("not_found", deps.dataDir);
    if (!root.directory) throw new PlaceError("not_directory", root.path);
    return await ensureChildDirectory(
      deps,
      machine,
      root.path,
      MANAGED_GROUP_DIR,
    );
  }
  const etaDir = await ensureChildDirectory(deps, machine, "~", ".eta");
  return await ensureChildDirectory(deps, machine, etaDir, MANAGED_GROUP_DIR);
}

export function projectsPlugin(deps: ProjectsDeps, applied: () => void) {
  const { machines, projects } = deps;

  /** What a client shows: the path as its machine writes it for a person (`~/Developer/eta`). */
  const viewOf = (project: ProjectRecord): ProjectView => {
    const machine = machines.get(project.machineId);
    return {
      ...project,
      display:
        machine === undefined
          ? project.path
          : deps.onMachine.rules(machine).display(project.path),
    };
  };

  const existing = (id: string): ProjectRecord => {
    const project = projects.get(id);
    if (project === undefined) throw new Error(`no such project: ${id}`);
    return project;
  };

  /** The machine a call names; the primary when it names none. */
  const machineOf = (args: Args): MachineRecord => {
    const machine =
      machines.get(
        args.optionalString("machineId") ?? machines.primary()?.id ?? "",
      ) ?? undefined;
    if (machine === undefined) throw new Error("no such machine");
    return machine;
  };

  return productPlugin(
    "projects",
    ({ wire }) => {
      // A person's shell, not a session tool: nothing an agent can call.
      const terminals = new ProjectTerminals({
        wire,
        hub: deps.hub,
        machine: (id) => machines.get(id),
        windowsPty: deps.windowsPty,
      });
      const offs = [
        publish(
          wire,
          "projects",
          { list: () => projects.list().map(viewOf) },
          { eager: true },
        ),

        wire.handle("projects", "create", async (call) => {
          const args = new Args(call);
          const machine = machineOf(args);
          const raw = args.string("path");
          // By the machine's own rules, there: `C:\\code` is a path on a Windows daemon, and
          // `~/x` is its home's, whatever this host runs on.
          let resolved;
          try {
            resolved = await deps.onMachine.ask(machine, {
              op: "resolve",
              path: raw,
            });
          } catch (error) {
            throw wireFailure(error, raw);
          }
          const path = resolved.path;

          const found = projects.byPath(machine.id, path);
          if (found !== undefined) {
            // Adding it again is asking for it: one that was put away comes back.
            const project = found.archived
              ? projects.update(found.id, { archived: false })!
              : found;
            deps.places.remember(machine.id, path);
            deps.changed();
            return { result: { project: viewOf(project), existed: true } };
          }
          if (!resolved.exists)
            throw wireFailure(new PlaceError("not_found"), path);
          if (!resolved.directory)
            throw wireFailure(new PlaceError("not_directory"), path);
          const name = args.optionalString("name")?.trim();
          const project = projects.create({
            machineId: machine.id,
            path,
            name:
              name === undefined || name === ""
                ? deps.onMachine.rules(machine).name(path)
                : name,
          });
          deps.places.remember(machine.id, path);
          deps.changed();
          return { result: { project: viewOf(project), existed: false } };
        }),

        wire.handle("projects", "createManaged", async (call) => {
          const args = new Args(call);
          const machine = machineOf(args);
          const rawName = args.optionalString("name")?.trim();
          const baseSlug = managedGroupSlug(rawName ?? "");
          let groupRoot: string;
          try {
            groupRoot = await ensureManagedGroupRoot(deps, machine);
          } catch (error) {
            throw wireFailure(error);
          }
          const rules = deps.onMachine.rules(machine);
          let created: { path: string; display: string } | undefined;
          let usedSlug = baseSlug;
          for (let attempt = 0; attempt < MAX_MANAGED_ATTEMPTS; attempt += 1) {
            const suffix = crypto.randomUUID().replace(/-/g, "").slice(0, 4);
            const candidate =
              attempt === 0 ? baseSlug : `${baseSlug}-${suffix}`;
            if (!rules.validName(candidate))
              throw wireFailure(new PlaceError("invalid"), candidate);
            const candidatePath = rules.join(groupRoot, candidate);
            const parent = rules.parent(candidatePath);
            if (parent === null || rules.key(parent) !== rules.key(groupRoot))
              throw wireFailure(new PlaceError("invalid"), candidatePath);
            // Never reuse a path belonging to any existing project (including archived ones).
            if (projects.byPath(machine.id, candidatePath) !== undefined)
              continue;
            try {
              created = await deps.onMachine.ask(machine, {
                op: "mkdir",
                parent: groupRoot,
                name: candidate,
              });
              usedSlug = candidate;
              break;
            } catch (error) {
              if (
                error instanceof PlaceError &&
                error.failure.code === "exists"
              )
                continue;
              throw wireFailure(error, candidatePath);
            }
          }
          if (created === undefined)
            throw wireFailure(new PlaceError("exists"), groupRoot);
          const project = projects.create({
            machineId: machine.id,
            path: created.path,
            name: rawName !== undefined && rawName !== "" ? rawName : usedSlug,
          });
          deps.places.remember(machine.id, created.path);
          deps.changed();
          return { result: { project: viewOf(project), existed: false } };
        }),

        wire.handle("projects", "update", (call) => {
          const args = new Args(call);
          const id = args.string("projectId");
          existing(id);
          const name = args.optionalString("name")?.trim();
          if (name === "") throw new Error("a project needs a name");
          const project = projects.update(id, {
            name,
            archived: args.optionalBoolean("archived"),
          })!;
          deps.changed();
          return { result: { project: viewOf(project) } };
        }),

        wire.handle("projects", "files", async (call) => {
          const args = new Args(call);
          const project = existing(args.string("projectId"));
          const machine = machines.get(project.machineId);
          if (machine === undefined) throw new Error("no such machine");
          return {
            result: await listProjectFiles(
              transportOn(machine, deps.hub),
              project.path,
              args.optionalInteger("limit") ?? DEFAULT_FILE_LIMIT,
            ),
          };
        }),

        wire.handle("projects", "directory", async (call) => {
          const args = new Args(call);
          const project = existing(args.string("projectId"));
          const machine = machines.get(project.machineId);
          if (machine === undefined) throw new Error("no such machine");
          return {
            result: await listProjectDirectory(
              transportOn(machine, deps.hub),
              project.path,
              args.optionalString("path") ?? "",
              args.optionalInteger("limit") ?? DEFAULT_DIRECTORY_LIMIT,
            ),
          };
        }),

        wire.handle("projects", "readPath", async (call) => {
          const args = new Args(call);
          const { machine, place } = placeOf(
            deps,
            args.optionalString("projectId"),
          );
          const content = await readMachinePath(
            transportOn(machine, deps.hub),
            place,
            args.string("path"),
            DEFAULT_DIRECTORY_LIMIT,
            deps.media
              ? ({ path, mime }) =>
                  deps.media!.signFile({ machineId: machine.id, path, mime })
              : undefined,
          );
          return {
            result: {
              machine: { id: machine.id, name: machine.name },
              ...content,
            },
          };
        }),

        wire.handle("projects", "readFile", async (call) => {
          const args = new Args(call);
          const project = existing(args.string("projectId"));
          const machine = machines.get(project.machineId);
          if (machine === undefined) throw new Error("no such machine");
          return {
            result: await readProjectFile(
              transportOn(machine, deps.hub),
              project.path,
              args.string("path"),
              deps.media
                ? ({ path, mime }) =>
                    deps.media!.signFile({ machineId: machine.id, path, mime })
                : undefined,
              {
                windows:
                  machine.kind === "primary"
                    ? process.platform === "win32"
                    : machine.os === "win32",
              },
            ),
          };
        }),

        wire.handle("projects", "prMetadata", async (call) => {
          const args = new Args(call);
          const repo = args.string("repo");
          const number = args.integer("number");
          const pr = deps.prMetadata
            ? await deps.prMetadata({ repo, number }).catch(() => null)
            : null;
          return { result: { pr } };
        }),

        // A person at the keyboard, not an agent. These stay out of the queue so a key is not
        // stuck behind another call. The shell runs on the project's machine: this one, or a
        // daemon's; an SSH machine has none (`ProjectTerminals`).
        wire.handle(
          "projects",
          "terminalOpen",
          async (call) => {
            const args = new Args(call);
            const project = existing(args.string("projectId"));
            const size = terminalSize(
              args.optionalInteger("cols"),
              args.optionalInteger("rows"),
            );
            return { result: await terminals.open(project, size) };
          },
          { unordered: true },
        ),
        wire.handle(
          "projects",
          "terminalList",
          async (call) => {
            const project = existing(new Args(call).string("projectId"));
            return { result: await terminals.list(project) };
          },
          { unordered: true },
        ),
        wire.handle(
          "projects",
          "terminalAttach",
          async (call) => ({
            result: await terminals.attach(new Args(call).string("terminalId")),
          }),
          { unordered: true },
        ),
        wire.handle(
          "projects",
          "terminalInput",
          async (call) => {
            const args = new Args(call);
            // `string` rejects a blank value, and Enter is a newline. The field
            // has to be present; what it contains, including whitespace, is the key.
            const data = args.optionalString("data");
            if (data === undefined)
              throw new Error("projects.terminalInput needs data");
            return {
              result: await terminals.input(args.string("terminalId"), data),
            };
          },
          { unordered: true },
        ),
        wire.handle(
          "projects",
          "terminalResize",
          async (call) => {
            const args = new Args(call);
            const size = terminalSize(
              args.integer("cols"),
              args.integer("rows"),
            );
            return {
              result: await terminals.resize(
                args.string("terminalId"),
                size.cols,
                size.rows,
              ),
            };
          },
          { unordered: true },
        ),
        wire.handle(
          "projects",
          "terminalClose",
          async (call) => ({
            result: await terminals.close(new Args(call).string("terminalId")),
          }),
          { unordered: true },
        ),
      ];
      return () => {
        terminals.dispose();
        for (const off of offs.splice(0)) off();
      };
    },
    applied,
  );
}
