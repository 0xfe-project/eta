# Product model

| Concept         | Meaning                                                                                                                                                    | Table                                    | target                                |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------- |
| Agent (persona) | Global config: name, instructions, persona card, model and thinking level. **Not a container**, it owns no sessions or conversations                       | `agent`                                  | `agents`                              |
| machine         | Which computer the session runs on: the primary where host lives, plus the other machines running daemons                                                  | `machine`                                | `machines`                            |
| project         | A directory on one machine                                                                                                                                 | `project`                                | `projects`                            |
| Conversation    | A timeline belonging to one project, whose members are several agents                                                                                      | `conversation`, `participant`, `message` | `conversations`, `conversations.<id>` |
| session         | A session of the upstream harness, one per (agent × conversation), with cwd set to the project's directory and running on the machine the project lives on | Upstream files (see [data](data.md))     | `sessions.<id>`                       |

## Agents

- Fields: `name`, `instructions` (appended after the base of every session's system prompt for this agent), `persona` (the name of a persona card; an empty string is the project's default card, which differs from "no persona"), `model` (`provider:modelId`, empty means follow settings), `thinking_level`.
- On creation it gets its own workspace on the primary node, `<data directory>/agents/<id>/`, which is also a project of kind `agent_home` owned by it (`project.owner_agent_id`), and both appear together in one transaction. Renaming moves the directory.
- An agent is talked to in groups; there are no private chats, and no `agents.direct` to ask for one: a client makes its group of one with `conversations.create`; no shared helper finds it again, a client that needs to looks for a group whose only participant is that agent. Migration 0061 made every private chat a group of one (same id, name, archive state and timeline; the agent as its steward).
- Deleting an agent first stops the reply it is writing; the lines it wrote on the timeline are kept. Each kind of conversation is told (`ConversationPolicy.onAgentDeleted`); a group keeps its rows and loses the member.

## Projects and stewards

project = machine + directory (unique per path on the same machine). A project has no steward; `owner_agent_id` is set only on an `agent_home` and says whose workspace it is (Captain's memory and the ACP machine list find an agent's workspace by it).

The **steward** belongs to a group: `conversation.steward_id` is one of its members, or NULL for none. Messages that don't @ anyone go to it. It is chosen when the group is made (`conversations.create`: a member, null for none, left out the first member) and changed with `conversations.setSteward`, which takes only a member or null. A steward that leaves the group (`conversations.remove`) leaves it with none, and a `system` line says so ("X left the group, which has no steward now."). Migration 0055 wrote each group's former effective steward (its own, else its project's, unless `no_steward`) onto the group, and none when that agent was not a member.

**File list** (`projects.files`, used by the composer's `@` menu): listed by a shell script on the machine the project lives on (the local machine via the process's own shell, a daemon via the link's `exec`, so there is only one implementation): in a git checkout it takes the files git knows about (tracked, not ignored), otherwise a `find` with depth ≤ 8; then filters out `node_modules`, `.git`, `.eta`, `dist`, `build` and similar directories, sorts shallow-first, defaults to 2000 and at most 5000 entries, with `truncated` when it overflows. Paths are relative to the project directory, i.e. the agent's working directory. In the menu, members come first and files after.

**Choosing a directory** (`places.*`, the flow every client uses to pick where a conversation works): each action names a machine and is answered on that machine by `@eta/places`, the same code in the host's process for the primary and in the daemon (`DaemonServiceParams.places`) for a remote one, with `node:fs` and no shell. Everything about a path is the machine's: `resolve` expands `~`, accepts `C:\`, `C:/` and `\\server\share` on Windows and refuses them elsewhere; `list` returns one level with the crumbs and the display path (`~/…`) and, on Windows, every drive.

For `search`, type a fragment such as `open-source/weapp-v` to find `weapp-vite` under a known `open-source` directory, even outside the home. A trailing separator lists only its direct children. Once you move the highlight yourself, arriving matches do not change which directory Enter selects.

The host uses the same recent places and projects shown for the chosen machine to supply search hints. Qualified matches can avoid a home walk; a bare prefix such as `api` must not hide an exact `api` directory elsewhere under the home. The fallback home search is bounded (depth 6, 20 000 directories, 4 s, skipping `node_modules`, `.git` and hidden directories). Directory listings and the home walk are reused briefly between keystrokes. Repository badges are optional during search: a slow `.git` check must not hold up a directory choice. There is no full-disk index.

`mkdir` makes one directory whose name `valid-filename` accepts; `repos` asks the machine's `gh` (signed in) and otherwise says only pasting works; `clone` runs `git clone` through `simple-git` (its progress, abort and stall timeout; a repository `gh` found goes over gh's configured protocol with `gh auth git-credential` as the credential helper) and classifies git's complaint (`auth`, `network`, `repo_not_found`, `exists`); other programs (`gh`) run through `execa`. Paths are judged with `node:path`'s `posix`/`win32` (`parse`, `relative`, `isAbsolute`), remotes and `owner/repo` with `hosted-git-info` and `git-url-parse`. eta keeps no GitHub token. The host adds what only it knows: which paths are projects, the recent places (`place_recent`, shared by every client; the web's and the phone's old local lists are imported once), and where the last clone on the machine went (`place_clone_parent`, else `~/Developer`, else the home). `projects.create` resolves its path the same way, so a Windows daemon's `C:\code` is a path there. SSH machines are not reached yet (`unsupported`). The clients share the page stack (`places/flow.ts`), the suggestions (`places/suggest.ts`) and what counts as a typed path (`places/openable.ts`), and only draw.

**Switching stewards**: the old agent's session is kept and it can still be @-mentioned; the new agent's session is created only on its first wake-up, and it is told only the parts it hasn't seen (the lines after `participant.last_seq`); a `system` line lands on the timeline ("X is now the steward, taking over from Y").

## Conversations and members

- A conversation's `kind` is `group` or `captain`. It has two text blocks, `goal` and `decided` (the discussion's goal and the conclusions reached), plus `read_seq` (how far the user has read) and `archived`.
- **Conversation policy** (`conversations/policy.ts`): what differs by kind is asked of the kind's policy, never of `kind` directly — who a user message wakes (`route`), whether members may join or leave (`canChangeMembers`: `invite`, `remove`, `setSteward`), whether `conversations.update` may change it (`updateRefusal`), whether it is a row of `conversations.list` (`listed`), what `conversation_info` tells an agent (`describe`), and what follows an agent's rename or deletion (`onAgentRenamed`, `onAgentDeleted`). The conversations module registers only the group's (`group-policy.ts`); another module registers its own kind when its plugin starts. A kind nobody registered (a module that is off) is left alone: listed nowhere, unchanged, waking nobody.
- **Captain's conversation** is kind `captain`, owned by the captain module (`captain/policy.ts`, registered by the captain plugin). Captain finds or makes it itself (`CaptainService.conversation`, in Captain's workspace, Captain its only member); clients reach it through `captain.direct`, whose arguments and result are unchanged. A message that names nobody goes to Captain; nobody can be invited or removed, and `conversations.update` refuses it (name, goal and archive alike). It is not in `conversations.list`, but `conversations.<id>` and `send`, `stop`, `steer`, `history`, `attach` work on it as on any conversation. What the host posts for Captain lands there: a routine's report line, and a proposal's outcome with nowhere else to go.
- `participant`: who takes part. `session_id` is that agent's session in this conversation (created on first wake-up, reused ever after, and found again from this row after a restart); `last_seq` is the line it has been told up to.
- `message` (the timeline): `seq` increases within a conversation and is the reading order. `kind` is one of `message`, `mention`, `system`, `task_draft`, `task_card`; `status` is one of `queued`, `working`, `waiting_for_input`, `done`, `failed`, `stopping`, `stopped`. **A reply row holds its place**: it has a `seq` as soon as it is queued, and as text arrives `revision` grows while `seq` stays the same.
- When a reply finishes, the run's tool activity is stored in the row's `data.activity` (`ToolActivity[]`: name, truncated input, at most the first 2000 characters of output, status, and the `details` the tool left for the page, such as the artifact reference from `publish_artifact`; `details` over 4000 bytes are dropped, at most 200 entries). While a reply is in progress the page draws tool cards from the session's transcript; afterwards it draws the same cards and artifact cards from here. For remote sessions the daemon's `run` brings them back in `RunOutcome.activity`, so no migration is needed.

## Attachments

A user row's `data.attachments` (`AttachmentView[]`: id, name, type, size) lists the files it brings; the files themselves live in the primary node's data directory (see [data](data.md)), and how they are uploaded is in [wire protocol](wire-protocol.md). When an agent is woken (or joined by an interjection), the briefing lists each message's files underneath it: a **local session** gets absolute paths to the files in the data directory; a **session on a daemon** gets copies written on the daemon machine at `~/.eta/uploads/<conversation id>/<attachment id>-<name>` (written in chunks via the link's `exec`, skipping files that already exist at the same size). If a file can't be written, the briefing says why and the reply runs as usual. png/jpeg/gif/webp images (at most 4, 3 MB total) are also sent to the model as images with this message when the session's model declares image input support; when it doesn't, only the paths are given and the agent can read them with tools.

## Wake-up rules

**One wake-up is one reply row.** There is no separate wake-up table or queue: a `queued` reply row is a wake-up waiting for its session, `working` is one in flight, and on process restart any leftover in-flight rows are all marked failed ("the service restarted and this reply did not finish").

Who gets woken in a group (`conversations/routing.ts`, pure rules; Captain's conversation always wakes Captain):

1. Members @-mentioned in the user message (only members count).
2. No @ and the group has a steward: the steward.
3. No steward and only one member: that member.
4. Everything else: nobody is woken, and the sender is told under the message ("nobody was @mentioned and this group has no steward") — no guessing.

Routing never adds anyone to a conversation.

Agents hand work to each other with the `mention` tool (by name or id; an unknown name is reported back to the agent): the named agent is woken, the initiator does not wait. **Five-wake budget**: agent-to-agent mentions triggered by one user message total at most 5 across all branches (`WAKE_BUDGET`); the 5th still wakes and carries a reminder, after that it is only context, until the user speaks again and the count resets.

**Serial within a session, parallel across sessions**: a session answers one thing at a time; an agent in three conversations has three sessions, and three members' conversations can run three at once. The queue key is the participant (it exists before the session is created). Sending has two modes: `queue` and `steer` (merge into the round currently answering); a retry with the same `clientId` is the same message.

**What a woken agent sees** (`briefing.ts`): its own session has only ever heard what was said to it, so each wake carries every line after `last_seq` (who said it + content, at most 100 lines, each truncated to 2000 characters), plus the line that triggered it. Lines not yet finished don't count as seen, and the watermark won't pass them.

Tools in a conversation (registered on each (agent × conversation) session): `mention`, plus `conversation_info` (to see the current conversation's goal and members); other features add their own (tasks, artifacts, memory, routines).

## Inbox and approvals

Questions (ask) in a session are aggregated by `inbox` into `interaction` rows: posed, answered, cancelled, and expired each have a state. An answer goes back to the asking session via `inbox.answer`, and the round waiting on it continues; the engine hears the same events and switches the reply between `working` and `waiting_for_input`. On process restart, unanswered questions all expire.

**Approval list** (`inbox.setApprovals`, stored in the `setting` table): tools on the list ask the user before running, implemented as tool middleware, the same for local sessions and sessions on the daemon.

## Usage

Every request sent to the model writes one `usage` row (agent, conversation, status ok/error/aborted): turns, each turn retry (the failed one and the later successful one are two rows), compaction summary requests, side questions, memory extraction, and subagent turns (recorded under the agent and conversation that dispatched them). The accounting point is the model layer (`generated` in `assembleServer`), not the session's turn events; remote session requests are recorded in `model.stream` on the main node, kept for 30 days, pruned at startup and once a day after that; every total the UI shows is a read of this table, there are no counters.
