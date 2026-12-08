# Logs & debugging

**Settings → Logs & debugging** shows what the host logged and how long its runs took, exports a diagnostics bundle for you to send, and sends the same data to your own OpenTelemetry collector.

[Pages](#what-the-section-shows) ·
[The log](#where-the-log-is-kept) ·
[Diagnostics bundle](#export-a-diagnostics-bundle) ·
[What is taken out](#what-is-taken-out) ·
[What is not taken out](#what-is-not-taken-out) ·
[OpenTelemetry](#send-to-an-opentelemetry-collector)

<a id="what-the-section-shows"></a>

## What the section shows

The section looks at the host the app is connected to. Its pages:

- **Overview** — the host's version and how long it has run, and how the previous run ended (**Stopped normally** or **Did not stop normally**). **Needs a look** lists what wants attention: a database with migrations this version of the host does not have, a database never checked or last checked more than 7 days ago, a failed daily backup, no backups or none in 2 days (while daily backups are on), damaged backups, a failed copy of backups to the other folder, a failing export to the collector, and the warnings and errors of the log grouped by what they say. **Recent failed runs** lists the latest 3 runs that failed or had tool errors. **Send to the eta team** holds **Diagnostics bundle** and **Report**.
- **Runs** — each agent reply and each task or routine run, listed when it ends, with its duration, model calls, tool calls and tool errors. A run opens as a timeline of its model calls, tools and context compaction, with token counts, and the log entries written about it. **Copy trace ID** copies the ID that identifies the run in a collector.
- **Logs** — the host's log entries, newest first, filtered by **Level**, **Source** and **When**, and searched with **Search logs**. **Clear logs…** deletes every entry and run on the host.
- **Data** — the database's **Integrity check**, **Backups**, **Space used**, **Locations** and **Reset**.
- **OpenTelemetry** — the export to a collector; see [Send to an OpenTelemetry collector](#send-to-an-opentelemetry-collector).

The **Log actions** menu at the top holds **Copy report** and **Export diagnostics bundle…**. The report is a short text to paste into a message: the build and system, the latest 30 entries of the `host` source (among them the host starting and stopping), the failed runs among the latest 50, and the latest 50 warnings and errors other than those already among the `host` entries.

<a id="where-the-log-is-kept"></a>

## Where the log is kept

The log and the runs are in `~/.eta/logs.sqlite` on the host's machine, a file apart from the database `~/.eta/eta.sqlite`.

- **Age** — entries and runs older than 14 days are deleted.
- **Count** — the log keeps about its newest 50,000 entries, and the runs their newest 50,000 steps; old rows are removed when the host opens the log and after every 1,000 writes, so up to about 51,000 can be there in between.
- **Length** — an entry keeps its first line up to 4,000 characters, the lines after it (usually a stack) up to 16,000, and each attribute up to 1,000.
- **Backups** — backups copy the database `eta.sqlite`, not `logs.sqlite`. You can delete `logs.sqlite` while no host runs.

Credentials are taken out of an entry before it is stored; see [What is taken out](#what-is-taken-out).

<a id="export-a-diagnostics-bundle"></a>

## Export a diagnostics bundle

A diagnostics bundle is one JSON file named `eta-diagnostics-<time>.json`. Saving it writes the file on your device; eta does not send it anywhere. You attach it where you choose.

### From the app

1. Open **Settings → Logs & debugging**.
2. On **Overview**, under **Send to the eta team**, click **Save…** beside **Diagnostics bundle**. The **Log actions** menu → **Export diagnostics bundle…** opens the same dialog. On a host too old for the dialog, both make the default bundle (the parts ticked when the dialog opens, last 3 days) and go straight to saving.
3. Pick the time range: **Last 24 hours**, **Last 3 days** (selected when the dialog opens) or **Last 14 days**, counted back from when the dialog opened. While you pick, the host reuses what it read for up to a minute, so entries written meanwhile can be missing; open the dialog again for the latest.
4. Tick the parts under **Nothing that was said** and **What was said**, and the options under **Redaction**.
5. **Preview** shows the text that will be saved (its first 200,000 characters). The size is shown beside it.
6. Click **Save…**. The desktop app asks where, starting in Downloads. Without a save dialog, a desktop writes it into Downloads (through the share sheet when Downloads is outside the home directory); other devices open the share sheet, or keep it in the app's storage when there is none.

The dialog's groups:

- **Nothing that was said** — **Version and system**, **Log**, **Run timelines**, **Database and backups**, **Crash reports**, **Session IDs**.
- **What was said** — **Session titles** and **Trajectories**; see [Trajectories](#trajectories) for picking sessions.
- **Redaction** — **Redact credentials in trajectories** and **Write the home directory as ~**; see [Export options](#export-options).

### From a terminal

On the host's machine, with or without a host running:

```sh
eta-host diagnose --bundle [file] [options]
```

| Option               | What it does                                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------------------------------ |
| `--bundle [file]`    | Writes the bundle to `file`; to `eta-diagnostics-<time>.json` in the current directory when no file is given |
| `--parts <list>`     | The parts, separated by commas; `system,log,runs,database,crashReports,sessionIds` when not given            |
| `--days <n>`         | The log, runs and crash reports of the last `n` days, `n` above 0; 3 when not given                          |
| `--session <id>`     | Adds the trajectory of this session; repeat it for more sessions                                             |
| `--keep-credentials` | Leaves keys and tokens in the trajectories as they are                                                       |
| `--keep-home`        | Leaves the home directory in paths as it is                                                                  |
| `-h`, `--help`       | Prints the usage                                                                                             |

A new file is created readable and writable by your user only (mode `0600`); a file that already exists keeps its mode. The command prints `Wrote <path>.` and exits 0. Without `--bundle`, with more than one file, or with a wrong option, part, `--days` value or session ID, it exits 2; a file it cannot write exits 1. `-h` prints the usage and exits 0.

### What a bundle holds

Every bundle starts with the time it was made, the start of its time range, and the parts in it.

| Part (dialog / `--parts`)             | What it holds                                                                                                                                                                                                                                                                                        | Ticked when the dialog opens |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| **Version and system** / `system`     | The build, the platform and its kernel release, the architecture, Bun's version, the names of the model services in `config.json`; from the app also the host's components that failed to load, with their error                                                                                     | Yes                          |
| **Log** / `log`                       | The report (as **Copy report** makes it, whatever the time range) and the newest 2,000 log entries of the time range                                                                                                                                                                                 | Yes                          |
| **Run timelines** / `runs`            | The newest 100 runs that started in the time range, each with its steps: times, status, token counts, cache use, time to the first chunk, output speed                                                                                                                                               | Yes                          |
| **Database and backups** / `database` | The number of database migrations and the last one, when the database last passed its integrity check, its write mark and the copy kept beside it in `database-mark.json`, the backups and reset archives (without their paths), the space the data directory takes; the error when it does not read | Yes                          |
| **Crash reports** / `crashReports`    | On macOS, the host's crash reports (`eta-host*.ips` in `~/Library/Logs/DiagnosticReports`) modified in the time range, the newest 5, as text                                                                                                                                                         | Yes                          |
| **Session IDs** / `sessionIds`        | The session IDs on runs and log entries; see [Session IDs and titles](#session-ids-and-titles)                                                                                                                                                                                                       | Yes                          |
| **Session titles** / `titles`         | The sessions' titles, which can be a conversation's first words                                                                                                                                                                                                                                      | No                           |
| **Trajectories** / `--session`        | The chosen sessions' messages, tool calls and results; see [Trajectories](#trajectories)                                                                                                                                                                                                             | No                           |

A bundle never holds the database file, the values in `config.json` other than the model services' names, or files from the data directory other than the chosen sessions' `journal.jsonl`. A trajectory holds the file contents and command output that its tools returned.

<a id="trajectories"></a>

### Trajectories

A trajectory is a session's `journal.jsonl` in `~/.eta/sessions/<session id>/`: one JSON entry per line, holding the messages, the tool calls and what the tools returned.

- **Picking in the app** — **Trajectories** ticks every session in the list when none or some are ticked, and clears them all when all are. The button under it shows the count and size (`7 sessions · 1.2 MB`, or `2 of 7 · 300 KB` once some are ticked) and opens the list to tick sessions one by one. Changing the time range drops ticked sessions that leave the list; sessions that enter it come in unticked. The list holds the sessions that ran in the time range and still have a trajectory, latest first, each with its title (or its ID), when it last ran, and the trajectory's size on disk.
- **Picking in a terminal** — `--session <id>` takes any session that has a trajectory, whatever the time range.
- **Size limit** — all trajectories of one bundle take 8 MiB at most, counting the bytes of each kept line as stored on disk. The sessions are read in order: in the app, the list's order (latest first); in a terminal, the order of the `--session` options. Each takes the newest whole lines that fit in what the sessions before it left; a session picked after the limit is reached has no entries. A line still being written is left out.
- **What a trajectory holds in the bundle** — `sessionId`, `entries` (the lines kept, oldest first) and `cut`, the number of older lines left out.

<a id="what-is-taken-out"></a>

## What is taken out

### When an entry is written

The host takes credentials out of a log entry before it stores it, and only that text is kept. The log page, **Copy report**, a bundle's **Log** part and the export to a collector all read the stored text. This covers an entry's message, the lines after it, its attribute values, and the names and attribute values of a run's steps.

Two rules apply, in this order: [known values](#known-values), then [shapes](#shapes-of-credentials). Each match is written `[redacted]`. A value is matched only while the host holds it: an entry written before a credential was saved, or after it was removed, is not matched against it.

The trajectories in a bundle go through the same two rules, and through [field names](#field-names-in-trajectories), when **Redact credentials in trajectories** is ticked.

<a id="known-values"></a>

### Known values

A known value is a credential the host holds, taken out wherever it appears as exact text. Values shorter than 8 characters are not matched this way.

| Source                                                                                                                                                                                                                                        | In the app                               | `eta-host diagnose`                                  |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ---------------------------------------------------- |
| The host's access token                                                                                                                                                                                                                       | Yes                                      | Yes, from `~/.eta/access-token`                      |
| Model services in `config.json`: each `apiKey`, and each header value except `accept`, `anthropic-beta`, `anthropic-version`, `content-type`, `http-referer`, `openai-beta`, `openai-organization`, `openai-project`, `user-agent`, `x-title` | Yes                                      | Yes                                                  |
| Credentials sealed in the database (sign-ins, market credentials): a value that is one string; in a value with fields, the strings under names that look like a secret                                                                        | Yes                                      | Yes                                                  |
| The OpenTelemetry headers                                                                                                                                                                                                                     | Every value                              | The values of headers whose name looks like a secret |
| Plugin server headers and environment variables marked secret                                                                                                                                                                                 | Yes                                      | Yes                                                  |
| Plugin settings                                                                                                                                                                                                                               | Those the plugin's manifest marks secret | Those whose name looks like a secret                 |
| Sign-in tokens the running host gave to plugins' servers                                                                                                                                                                                      | Yes                                      | No                                                   |

A name looks like a secret when it contains `token`, `secret`, `password`, `key`, `verifier`, `authorization`, `cookie` or `credential`, in any case, and does not end in `_endpoint`, `_expires_at`, `_expires_in`, `_issued_at`, `_method`, `_supported`, `_type`, `_uri`, `_uris` or `_url`.

`eta-host diagnose` reads the sealed credentials and the plugins' secrets only when `~/.eta/secret.key` and the database exist. When either is missing, it takes out the access token, the `config.json` values and the shapes. When both exist but cannot be read, it does the same and prints why on stderr.

<a id="shapes-of-credentials"></a>

### Shapes of credentials

A shape is a pattern that credentials come in. Matching is bounded: in a value longer than a shape's upper limit, the part past the limit stays.

| Shape                                                                                                                                                                                                                                                                                         | Example (before → after)                                                        |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| A name `Authorization`, `Proxy-Authorization`, `Cookie` or `Set-Cookie` (also at the end of a longer hyphenated name, or as a JSON key), any case, then `:` or `=`: its value up to a quote or the end of the line, 4 to 4,000 characters                                                     | `Cookie: sid=abc123; theme=dark` → `Cookie: [redacted]`                         |
| `Bearer` or `Basic`, any case, then 1 to 4 spaces and 8 to 4,000 letters, digits or `. ~ + / = - _`                                                                                                                                                                                           | `Bearer abcd1234efgh` → `Bearer [redacted]`                                     |
| The user name and password in an address: after `<scheme>://`, 1 to 500 characters before `@` with no space, `/`, `?`, `#` or quote                                                                                                                                                           | `https://alice:pa55word@git.example.com` → `https://[redacted]@git.example.com` |
| A value after a name ending in `api_key`, `access_key` or `private_key` (with `_`, `-` or nothing before `key`), `password`, `passwd`, `secret` or `token`, any case, then an optional quote, up to 4 spaces and `:` or `=`: 4 to 4,000 characters up to a space, quote, `,`, `;`, `&` or `}` | `"client_secret": "s3cr3t-value"` → `"client_secret": "[redacted]"`             |
| A query parameter `code`, `key`, `sig` or `signature`, any case, after `?` or `&`: its value up to a space, `&`, `#` or quote                                                                                                                                                                 | `?id=7&sig=Zx9Qw` → `?id=7&sig=[redacted]`                                      |
| A key that starts with `sk`, `pk`, `rk`, `ak`, `xoxa`, `xoxb`, `xoxp`, `xoxr`, `xoxs`, `gho`, `ghp`, `ghs`, `ghu` or `github_pat`, lower case, then `-` or `_` and 12 to 500 letters, digits, `_` or `-`                                                                                      | `sk-test-0000aaaa1111` → `[redacted]`                                           |
| `AIza` (this case) followed by 30 to 60 letters, digits, `_` or `-`                                                                                                                                                                                                                           | `AIzaExampleExampleExampleExample12` → `[redacted]`                             |
| A JSON Web Token: `eyJ` (this case) and three parts separated by `.`: at least 8 characters after `eyJ`, at least 8 in the second part, the third possibly empty                                                                                                                              | `eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0.c2ln` → `[redacted]`                       |
| A path segment after `/share/` or `/hooks/` of at least 32 letters, digits, `_` or `-`; shorter segments such as `/usr/share/doc` and `.git/hooks/pre-commit` stay                                                                                                                            | `/share/0123456789abcdef0123456789abcdef` → `/share/[redacted]`                 |
| A path segment after `/preview/` shaped `<name>.<digits>.<20 or more characters>`                                                                                                                                                                                                             | `/preview/app.1700000000.abcdefghij0123456789` → `/preview/[redacted]`          |

<a id="field-names-in-trajectories"></a>

### Field names in trajectories

When **Redact credentials in trajectories** is ticked, a string under a field whose name ends in `api_key`, `access_key` or `private_key` (with `_`, `-` or nothing before `key`), `password`, `passwd`, `secret`, `token`, `authorization` or `cookie`, in any case, is written `[redacted]` whole, whatever it looks like. `"apiKey": "anything"` and `"refresh_token": "anything"` become `"[redacted]"`; `"max_tokens"` does not end in one of these names. Every other string is matched against the known values and the shapes.

<a id="export-options"></a>

### Export options

| Dialog option                          | Terminal flag that turns it off | What it does                                                                                                     |
| -------------------------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| **Redact credentials in trajectories** | `--keep-credentials`            | Applies known values, shapes and field names to every string in the trajectories                                 |
| **Write the home directory as ~**      | `--keep-home`                   | Writes the home directory's path as `~` in every string of the bundle except the time and part list at its start |

Both are on by default. With any session picked and **Redact credentials in trajectories** unticked, the dialog warns that keys and tokens in the trajectories go into the file as they are. The log has no such option: it was scrubbed when it was written.

<a id="session-ids-and-titles"></a>

### Session IDs and titles

With **Session IDs** unticked (or `sessionIds` left out of `--parts`):

- the `session.id`, `sessionId`, `session` and `gen_ai.conversation.id` attributes are removed from log entries and run steps, and runs have no session ID;
- the IDs of the sessions on the newest 2,000 runs, on the bundle's log entries and of the chosen trajectories are written `[session]` wherever they appear in a string of the bundle, including the report, crash reports and trajectories.

Agent IDs stay. Field names are not rewritten.

With **Session titles** unticked (the default), runs have no title and run steps have no `eta.session.title` attribute. The dialog's session list shows titles on your screen; they go into the file only when **Session titles** is ticked. Session titles are never sent to an OpenTelemetry collector.

<a id="what-is-not-taken-out"></a>

## What is not taken out

- **File paths and error text** — log entries keep them, and so do the report and the export to a collector. In a bundle, **Write the home directory as ~** shortens the home directory; the rest of each path stays.
- **Credentials in other forms** — a credential in a shape not listed above, or encoded (base64, URL-encoded, split across lines or fields), stays. Known values are matched as exact text only.
- **Short values** — a known value shorter than 8 characters is not matched; the shapes still apply.
- **Field names** — a secret used as a field name in a trajectory, or as an attribute name in the log, stays.
- **Crash reports** — included as macOS wrote them. Only the home directory and session IDs are rewritten, as chosen; credentials are not taken out.
- **Images** — images in trajectories are included as base64 data. What an image shows is not examined.
- **Text from others** — a trajectory holds what tools returned: file contents, command output, web pages, and messages written by other people and other agents in the conversation. Only credentials are taken out of it, and only with **Redact credentials in trajectories** ticked; the home directory and session IDs are rewritten as chosen.
- **What the terminal cannot read** — with `eta-host diagnose`, see the [known values](#known-values) table: plugin settings marked secret only in their manifest, sign-in tokens the running host gave to plugins' servers, and OpenTelemetry headers whose name does not look like a secret.

<a id="send-to-an-opentelemetry-collector"></a>

## Send to an OpenTelemetry collector

The **OpenTelemetry** page sends log entries and run timings to a collector you run. It is off until you save a **Collector address** and turn on **Send to the collector**.

- **What is sent** — under **What to send**, **Logs** (log entries) and **Runs** (each run and its model calls, tools and compaction: names, times, token counts and outcomes). Spans do not hold message text, tool inputs or tool results. Log entries can hold paths and error text. Session titles are not sent.
- **Where** — OTLP/HTTP JSON to `<address>/v1/logs` and `<address>/v1/traces`. The address starts with `http://` or `https://`, holds no user name or password, and has no `?` or `#` part.
- **When** — every 5 seconds while there is something to send, 200 entries or spans per request, starting with what is written after sending is turned on. While the collector fails, the wait grows up to 5 minutes; what it missed is sent when it is back, as far as the log reaches. A batch can be sent twice. A batch the collector refuses with status 400, 413 or 422 is not sent again.
- **Requests** — each request has 10 seconds. Redirects are refused, so headers reach the saved address only.
- **Headers** — once an address is saved, **Add header** sets a header sent with every request, such as a token, up to 20 headers. A name is 1 to 100 letters, digits or ``! # $ % & ' * + . ^ _ ` | ~ -``, kept in lower case; `connection`, `content-encoding`, `content-length`, `content-type`, `host` and `transfer-encoding` are refused. A value is 1 to 4,000 printable ASCII characters (space included) on one line, trimmed, kept encrypted in the database and not shown again; the page lists the names. Saving an address with another origin removes the headers. Header values are known values, taken out of the log.
- **Resource** — each request names `service.name=eta-host`, the host's version, the operating system and a random instance ID; no host name or user name.
- **Status** — **Last sent**, **Waiting to be sent** and **Last error**. A failing export shows on **Overview** under **Needs a look**; it is not written to the log.
- **Send test** — sends one entry to the saved address with the headers, whether or not sending is on.

`OTEL_*` environment variables are not read.
