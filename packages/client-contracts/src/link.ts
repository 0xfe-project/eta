import type { AcpAgentView, AcpTestResult } from "./acp";
import type { PromptImage } from "./operations";
import type { MachinePlaceOp, MachinePlaceReply } from "./places/types";
import type {
  AgentRuntimeAccount,
  AgentRuntimeInfo,
  AgentRuntimeModel,
  ProcessStep,
  ToolActivity,
} from "./product";

/**
 * The link between the primary and a machine that runs the daemon.
 *
 * One outbound WebSocket, dialed by the daemon, carrying three kinds of traffic in a JSON
 * envelope:
 *
 * - `pipe`: the eta wire protocol. The daemon is a pipe server (it hosts the sessions that run on
 *   its machine) and the primary is its client, so frames go primary to daemon as client frames
 *   (call, subscribe, unsubscribe) and daemon to primary as server frames (hello, reply, state,
 *   event, error). Nothing here knows what those frames say.
 * - `svc`: calls the other way round, which the primary answers. The daemon has no provider keys,
 *   no database and no product plugins, so it asks the primary to generate with a model, to run
 *   a product tool, and to hear about a question. A call has an id, may stream events back, may
 *   be cancelled, and is never replayed: a call cut by a lost link fails as an unknown outcome.
 * - `ctl`: the link itself: who you are talking to, whether the machine has been approved, and
 *   heartbeats.
 *
 * Everything is bounded: a frame, the calls in flight, how long a call may take, how long the
 * other side may be silent.
 */

/** Where a daemon dials, and where it trades an install code for a credential. */
export const LINK_PATH = "/machines/connect";
export const ENROLL_PATH = "/machines/enroll";
/**
 * Where a daemon fetches its build from the primary: `<path>/<platform>`, with its device
 * credential, as on the link. A primary that has the builds on its own disk (run from source, or
 * installed from a checkout) serves them here. A released host does not carry them: it names the
 * release's file in `upgrade` and the daemon fetches that itself. A daemon too old to know that
 * still asks here, and the released host then fetches the file for it.
 */
export const DAEMON_DOWNLOAD_PATH = "/machines/daemon";
/**
 * What a new machine runs to install itself: `curl -fsSL <primary>/machines/install.sh?code=<code> | sh`.
 * The script fetches the build from the host's release, or from `INSTALL_DOWNLOAD_PATH/<platform>?code=<code>`
 * when the host has the builds on its own disk; both paths answer only while the install code is
 * good, and neither uses it up (registering does).
 */
export const INSTALL_SCRIPT_PATH = "/machines/install.sh";
export const INSTALL_DOWNLOAD_PATH = "/machines/install";
/** Unauthenticated read-only identity probe (`GET`/`HEAD`) returning `{ hostId }`. */
export const WELL_KNOWN_HOST_PATH = "/.well-known/eta/host";
/**
 * What a host that stopped at its database answers, while its service keeps it on its port.
 * `/up` says so to anyone, with the kind alone and status 503; this path adds the host's own words
 * and how to run it there, behind the token where the host has one.
 */
export const DATABASE_FAILURE_PATH = "/database-failure";

/** The body of both: `detail` and `program` only from `DATABASE_FAILURE_PATH`. */
export interface HostDatabaseFailure {
  failure: "database";
  /** `notadb`, `corrupt`, `migration`, `disk` or `rolledback`. */
  kind: string;
  detail?: string;
  /** How to run that host from a terminal on its computer. */
  program?: string;
}

/** Same-origin `POST` endpoint that trades a Bearer token for the session cookie (`204 No Content`). */
export const AUTH_SESSION_PATH = "/auth/session";
/** tRPC HTTP endpoint mounted alongside `/ws` on hosts whose `hello` advertises `trpc: true`. */
export const TRPC_PATH = "/trpc";
/** Header on `/.well-known/eta/host` (`"1"`) enabling cold-start tRPC capability discovery before `/ws`. */
export const TRPC_CAPABILITY_HEADER = "x-eta-trpc";

/**
 * The link's own version: what both sides must agree on to talk at all. It moves only when a
 * change would break an older peer; a daemon that reports none speaks version 1.
 */
export const LINK_PROTOCOL = 1;

/** A daemon's platform, as `<os>-<arch>` in Node's spelling: `linux-x64`, `darwin-arm64`. */
export type DaemonPlatform = `${string}-${string}`;

/**
 * How a daemon was started, which decides whether it can replace itself: only a compiled binary
 * that a service manager brings back up after it exits can.
 */
export type DaemonInstall = "service" | "binary" | "source";

export const LINK_LIMITS = {
  /** The largest text frame either side accepts, in bytes. */
  maxFrameBytes: 8 * 1024 * 1024,
  /** Target payload size of each chunk envelope (`data` bytes) when splitting oversized envelopes. */
  chunkBytes: 4 * 1024 * 1024,
  /** The largest logical envelope either side will send or reassemble across chunks, in bytes. */
  maxMessageBytes: 64 * 1024 * 1024,
  /** Maximum number of concurrent inbound chunked envelopes being reassembled. */
  maxInFlightChunks: 8,
  /** Calls one side will have running for the other at once. */
  maxInFlight: 64,
  /** How long an ordinary call may take. */
  callTimeoutMs: 30_000,
  /** How long a run (a whole turn on the daemon) may take. */
  runTimeoutMs: 2 * 60 * 60 * 1000,
  /** How often the daemon speaks when nothing else does. */
  heartbeatMs: 15_000,
  /** How long either side waits in silence before it calls the link dead. */
  silenceMs: 45_000,
} as const;

/** WebSocket close codes this link uses (4000 to 4999 are free for applications). */
export const LINK_CLOSE = {
  tooBig: 1009,
  /** A newer connection from the same device took this one's place. */
  superseded: 4001,
  /** The device was revoked. */
  revoked: 4003,
  /** The other side went silent. */
  silent: 4004,
  /** The protocol was broken. */
  protocol: 4005,
} as const;

export type LinkEnvelope =
  | { ch: "pipe"; frame: unknown }
  | { ch: "svc"; msg: SvcMessage }
  | { ch: "ctl"; msg: CtlMessage }
  | { ch: "chunk"; id: string; index: number; total: number; data: string };

export type SvcMessage =
  | { op: "call"; id: string; method: string; params?: unknown }
  | { op: "event"; id: string; event: unknown }
  | { op: "reply"; id: string; ok: true; result?: unknown }
  | { op: "reply"; id: string; ok: false; error: string }
  | { op: "cancel"; id: string }
  | { op: "notify"; method: string; params?: unknown };

export type CtlMessage =
  /** From the primary, first: which machine this is, which connection, and whether it is in. */
  | {
      op: "welcome";
      machineId: string;
      epoch: number;
      status: "pending" | "approved";
      chunked?: boolean;
      maxMessageBytes?: number;
    }
  /** From the primary, once a pending machine has been approved. */
  | { op: "approved" }
  | { op: "ping" }
  | { op: "pong" };

/** What a daemon says about itself when it enrols. */
export interface EnrollRequest {
  code: string;
  /** SHA-256 of the device secret, lowercase hex: the fingerprint both sides show. */
  fingerprint: string;
  hostname: string;
  home: string;
  os: string;
}
export interface EnrollResponse {
  machineId: string;
}

/** The facts a machine reports about itself. */
export interface MachineFacts {
  hostname: string;
  home: string;
  os: string;
  /** The daemon's build: equal to the primary's daemon build when it is current. */
  version: string;
  /** `LINK_PROTOCOL` as the daemon knows it; absent on daemons older than the field (1). */
  protocol?: number;
  platform?: DaemonPlatform;
  install?: DaemonInstall;
  chunked?: boolean;
  maxMessageBytes?: number;
}

/**
 * What the daemon can be asked over the pipe, beyond the `sessions.*` actions every eta server
 * has: `machine.<action>` calls. They are quick ones. The pipe applies a connection's frames in
 * order, so anything that can take long (a run, a script) is a `svc` call instead
 * (`DaemonServiceParams`), which runs alongside.
 */
export interface MachineActionArgs {
  info: Record<string, never>;
  /**
   * Bring the session of one agent in a conversation in line with the agent, creating it when
   * `session` is not given. The agent's words, the tools it has and the model it uses are the
   * primary's, so they come with the call.
   */
  open: OpenSessionArgs;
  /** Tell the daemon about models it may be asked to switch to (definitions, no credentials). */
  catalog: { models: ModelSpec[] };
  /** What the session is configured with now. */
  config: { session: string };
  /** How far the session's journal has got: what its next run writes comes after this. */
  lastSeq: { session: string };
  /**
   * Let the session's idle external runtime process go, keeping its journal and its id: the next
   * run resumes the same conversation (`RuntimeRelease`). Never opens a session to do so.
   */
  release: { session: string };
  /** Which of these commands are on the machine's PATH (what plugins say they need). */
  which: { commands: string[] };
  /** Legacy rolling-upgrade compatibility only: new primary hosts never call `pluginHave`. */
  pluginHave: { hashes: string[] };
  /** Legacy rolling-upgrade compatibility only: new primary hosts never copy plugin files via `pluginPut`. */
  pluginPut: { hash: string; files: PluginFileChunk[]; done: boolean };
}
export interface MachineActionResults {
  info: MachineFacts;
  open: { session: string };
  catalog: Record<string, never>;
  /**
   * `input` is what the session's own model layer says the configured model takes (an eta
   * session's provider catalogue, a runtime session's runtime catalogue; an undeclared input
   * counts as text-only, the way the request model defaults it). `null` when the layer resolves
   * no such model, and daemons older than the field omit it — the caller falls back to its own
   * catalogue either way.
   */
  config: {
    model: string | undefined;
    thinkingLevel: string;
    input?: readonly string[] | null;
  };
  lastSeq: { seq: number };
  release: RuntimeRelease;
  which: { found: string[] };
  pluginHave: { missing: string[] };
  pluginPut: Record<string, never>;
}

/**
 * What came of asking for a session's runtime process to be let go.
 * - `released`: the process is gone; the session (journal, id, the runtime's own conversation) is
 *   kept, and its next run resumes it.
 * - `none`: no runtime process was up for it (eta's own loop, a session not open, one let go
 *   already).
 * - `background`: the runtime still runs tasks in the background for the agent, which would die
 *   with the process: it is kept.
 * - `kept`: the runtime kept it: a run, a compaction or a turn of its own is under way, or it could
 *   not resume the conversation afterwards.
 */
export type RuntimeRelease =
  | { kind: "released" }
  | { kind: "none" }
  | { kind: "background"; pending: number }
  | { kind: "kept" };

/** A daemon build as a release publishes it: the executable gzipped, and what the file must be. */
export interface DaemonAsset {
  url: string;
  sha256: string;
  size: number;
}

/** What the primary asks of the daemon that may take a while (`svc` calls). */
export interface DaemonServiceParams {
  skillFiles: import("./skill-files").SkillFileRequest;
  /** Give the session some words as its next run and wait until it is quiet. */
  run: {
    session: string;
    text: string;
    images?: PromptImage[];
    /** Stream low-frequency liveness events back while the run is in flight. */
    activity?: boolean;
  };
  /**
   * After a `run`: wait while the session's runtime still runs work in the background for the
   * agent, until the runtime opens its own turn on that work's end and that turn ends, the work
   * ends with no turn, or `limitMs` passes. Cancelling the call ends the wait (`called`) and leaves
   * a turn already going to run on. Events say when the runtime's turn began
   * (`{ kind: "following" }`) and, with `activity`, its liveness (`DaemonRunEvent`). A daemon older
   * than this call answers `unknown method`: its sessions report no background work.
   */
  backgrounded: { session: string; limitMs: number; activity?: boolean };
  /** Run a script on the machine, the way the SSH transport does. */
  exec: { script: string; inputBase64?: string; timeoutMs?: number };
  /**
   * Replace yourself with this build: fetch it, check it is these bytes (`sha256` is the
   * executable's) and that it runs and says this version, swap it in keeping the old one, and exit
   * for the service manager to start the new one. A daemon that cannot (not a service, not a
   * compiled binary) refuses.
   *
   * With `asset` the build is a file of the primary's release, gzipped: the daemon fetches that
   * address itself, with no credential, and checks the file before unpacking it. Without, it
   * fetches the executable from the primary, `DAEMON_DOWNLOAD_PATH/<platform>`.
   */
  upgrade: { version: string; sha256: string; asset?: DaemonAsset };
  /**
   * Stop and unregister this machine's own daemon service (launchd agent / systemd user unit),
   * after answering this call: the primary removes the machine and its link right away, so the
   * reply has to be on its way before the service manager stops this process. The daemon's data
   * directory (`~/.eta`) and executable stay on the machine. A daemon not run by a service
   * refuses (`unsupported`).
   */
  stopService: Record<string, never>;
  /** The external agent runtimes this machine has, with their models; `fresh` asks them again. */
  runtimes: { fresh?: boolean };
  /** Probe a single ACP model's `thought_level` options on this machine and restore its initial model. */
  probeRuntimeModel: { runtime: string; modelId: string };
  /** One of this machine's runtimes' sign-in and plan usage, as it reports them. */
  runtimeAccount: { runtime: string };
  /**
   * Only the plan usage of one of this machine's runtimes, with the CLI's own read-only usage
   * query: no sign-in status query, which some CLIs answer by renewing their sign-in. Absent
   * (`null`) for a runtime that has no usage query.
   */
  runtimeUsage: { runtime: string };
  /**
   * The ACP agents in this machine's own `~/.eta/acp.json`, as the settings page shows them: as
   * known now, or (`settled`) once every look under way has finished. A file that cannot be read
   * whole is an error saying so.
   */
  acpList: { settled?: boolean };
  /**
   * Add (no `previousId`), change or rename an ACP agent in this machine's file. Whether an agent
   * still runs on the old id is the primary's to check first; the daemon does not know agents.
   */
  acpSave: { agent: unknown; previousId?: string };
  acpDelete: { id: string };
  /** Start a configuration here, saved or not, and shake hands. */
  acpTest: { agent: unknown };
  /**
   * Answer a question about this machine's directories with `@eta/places`, the code the primary
   * runs for its own. A clone streams its progress as events and stops when the call is cancelled.
   */
  places: MachinePlaceOp;
  /**
   * A person's shell on this machine (`TerminalSet` in `@eta/daemon`). It belongs to the daemon,
   * not to the call: it runs until it exits or is closed, whoever is watching. `tag` is what the
   * primary finds it again by (the project). Output and the end of a shell come back as
   * notifications, `terminal.data` and `terminal.exit` (`DaemonTerminalNotices`).
   */
  terminalOpen: { tag: string; cwd: string; cols?: number; rows?: number };
  terminalList: { tag: string };
  /** What the shell kept of its output, to draw the screen again. */
  terminalAttach: { terminalId: string };
  terminalInput: { terminalId: string; data: string };
  terminalResize: { terminalId: string; cols: number; rows: number };
  terminalClose: { terminalId: string };
}

/** One terminal on a machine. */
export interface MachineTerminal {
  terminalId: string;
  tag: string;
  open: boolean;
  code: number | null;
  startedAt: number;
}

/** What the daemon tells the primary about its terminals, unasked (`notify`). */
export interface DaemonTerminalNotices {
  /** Output; `end` is where it ends, in characters since the shell started. */
  "terminal.data": { terminalId: string; text: string; end: number };
  "terminal.exit": { terminalId: string; code: number | null };
}

/** Evidence that a remote run is alive, streamed while it is in flight. */
export interface DaemonRunEvent {
  kind: "tool-start" | "tool-update" | "tool-end" | "message";
}

/** What `backgrounded` streams: the runtime's own turn began, then that turn's liveness. */
export type DaemonBackgroundEvent = { kind: "following" } | DaemonRunEvent;

/**
 * What came of waiting on a session's background work after its run (`backgrounded`).
 * - `none`: nothing runs in the background; the session is as done as its run.
 * - `turn`: the runtime opened a turn of its own (the work ended) and this is how it went.
 * - `quiet`: the work ended with no turn after it, or the wait reached its limit.
 * - `called`: the waiter ended the wait.
 */
export type Backgrounded =
  | { kind: "none" }
  | { kind: "turn"; outcome: RunOutcome }
  | { kind: "quiet" }
  | { kind: "called" };

/** What a daemon says to `stopService`: accepted (it stops itself a moment later) or why not. */
export type DaemonServiceStopResult =
  | { ok: true }
  | { ok: false; reason: string; unsupported?: boolean };

export interface DaemonServiceResults {
  skillFiles: import("./skill-files").SkillFileResult;
  run: RunOutcome;
  backgrounded: Backgrounded;
  upgrade: { ok: true } | { ok: false; reason: string };
  stopService: DaemonServiceStopResult;
  runtimes: { runtimes: AgentRuntimeInfo[] };
  probeRuntimeModel: {
    model: AgentRuntimeModel | null;
    models: AgentRuntimeModel[];
  };
  runtimeAccount: AgentRuntimeAccount;
  runtimeUsage: { usage: AgentRuntimeAccount["usage"] | null };
  acpList: { agents: AcpAgentView[] };
  acpSave: AcpAgentView;
  acpDelete: Record<string, never>;
  acpTest: AcpTestResult;
  places: MachinePlaceReply;
  terminalOpen: MachineTerminal;
  terminalList: { terminals: MachineTerminal[] };
  /** `null` when the daemon has no such terminal (it ended, or the daemon started again). */
  terminalAttach: {
    text: string;
    end: number;
    open: boolean;
    code: number | null;
  } | null;
  terminalInput: { ok: boolean };
  terminalResize: { ok: boolean };
  terminalClose: { closed: boolean };
  exec: {
    code: number;
    stdout: string;
    stderr: string;
    timedOut?: boolean;
    aborted?: boolean;
  };
}

/** A tool the primary offers a remote session; the daemon registers one that calls back. */
export interface ToolSpec {
  name: string;
  description?: string;
  /** A JSON schema. */
  parameters: unknown;
  /**
   * String parameters that name a directory on the session's machine. The primary cannot read
   * that machine's disk, so the daemon reads each directory there (`listTree` in `@eta/places`, with
   * these limits), sends its files ahead of the call (`tool.upload`) and names the upload in
   * `tool.call`'s `directories`. A daemon that does not know this field sends the path alone,
   * and the tool says it cannot read it.
   */
  directories?: DirectoryParameter[];
}

/** A parameter of a tool that names a directory to hand over, and what that directory may hold. */
export interface DirectoryParameter {
  /** The parameter's name in the tool's arguments. */
  name: string;
  /** At most this many files. */
  files: number;
  /** At most this many bytes in all, counted as stored, not as encoded for the link. */
  bytes: number;
  /** What a refusal calls the directory: "a site may have at most 5000 files". */
  label: string;
  /** Said after "<path> is not a directory: ". */
  hint?: string;
}

/**
 * Raw bytes of one `tool.upload` call at most. Base64 makes them 4/3 as many on the wire, so a call
 * stays in one frame (`LINK_LIMITS.maxFrameBytes`), whatever the size of the directory.
 */
export const UPLOAD_PIECE_BYTES = 4 * 1024 * 1024;

/** A piece of a file of a directory being handed over. */
export interface UploadPiece {
  /** The file's relative path in the directory, with `/` separators. */
  file: string;
  /** The whole file's size in bytes. */
  size: number;
  /** Where in the file this piece starts. */
  offset: number;
  /** The piece, base64. */
  data: string;
}

/** A model, as the daemon needs to know it: nothing that reaches a provider. */
export type ModelSpec = Record<string, unknown> & {
  id: string;
  provider: string;
  /** What the model was asked for by, when that is not its own name (a placeholder, an alias). */
  lookup?: { provider: string; id: string };
};

/** Legacy chunk shape kept for rolling-upgrade wire compatibility with older primary hosts. */
interface PluginFileChunk {
  path: string;
  executable: boolean;
  append: boolean;
  base64: string;
}

/** Built-in `Eta Platform` baseline rules and skill manifest forwarded on `machine.open` (no Host paths). */
export interface OpenSessionEtaPlatform {
  baseline?: readonly string[];
  skills?: readonly { name: string; description: string }[];
}

/** One MCP server as a session's runtime attaches it (oar's `McpServer`). */
export type SessionMcpServer =
  | {
      name: string;
      command: string;
      args?: string[];
      env?: Record<string, string>;
    }
  | {
      name: string;
      type: "http";
      url: string;
      headers?: Record<string, string>;
    };

/**
 * Legacy plugin payload kept for rolling-upgrade wire compatibility with older primary hosts.
 * New primary hosts execute plugins centrally via Host `eta_plugin` and omit `OpenSessionArgs.plugins`.
 */
interface OpenedPlugin {
  name: string;
  hash: string;
  servers: Record<
    string,
    { env?: Record<string, string>; headers?: Record<string, string> }
  >;
}

/** A value to take out of what a session keeps and what it sends to a model. */
export interface Redaction {
  value: string;
  /** What stands in its place. */
  label: string;
}

export interface OpenSessionArgs {
  /** Reopen this session; absent means make a new one. */
  session?: string;
  cwd: string;
  title: string;
  agentId: string;
  conversationId: string;
  /**
   * The external runtime the session runs on (`claude`, `codex`, ...), on the daemon's machine;
   * absent means eta's own loop. A session on another runtime than this is made again.
   */
  runtime?: string;
  /** `provider:modelId` (`runtime:modelId` on an external runtime). */
  model?: string;
  thinkingLevel?: string;
  persona?: string;
  /** Who the agent is and what it was told; the daemon puts it in the platform section. */
  agentPrompt: string;
  /** What the prompt and persona were read from; a session opened with another is reopened. */
  stamp: string;
  /** The persona cards the user keeps on the primary; the daemon has its own and builtin ones. */
  personaCards?: { id: string; name: string; content: string }[];
  /** The model's definition, so the daemon can resolve it without a catalog. */
  modelSpec?: ModelSpec;
  tools: ToolSpec[];
  /** Built-in `Eta Platform` baseline rules and skill manifest without Host filesystem paths. */
  etaPlatform?: OpenSessionEtaPlatform;
  /** Legacy rolling-upgrade compatibility only: new primary hosts omit this and route plugins via Host `eta_plugin`. */
  plugins?: OpenedPlugin[];
  /**
   * More MCP servers for a session on an external runtime, as the runtime takes them: the agent's
   * ready Composio toolkits, which are no files and so are no `plugins`. A header here is a
   * secret, and stays in the daemon's memory like a plugin's. The daemon attaches them after the
   * plugins' servers and leaves out one whose name is taken. Absent from a primary that does not
   * send them; a daemon that does not know the field ignores it.
   */
  mcpServers?: SessionMcpServer[];
  /** The secrets a session on eta's own loop must not pass on; kept in memory. */
  redactions?: Redaction[];
}

export interface RunOutcome {
  status: "completed" | "aborted" | "failed";
  error?: string;
  /** The provider or host's classified failure, when the run had one. */
  failure?: RunFailureView | undefined;
  text: string;
  thinking: string;
  /** The tool calls the run made, shortened for the reply's row; absent when there were none. */
  activity?: ToolActivity[];
  /** Its thoughts, words and calls in order; absent from a daemon too old to say. */
  process?: ProcessStep[];
  /**
   * What each assistant message of the run used, as its transcript tells it: only for a session on
   * an external runtime (Claude Code, Codex, an ACP agent), whose requests never pass through the
   * host's model layer. A session on eta's own loop is counted there instead, so it leaves this
   * out, and so does a daemon too old to say.
   */
  usage?: RunMessageUsage[];
}

/** One assistant message's tokens, as its runtime reported them. */
export interface RunMessageUsage {
  /** When the message was written. */
  at: number;
  provider: string;
  /** The model that answered, as the runtime reported it (not the one asked for). */
  model: string;
  /** Null when the runtime reported no tokens for it: not a count of zero. */
  tokens: TokenCounts | null;
}

/** Tokens, split the way eta counts them: cache reads and writes beside `input`, not in it. */
export interface TokenCounts {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** A subset of `output`; absent when the runtime gives no reasoning breakdown. */
  reasoning?: number;
}

export interface RunFailureView {
  code: string;
  provider?: string | undefined;
  modelId?: string | undefined;
  httpStatus?: number | undefined;
  providerMessage?: string | undefined;
  attempt: number;
  retryable: boolean;
  remedy?: string | undefined;
}

/** What the daemon asks of the primary (`svc` calls). */
export interface ServiceMethodParams {
  /** Generate. Streams the provider's events back; the reply is the final message. */
  "model.stream": {
    session: string;
    model: { provider: string; id: string };
    context: unknown;
    options?: Record<string, unknown>;
  };
  /** Run one of the primary's tools for a session. */
  "tool.call": {
    session: string;
    name: string;
    toolCallId: string;
    args: unknown;
    /** A directory parameter's upload, by parameter name (`ToolSpec.directories`). */
    directories?: Record<string, string>;
  };
  /**
   * Pieces of the files of a directory a tool call hands over (`ToolSpec.directories`), sent ahead
   * of the call, in order. `upload` is the daemon's name for it, unique in the session; `drop`
   * says the daemon gave it up (the directory could not be read), and the primary forgets it.
   */
  "tool.upload": {
    session: string;
    name: string;
    parameter: string;
    upload: string;
    pieces: UploadPiece[];
    drop?: boolean;
  };
  /** Does the user want to be asked before this tool runs? */
  "tool.gate": { session: string; name: string };
  /**
   * Read, write or forget a piece of an MCP server's OAuth state. The credentials are the
   * primary's, one set per server URL (`serverKey` is a hash of it); a daemon refreshing a token
   * saves it here. A login's PKCE verifier is not relayed: signing in is the primary's.
   */
  "mcp.credential": McpCredentialCall;
}

/** The pieces of OAuth state a daemon may ask for. */
export type McpRelayedKind = "tokens" | "clientInformation" | "discoveryState";

export type McpCredentialCall =
  | { op: "get"; serverKey: string; kind: McpRelayedKind }
  | { op: "set"; serverKey: string; kind: McpRelayedKind; value: unknown }
  | { op: "delete"; serverKey: string; kind: McpRelayedKind };

/** What the daemon tells the primary without waiting (`svc` notifications). */
export interface ServiceNotifyParams {
  "ask.observe": {
    session: string;
    action: "asked" | "answered" | "canceled" | "expired";
    payload: unknown;
  };
}
