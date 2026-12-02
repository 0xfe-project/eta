# Diagnostics

What the host logs. Code: `apps/eta/src/diagnostics`; types: `packages/client-contracts/src/diagnostics.ts`.

## The whole path

```mermaid
flowchart LR
  subgraph sources [In the host process]
    console["console.*<br/>and uncaught errors"]
  end
  console --> log
  log["store.log<br/>clip, scrub, fingerprint"] --> db
  db[("logs.sqlite<br/>14 days, 50,000 rows")]
  db --> wire["diagnostics target"]
  db --> report["copied report"]
```

Everything goes through one store. Scrubbing happens on the way in, so no reader can skip it. The wire and the report read what is stored and know nothing of where it came from; a source knows nothing of who reads.

| source                   | file         | entries                             | level                         |
| ------------------------ | ------------ | ----------------------------------- | ----------------------------- |
| console, uncaught errors | `console.ts` | `web`, `llm`, `cpa`, …, else `host` | as printed; uncaught is error |
| start, stop              | `main.ts`    | `host`                              | info                          |

## Log

`captureConsole` listens to the process's console, which every part of the host and the libraries in it report through. The console prints as before. A line's source comes from how it starts: `[cpa] …` is `cpa`, `[eta] web: …` is `web`, anything else is `host`. An `Error` among the arguments puts its stack in the entry's detail, then what caused it and what an aggregate is made of.

**Storage**: `<data directory>/logs.sqlite`, apart from `eta.sqlite`. It is written all the time, an upgrade does not back it up, and it can be deleted while no host runs. A file that does not open is said on stderr, and that run's log is in memory: the log never keeps the host from starting, and a failed write never reaches whoever was logging. What is written while an entry is being written is dropped, or a listener that logs would go round for ever.

**Problems** are warnings and errors grouped by fingerprint: a hash of level, source and message with addresses, quoted text, paths, ids and numbers taken out.

**Credentials** are taken out before an entry is stored (`scrub.ts`): the values the host knows (access token, plugin secrets, model services' keys and headers, the tokens and secrets sealed in the `credential` table) and the shapes credentials come in (`Bearer …`, `user:password@`, `token=`, `sk-…`, JWTs, `/preview/`, `/share/` and `/hooks/` tokens). It is a guard against accidents, not a boundary. Entries can contain paths and error text. The text is clipped before it is matched, and every pattern is bounded.

## How a host ended

| it                         | is known by                                     |
| -------------------------- | ----------------------------------------------- |
| stopped                    | `stopped (SIGTERM)`                             |
| threw                      | `uncaught: …`, by `uncaughtExceptionMonitor`    |
| left a rejection unhandled | `uncaught: …` with `origin: unhandledRejection` |

- The log is opened before the host, so a start that fails is in it.
- Bun ends the process on an unhandled rejection without telling the monitor. A listener records it, takes itself away and rejects again, so the process ends as it would have: the same output, status 1. With another listener in the process that one decides.

## Wire

Target `diagnostics`. Section `status`: the newest id, errors of the last 24 hours, size. Entries are not state: they are read by calls, a page at a time, and the newest id says when there is something to read.

| action     | does                                                                                   |
| ---------- | -------------------------------------------------------------------------------------- |
| `logs`     | entries by level, text or fingerprint, newest first                                    |
| `problems` | grouped warnings and errors                                                            |
| `report`   | build, system, failed plugins, how the host came and went, the latest warnings as text |
| `clear`    | delete every entry                                                                     |

## Not covered

- A daemon machine: its own log is in its process.
- The client's own errors, and the desktop app's starter (`eta-bootstrap`).
