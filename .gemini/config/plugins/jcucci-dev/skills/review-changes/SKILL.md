---
name: review-changes
description: Review uncommitted git changes and produce a severity-ranked table of bugs, security issues, performance problems, and convention violations. Use when the user asks to review their current or uncommitted changes.
---

# Review Uncommitted Changes

## Context

First inspect the working tree:
- `git status`
- `git diff HEAD`

## Task

Review the uncommitted diff. Produce a severity-ranked table of issues focusing on bugs, security, and performance; skip style nits unless they break project conventions.

**Summary**: one-line overview of what changed.

**Issues Found**:

| Severity | File | Line | Issue | Suggestion |
|----------|------|------|-------|------------|
| HIGH | path/file.cs | 42 | ... | ... |

**Severity guide**:
- **HIGH** — bugs, security issues, breaking changes
- **MEDIUM** — performance issues, unhandled edge cases
- **LOW** — style issues (only if they violate project conventions)
