---
name: eta-test-prune
description: Audit and prune redundant, implementation-pinned, obsolete, and disproportionately heavyweight tests across Eta's Vitest and nsh test suites using behavior-first criteria and explicit safety guardrails.
---

# Eta Test Prune

Use this skill when auditing or pruning the test suite across `apps/eta`, `packages/*` (Vitest), and `apps/client` (`nsh test`). The goal is a smaller, faster, behavior-focused suite without weakening real regression, security, or persistence guarantees.

## 1. Core Principles

### The Two-Edit Rule

Keep a test **only** if it passes both parts of the Two-Edit Rule:

1. **Bug edit**: breaking the observable user, API, wire, or persistence behavior makes the test fail.
2. **Refactor edit**: refactoring internal implementation (helper names, internal state shape, DOM/component structure, or private call order) without changing observable behavior keeps the test green.

If a test fails (1), it tests nothing real—delete it. If it fails (2), it is pinned to implementation details—rewrite it against observable behavior or delete it if that behavior is already covered elsewhere.

### Subtract-First Principle

Always subtract dead, duplicate, or implementation-pinned tests **before** adding new ones:

- Never add a new test file alongside an overlapping legacy test file without removing the redundant coverage.
- When replacing a heavy integration test with a focused unit test (or vice versa), delete the superseded test in the same change.
- Treat test deletion as a first-class improvement: fewer, higher-signal tests make CI faster and refactors safer.

## 2. Eta's 4 Concrete Prune Categories

Audit candidates against these four categories:

1. **Upstream library internals**
   - Tests whose primary assertion verifies third-party behavior rather than Eta's integration contract (for example: `xsai` stream/client internals, `tla` layout/solver internals, `nsh` runtime primitives, `tanstack-query-nsh` cache mechanics, or `TypeScript` parser/AST behavior).
   - Keep only thin boundary tests that verify Eta's own adapter, configuration, or error mapping.

2. **Implementation-pinned & overlapping historical UI tests**
   - Duplicate `next-*-stack*` or multi-generation component tests covering the same user flow across superseded or parallel UI stacks.
   - Brittle exact-pixel, exact-style-object, or exact-copy assertions that break on harmless visual/copy tweaks and are already covered by higher-level behavior or visual checks.
   - Shallow mock-heavy tests that assert internal hook/prop wiring rather than rendered state and user interactions.

3. **Disproportionately heavy tests**
   - Repeated `startHost()` boots, SQLite DB initializations, Git repo/worktree setups, or ConPTY spawns used solely to test pure functions, formatting, parsing, or state transitions that belong in fast unit tests.
   - Multiple tests in the same file booting isolated hosts/DBs when a shared fixture or pure unit test gives identical coverage in milliseconds.

4. **Obsolete & deprecated compatibility paths**
   - Tests for removed flags, retired wire/RPC fields, legacy fallback branches, or migration shims whose deprecation window has ended and whose production code has already been removed or is being removed.

## 3. Explicit Guardrails (Do Not Delete)

**Never delete** tests in the following categories unless the underlying feature itself is intentionally removed (and even then, verify with the owner):

- **DB migrations & frozen-migration checks**: schema migration ordering, idempotency, upgrade compatibility, and frozen-migration immutability guards.
- **Auth, access & SSRF security boundaries**: token/session validation, workspace/path-traversal checks, origin/CORS/SSRF guards, permission enforcement, and approval gates.
- **Data persistence & restart recovery**: tests verifying that SQLite/JSONL state, tasks, sessions, or config survive host/daemon restarts and reloads.
- **Core RPC / wire contracts**: `@eta/client-contracts`, `@eta/client-wire-proto`, and tRPC request/response/streaming schema guarantees between client and host.
- **Unique regression tests for real production bugs**: any test tied to a real bug fix where no other test covers that failure mode. If it is too heavy or implementation-pinned, **rewrite** it to be leaner or behavior-focused rather than deleting the coverage outright.

## 4. Audit & Deletion Workflow

Follow this sequence when pruning a package or the repo:

1. **Rank slowest and largest test files first**
   - Measure Vitest (`apps/eta`, `packages/*`) and `nsh test` (`apps/client`) timings and file sizes/test counts to target high-leverage files first:
     ```bash
     # Vitest: inspect slowest test files in a workspace
     bun --bun vitest --run --reporter=verbose apps/eta/test

     # Client: inspect nsh test timings
     bun run --cwd apps/client test
     ```
   - Prioritize files with heavy setup (`startHost()`, Git, SQLite, ConPTY) or high test counts covering overlapping UI stacks.

2. **Classify each candidate**
   - Tag every candidate with one of the 4 prune categories above and verify it passes **no** guardrail exception in Section 3.
   - Check `git log -S` / blame on suspicious tests before deleting to ensure you are not removing a unique production regression test.

3. **Group deletions cleanly**
   - Batch deletions by cohesive area (for example, one PR or commit per package/subsystem or per prune category) so reviewers can audit each removal clearly.
   - Remove orphaned test helpers, fixtures, or mock modules left unused by the deletions (`knip` will catch any leftover exports).

4. **Verify static checks and remaining tests**
   - Run formatting, repo lint, unused-export detection, typecheck, and the remaining tests in affected workspaces:
     ```bash
     bun --bun dprint check
     bun run knip
     bun run lint:repo
     bun run check:affected
     ```
   - For `apps/client`-only prunes, also verify:
     ```bash
     bun run --cwd apps/client typecheck
     bun run --cwd apps/client lint
     bun run --cwd apps/client test
     ```

5. **Report before/after impact in the PR**
   - Every test-pruning PR must include a concise before/after summary table in the PR description:

     | Metric         | Before | After  | Delta               |
     | -------------- | ------ | ------ | ------------------- |
     | Test files     | `<n>`  | `<m>`  | `-<k>`              |
     | Test cases     | `<n>`  | `<m>`  | `-<k>`              |
     | Suite duration | `<t1>` | `<t2>` | `-<dt>` (`-<pct>%`) |

   - List each removed/rewritten file with its prune category (1–4) and a one-line rationale confirming no guardrail was violated.
