---
name: issue-review
description: Audit a specific GitHub issue against the current codebase to determine whether its requirements are already satisfied, then either close it with evidence or branch and plan implementation. Use when the user asks to review or check a GitHub issue.
---

# Review a GitHub Issue

## Context

Apply this to the GitHub issue number or URL the user specified (if none was provided, ask for it). First inspect:
- `gh issue view <issue> --json number,title,body,state,labels`
- `git branch --show-current`
- `git status --short`

## Task

Determine whether the codebase already satisfies the issue's requirements, and either close the issue with evidence or branch and plan implementation.

### Extract requirements

From the issue body extract:
- Acceptance criteria (sections titled "Acceptance Criteria", "Requirements", "Definition of Done", or bulleted lists)
- Technical requirements
- Test expectations

If none are explicit, infer them from the title and description.

### Evaluate against the codebase

Use the `research` subagent (or search directly for small repos) to locate implementations, tests, and docs related to the issue across likely locations.

Build a requirements checklist with evidence:

| # | Requirement | Status | Evidence |
|---|-------------|--------|----------|
| 1 | … | ✓ / ✗ | `file.cs:42` or "Not found" |

Verdict: **COMPLETE** or **INCOMPLETE**.

### Choose next step

Use `ask_question`:
- **If COMPLETE**: Close issue with evidence comment / Review details first / Cancel
- **If INCOMPLETE**: Create branch and draft implementation plan / Create branch only / Cancel

### Execute

- **Close**: `gh issue close <number> --comment "Resolved: <summary with file:line refs>"`
- **Branch**: warn first if the working tree has uncommitted changes, then create `feat/issue-<n>-<slug>` (or `fix/…` for bug labels) with `git checkout -b <name>` (slug: lowercase, hyphens, strip specials, max 50 chars).
- **Plan**: if requested, present an implementation plan for user approval before editing code.
