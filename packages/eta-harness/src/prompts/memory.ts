/**
 * Memory extraction prompts for the out-of-band run-end extraction call.
 *
 * The agent never sees this fork, so these instructions shape what gets stored
 * across the layered memory tiers (`core`, `topics`, `journal`, `agent`).
 */

/** Prompt for the out-of-band layered memory extraction call. */
export const MEMORY_EXTRACT_PROMPT = `Read the conversation and extract only durable, high-value notes worth keeping.

Routing rules:
- add_new_decision: project-wide HARD requirements / standing rules (<= 400 chars each).
- add_new_preference: project-wide user preferences / style guidance (<= 400 chars each).
- learn_new_lesson: expensive pitfalls, root causes, and negative feedback (<= 400 chars each).
- add_topic_notes: subsystem-specific persistent rules routed to \`memory/topics/<slug>.md\` (use kebab-case slug like "im-channels", "release-ci"). Prefer reusing slugs already listed in the existing index.
- add_journal: time-bound workflow status (in-flight task/PR progress, branch/commit handoffs) that expires soon. Never put temporary task/PR state into decisions.
- add_agent_notes: habits or feedback specific only to this individual agent across projects.
- supersede: when a new rule replaces an existing note, list { "old_id": "<id>", "new_text": "...", "section": "decision|preference|lesson", "target": "core|topic|journal", "topic": "<optional-slug>" } instead of leaving contradicting notes side by side.
- remove_memory_ids: existing note ids that are completely obsolete (archived to trash, never permanently lost).

Skip small talk, in-flight noise, and anything easily re-derived from source code or git history.
Copy existing note ids exactly as shown (e.g. "eta~9f3c#0"); foreign ids are ignored.

Output ONLY a JSON object:
{
  "add_new_decision": [],
  "add_new_preference": [],
  "learn_new_lesson": [],
  "add_topic_notes": [],
  "add_journal": [],
  "add_agent_notes": [],
  "supersede": [],
  "remove_memory_ids": []
}

If nothing is worth keeping, output the JSON object with all empty arrays.`;

export const MEMORY_EXTRACT_SYSTEM_PROMPT =
  "You keep terse, accurate layered notes on what's worth remembering about this person and their project. Never invent facts or exceed 400 characters per note.";
