---
name: sharpen
description: Make a task deeper, not bigger, then rewrite the prompt. Use when asked to sharpen a task (/sharpen) or before executing an underspecified request.
---

Make a deeper version of this task, not a bigger one. Before rewriting the prompt, answer four questions:

1. **What a top professional would do that isn't asked**: Name the high-leverage craft, edge case, or verification step an expert in this field would do here without being told.
2. **Rawest starting material**: Name the rawest source of truth they would start from (raw logs, source files, wire payloads, schemas, specs) instead of pre-digested summaries.
3. **Specific methods and tools**: Name the concrete methods, commands, instrumentation, or tools they would use.
4. **External proof**: Say what—other than you or the user—would objectively show the result is right (tests, invariants, diffs, benchmarks, traces, reproducible checks).

Then rewrite the prompt to ask for exactly that:

- Have the rewritten prompt ask the agent to **prototype any choice an experiment can settle** and recommend an option based on what it observed.
- **Leave product or preference choices** that no experiment can settle for the user to make.
