---
name: deslopify
description: Survey Eta for unnecessary complexity, dead code, hand-written replacements for standard tools, and brittle tests. Use for simplification audits (精简代码、再扫一轮、去掉过度设计) or to implement selected findings. Surveys are read-only by default.
---

# Deslopify Eta

Start with a change someone actually makes in Eta. What must they understand, edit or keep in sync today? Which of those obligations could disappear while users keep the same guarantees?

## Survey

For an audit, a PR assessment or “another round”, inspect and report in the conversation. Leave the working tree alone. Only implement when the user asks for changes.

- Honor the requested target. Otherwise fetch `origin/main` when available and record the inspected SHA. Use `git show`, `git grep` and `git ls-tree` at that revision without switching the user's branch. For a PR, inspect the merge-base-to-head diff and the callers outside it. State any stale baseline.
- Read `AGENTS.md`, the relevant `docs/architecture/` entry and, for UI, `DESIGN.md`. Check recent merges, open PRs, issues and prior decisions. Revisit a rejected design only with new evidence.
- For an open-ended pass, follow one user journey end to end. On a repeat pass, look beyond the last set of files. For a whole-repo request, enumerate every workspace plus scripts, tests, packaging and CI from the target tree. Track inspected and unexamined areas separately. A tool scan alone cannot establish coverage.

## Decide what earns its place

Trace a caller through the code to an observable result. Try removing a step on paper first. Name the concrete behavior that would break and the simplest way to preserve it. If several callers work around the same API, consider fixing the API once. Compare the cost of changing every consumer with keeping the current implementation.

- **Ownership.** Identify who writes each fact, who observes it, and when it expires. Derive values where possible. Distinguish state that must survive a client reload from state that must survive a Host restart.
- **Extension cost.** Walk through adding one real runtime, channel or trigger. Count the independent decisions repeated across files. Consolidate a repeated rule where it belongs. A registry that leaves the same switches in place adds work. Keep platform differences and the two skins' presentation local when only the behavior is shared.
- **Dead code.** Treat Knip and zero text matches as leads. Check package exports, plugin discovery, dynamic keys, wire clients, migrations and release entry points. A desktop executable compiled from a script can have zero TypeScript importers.
- **Hand-written parsers and protocols.** Check the target runtime, existing dependencies, then a maintained library. Compare real saved inputs, errors, side effects and packaging cost. A Bun API may be unavailable in the NSH client. SSH discovery must stay passive, so a command that evaluates `Match exec` changes the contract. Keep a small adapter for Eta-specific rules.
- **Tests.** Identify the regression each test catches. For flaky CI, compare attempts at the same SHA, distinguish runner failures from product failures, and seek a reproducible cause. Prefer an explicit event, controlled clock or observable transition over a delay. A green retry alone settles neither diagnosis nor repair.

**Example — moving a reply to a task.** The running turn can receive a private steer and use the existing `create_task` path. The Host can expose a pending flag on that reply so a second client and a reload see it. A button-local flag loses that guarantee. A second durable task lifecycle adds rollback work. Check that two clicks create one task, a late click starts no new turn, and the original group stays usable.

Stop when the remaining benefit depends on an unlikely scenario with little consequence. Preserve protections against data loss, unauthorized access and broken upgrades even when rarely exercised. Skip cosmetic churn and line-count targets. An empty result is fine.

## Report for a decision

Lead with the inspected revision, scope and recommendation. Rank by recurring pain removed, confidence and regression risk. Separate safe internal reductions, contract changes and suspected bugs. For each worthwhile item, give the caller and `path:lines`, the unnecessary work, the smallest better alternative, its trade-off and a check that distinguishes it from a regression. Mark what you reproduced and what remains uncertain.

For PRs, give a verdict on each one. Check the latest head, CI and mergeability. Say what would block a merge and which improvements can be dropped. Even with green CI, identify any new complexity the team would have to maintain. End a survey here.

## Implement selected changes

Carry forward the user's scope and exclusions. Keep independently reversible decisions separate. Reproduce a bug before claiming a fix. For a replacement, run the same representative input through both paths and check the consumer. For a wire or storage change, include an older peer or saved fixture. For packaging, run the built executable outside the checkout.

Follow the target's `AGENTS.md` and [eta-verify](../eta-verify/SKILL.md) for affected features. Use [eta-test-prune](../eta-test-prune/SKILL.md) for test removal. When a PR is requested, follow [eta-pr](../eta-pr/SKILL.md). Begin with a decision summary of at most three sentences covering what gets simpler, what users will notice and the main risk or reason to merge. Put evidence and gaps below. Require separate authorization to merge or release.
