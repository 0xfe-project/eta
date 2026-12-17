---
name: eta-plan
description: Architectural scoping before coding or drafting tasks. Classifies work into L1 (Surgical Patch), L2 (Scoped Cleanup), or L3 (Architectural Refactor) using a 4-question check and outputs a compact 1-screen decision brief.
---

Scope a change before writing code or drafting a task so the user and agent explicitly choose between a surgical patch, a scoped boundary cleanup, or an architectural refactor.

## 1. The 4-Question Scoping Check

Evaluate the proposed change against four questions:

1. **Reversibility**: How hard is it to delete or revert this change later without breaking callers or persisted data?
2. **Recurrence (Rule of Three)**: Is this a one-off fix, or have we patched the same area/symptom ≥2 times or across multiple callers?
3. **Source-of-Truth Integrity**: Does the change introduce or widen split truth (e.g., duplicating logic across dual UIs, client/server, or multiple callers instead of sharing via `src/shared/`)?
4. **Blast Radius vs. Value**: How many modules, contracts, or state transitions are touched relative to the user value delivered?

## 2. Three Scoping Tiers

Classify the work into exactly one tier:

### L1 · Surgical Patch (糊一下)

- **When**: Leaf module, ≤1–2 files, no contract or persistence boundary, trivially deletable.
- **Action**: Make the minimal targeted edit. No drive-by refactors or speculative abstractions.

### L2 · Scoped Cleanup (边界整理)

- **When**: Spans dual UIs, multiple callers, or repeats a patch ≥2 times in the same area.
- **Action**: Extract or align the local single source of truth (for example, in `src/shared/`) first, then land the feature without touching unrelated architecture.

### L3 · Architectural Refactor (整体做干净)

- **When**: Hits core invariants, DB schema, wire/contract boundaries, or state machines.
- **Action**: Write a concise design check before coding:
  - **Current coupling**: What is tangled today and why it hurts.
  - **Target boundary**: The clean invariant, schema, or contract.
  - **Reversible staged steps**: Small, verifiable steps to get from current to target without a big-bang rewrite.

## 3. Compact 1-Screen Decision Format

Present the scoping decision in one screen so the user can decide in seconds:

```markdown
## Scope Decision: <L1 · Surgical Patch | L2 · Scoped Cleanup | L3 · Architectural Refactor>

**Why**: <1-line rationale grounded in the 4-question check>

- **If patched (L1)**: <concrete debt & exact files left duplicated or fragile>
- **If cleaned up (L2/L3)**: <minimal boundary or staged scope—no unrelated churn>
- **Recommendation**: <clear pick + next concrete step>
```

Keep it concise: omit theory, name exact files/boundaries, and ask the user to confirm only if the tier choice has meaningful trade-offs.
