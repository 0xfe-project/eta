# Diagnostics

What the host logs, how long its runs took, and the export of both over OpenTelemetry. Code: `apps/eta/src/diagnostics`; types: `packages/client-contracts/src/diagnostics.ts`; UI: Settings → Logs & debugging.

## The whole path

```mermaid
flowchart LR
  subgraph sources [In the host process]
    console["console.*<br/>and uncaught errors"]
    pulse["pulse<br/>alive, blocked loop"]
    pipe["client sockets<br/>and refused calls"]
    links["machine links"]
    events["session events<br/>runs, models, tools"]
  end
  console --> log
  pulse --> log
  pipe --> log
  links --> log
  events --> log
  events --> span
  log["store.log<br/>clip, scrub, fingerprint"] --> db
  span["store.span<br/>clip, scrub"] --> db
  db[("logs.sqlite<br/>14 days, 50,000 rows each")]
  db --> wire["diagnostics target"] --> panel["Settings:<br/>Logs, Problems, Runs"]
  db --> report["copied report"]
  db --> exporter["Exporter<br/>cursor by row id"] --> collector["OpenTelemetry collector<br/>OTLP/HTTP JSON"]
```

Everything goes through one store. Scrubbing happens on the way in, so no reader can skip it. The panel, the report and the export read what is stored and know nothing of where it came from; a source knows nothing of who reads.

| source                            | file         | entries                             | level                         |
| --------------------------------- | ------------ | ----------------------------------- | ----------------------------- |
| console, uncaught errors          | `console.ts` | `web`, `llm`, `cpa`, …, else `host` | as printed; uncaught is error |
| start, stop, an unclean end       | `main.ts`    | `host`                              | info; unclean end is warn     |
| pulse                             | `pulse.ts`   | `host`                              | warn blocked, info not run    |
| client sockets, refused calls     | `events.ts`  | `client`, `call`                    | debug opened, info otherwise  |
| machine links                     | `events.ts`  | `machine`                           | info                          |
| a run that failed, or never ended | `tracer.ts`  | `run`                               | error; never ended is warn    |
| runs, model calls, tools          | `tracer.ts`  | spans                               |                               |

A disconnect or a refused call is ordinary, so neither is a problem; they are there to be read beside one.

## Log

`captureConsole` listens to the process's console, which every part of the host and the libraries in it report through. The console prints as before. A line's source comes from how it starts: `[cpa] …` is `cpa`, `[eta] web: …` is `web`, anything else is `host`. An `Error` among the arguments puts its stack in the entry's detail, then what caused it and what an aggregate is made of.

**Storage**: `<data directory>/logs.sqlite`, apart from `eta.sqlite`. It is written all the time, an upgrade does not back it up, and it can be deleted while no host runs. A file that does not open is said on stderr, and that run's log is in memory: the log never keeps the host from starting, and a failed write never reaches whoever was logging. What is written while an entry is being written is dropped, or a listener that logs would go round for ever.

**Problems** are warnings and errors grouped by fingerprint: a hash of level, source and message with addresses, quoted text, paths, ids and numbers taken out.

**Credentials** are taken out before an entry is stored (`scrub.ts`): the values the host knows (access token, export headers, plugin secrets, model services' keys and headers, the tokens and secrets sealed in the `credential` table) and the shapes credentials come in (`Bearer …`, `user:password@`, `token=`, `sk-…`, JWTs, `/preview/`, `/share/` and `/hooks/` tokens). It is a guard against accidents, not a boundary. Entries can contain paths and error text. The text is clipped before it is matched, and every pattern is bounded.

## How a host ended

| it                              | is known by                                                                                                    |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| stopped                         | `stopped (SIGTERM)`                                                                                            |
| threw                           | `uncaught: …`, by `uncaughtExceptionMonitor`                                                                   |
| left a rejection unhandled      | `uncaught: …` with `origin: unhandledRejection`                                                                |
| was killed, or crashed natively | the next start: not stopped normally, last entry, last alive, pid and memory; on macOS the crash report's path |
| was blocked or put to sleep     | `the event loop was blocked for …`, `the host did not run for …`                                               |

- The log is opened before the host, so a start that fails is in it.
- Bun ends the process on an unhandled rejection without telling the monitor. A listener records it, takes itself away and rejects again, so the process ends as it would have: the same output, status 1. With another listener in the process that one decides.
- While a host runs, `logs.sqlite` holds a mark of it that its stop takes away, and every 30 seconds its pid, the time and its memory, one row written over. A start that finds the mark says so, not why. A host that starts beside a running one (found by `running-host.json`) leaves both alone.
- A timer that comes late says that nothing else ran either. With the processor busy for a fifth of that time the loop was blocked (from 2 s); with it idle the host was not run (from 10 s).
- The exit status and the signal are seen only by the process that started the host, and are not here. Neither is what a native crash prints.

## Runs

`runTracer` is a session hook that listens to the session's own events, on eta's loop and on external runtimes alike. A run is one trace:

```text
invoke_agent              gen_ai.agent.id, session.id, eta.runtime, eta.run.status, error.type
├─ chat <model>           gen_ai.provider.name, gen_ai.usage.*, gen_ai.response.time_to_first_chunk,
│                         eta.response.output_tokens_per_second, eta.stop_reason; one per attempt
├─ execute_tool <tool>    gen_ai.tool.name, gen_ai.tool.call.id, error.type, process.exit.code
└─ compaction             eta.compaction.reason, eta.compaction.status
```

Spans hold names, times, token counts and outcomes; not what was said, what a tool was given or what it answered. A failure is a kind (`unknown_tool`, `exit` with its status, `tool_error`, the model layer's code), never its words. A tool name that is not shaped like one is `unknown`, since the model writes it. A model call is timed from its request, so the wait for the first token counts, and `gen_ai.response.time_to_first_chunk` is the seconds until the first frame of its answer (the first `message:update`, which is the first chunk on eta's loop and on external runtimes alike). The output rate is the output tokens over the time from that frame to the end. An attempt that was interrupted or retried is a failed span of its own.

`session.id` is the session's id, which also names its directory under `sessions/`; it is on the run and on every entry about the run, with `gen_ai.agent.id`. Runs written under the attribute's older name, `gen_ai.conversation.id`, are read under either.

A failed run is also an entry (`source: run`) with its trace id, which is how the panel and a collector go from a log line to the run.

Spans are written when they end, so a run shows once it finished. A run that has started is also in `open_run` until then: what the next host finds there is an entry with its start, agent, session and trace id. It is not in the list of runs, since when it ended is not known.

## Export

`Exporter` posts OTLP/HTTP JSON (`otlp.ts`) to `<address>/v1/logs` and `<address>/v1/traces`, every 5 seconds when there is something to send, 200 rows at a time. It is off until the user names a collector, and starts with what is written from that moment.

```mermaid
sequenceDiagram
  participant S as logs.sqlite
  participant E as Exporter
  participant C as collector
  loop every 5 s, up to 5 min apart while it fails
    E->>S: rows after the cursor, 200 at most
    E->>C: POST /v1/logs or /v1/traces
    alt taken
      C-->>E: 2xx
      E->>S: move the cursor
    else never will be (400, 413, 422)
      E->>S: move the cursor, keep the error as status
    else anything else
      E->>E: keep the cursor, wait longer
    end
  end
```

- The cursor is a row id, so what a collector missed while it was away is sent when it is back, as far as the log reaches, and a restart loses nothing. Delivery is at least once: a batch whose answer was lost is sent again.
- A request has 10 seconds; redirects are refused, so headers go to the named address only.
- Headers (an authorization, a tenant) are sealed in the `credential` table (`integration = 'diagnostics'`). They belong to the address: one of another origin removes them, and none is taken before there is an address. The wire says their names.
- A failed export is the `export.error` of the `status` section, never a log entry: that entry would be the next thing to export.
- The resource is `service.name=eta-host`, the version, the OS and a random instance id; no host name or user.
- Debug to error are OpenTelemetry's severities 5, 9, 13 and 17. An entry carries `eta.source`, `eta.fingerprint` and, about a run, its trace id.
- `OTEL_*` environment variables are not read: the user's shell may carry them for other tools.

The encoding is written here rather than taken from the OpenTelemetry SDK: the SDK queues in memory, and this reads a queue that is already on disk.

## Wire

Target `diagnostics`. Sections: `settings` (export settings, header names) and `status` (newest ids, errors of the last 24 hours, size, export status). Entries are not state: they are read by calls, a page at a time, and the newest ids say when there is something to read.

| action           | does                                                                                                              |
| ---------------- | ----------------------------------------------------------------------------------------------------------------- |
| `logs`           | entries by level, text or fingerprint, newest first                                                               |
| `problems`       | grouped warnings and errors                                                                                       |
| `runs`, `trace`  | finished runs; one run's spans and entries                                                                        |
| `report`         | build, system, failed plugins, how the host came and went, failed runs, the latest warnings as text               |
| `bundle`         | the diagnostics bundle: a JSON file's name and text, of `parts` since `since`, see below                          |
| `bundleSessions` | the sessions that ran since `since`, with the size of their trajectory, to pick from                              |
| `bundleSize`     | the byte size of the bundle `bundle` makes of the same arguments; the export dialog shows it while the user picks |
| `clear`          | delete every entry and span                                                                                       |
| `setExport`      | change the export; `invalid_endpoint: …` for a bad address                                                        |
| `setHeader`      | set or remove one header; `invalid_header: …`                                                                     |
| `testExport`     | send one entry now                                                                                                |

## Bundle

What a bundle holds and takes out, for the people who send one: [Logs & debugging](../logs-and-debugging.md).

`diagnostics.bundle`, and `eta-host diagnose --bundle [file]` with or without a host running (`bundle.ts`), make one JSON file for the user to send where they choose. The user picks what goes in, from the section's export dialog or with `--parts`, `--days` and `--session`, and which redactions to make; the choice is checked once, by `bundleChoiceOf`.

| part           | holds                                                                                                   | picked unless the user says otherwise |
| -------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| `system`       | the build, the system, the names of the model services                                                  | yes                                   |
| `log`          | the report and the log's newest 2,000 entries of the time range                                         | yes                                   |
| `runs`         | the newest 100 runs of the time range, each with its spans: times, tokens, cache use, first chunk, rate | yes                                   |
| `database`     | the database's migrations and last check, the backups and reset archives, the data directory's space    | yes                                   |
| `crashReports` | on macOS, the host's crash reports of the time range, 5 at most                                         | yes                                   |
| `sessionIds`   | the session ids on runs and entries; without them every id is `[session]`, in text as well              | yes                                   |
| `titles`       | the sessions' titles, which can be a conversation's first words                                         | no                                    |

The time range is the last 3 days unless chosen. A trajectory is what was said: a chosen session's `journal.jsonl`, an entry a line. All trajectories take 8 MiB at most, counted in the bytes of each kept line; the newest lines of each are kept, and `cut` says how many older ones are not. Never in a bundle: the database, files other than the chosen journals, or `config.json`'s values.

Two redactions are made unless the user turns them off (`redactions`, or `--keep-credentials` and `--keep-home`):

| redaction     | what it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `credentials` | every string in a trajectory is scrubbed as the log is, and a string in a field whose name ends in `api_key`, `access_key` or `private_key` (`_`, `-` or nothing before `key`), `password`, `passwd`, `secret`, `token`, `authorization` or `cookie` is `[redacted]` whole; with no host running the CLI reads the same secrets itself (the sealed credentials, the model services' keys, the plugins' saved secrets, the access token), all but a plugin setting marked secret only in its manifest and what a running host hands out |
| `home`        | the home directory is written `~` in every string but the bundle's head                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

The log has no such choice: it is scrubbed when it is written, and only the scrubbed text is kept.

A trajectory is read from the end of its journal: the bytes that fit, and a count of the newlines before them. The secrets are read once per bundle. On the host, each piece of a bundle (`system`, `log`, `runs`, `database`, `crashReports`, the trajectories) is kept for a minute in `BundlePieces`, keyed by the time range, the options that change it and, for trajectories, each journal's size and modification time; the data directory's space is measured at most once a minute. A choice changed in the export dialog makes only the pieces it changes. The command line keeps nothing.

With no host running the CLI opens the database read-only, and read-write only when its `-shm` is gone (a copied or restored data directory), which read-only cannot open. A database that does not read is said on stderr and in the bundle's `database.error`; the model services' keys and the shapes of credentials are still taken out.

## Not covered

- A daemon machine: its sessions' runs and its own log are in its process. The host logs that its link came and went.
- The client's own errors, and the desktop app's starter (`eta-bootstrap`).
- Metrics: token counts and times are on spans, and nothing is summed.
- Trace context is not passed on to model providers, MCP servers or external runtimes, so a trace ends at the host.
