---
name: pr-summary
description: Generate a pull request description covering every commit on the current git branch compared against the base branch. Use when the user asks to draft or generate a PR description or summary.
---

# PR Summary

## Context

First determine the base branch (`origin/develop`, falling back to `origin/main` or `origin/master`) and inspect the branch changes:
- `git branch --show-current`
- `git log origin/<base>..HEAD --oneline`
- `git diff origin/<base> --stat`

## Task

Generate a PR description covering **every commit on this branch** — not just the most recent one. Read the full diff (`git diff origin/<base>`) before drafting.

### Output

Present in a copyable Markdown code block:

```markdown
## Summary
<1-3 bullet points>

## Changes
- <significant changes, grouped by feature/area if multiple>

## Test Plan
- [ ] <how to test this change>
- [ ] <additional verification>

## Notes
<breaking changes, follow-up work, ticket references>
```

Focus on **why**. Include ticket/issue references if commits mention them, and call out breaking changes explicitly.
