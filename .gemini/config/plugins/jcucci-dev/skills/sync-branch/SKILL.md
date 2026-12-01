---
name: sync-branch
description: Sync the current git branch with the base branch (develop, falling back to main or master) via fetch and rebase, safely stashing uncommitted changes if needed. Use when the user asks to sync, update, or rebase their branch.
---

# Sync Branch

## Context

First inspect the repository state:
- `git branch --show-current`
- `git status --short`
- `git rev-parse --abbrev-ref @{upstream} 2>/dev/null || echo "No upstream"`

## Task

Sync the current branch with the base branch (preferred: `origin/develop`, falling back to `origin/main` or `origin/master` if `origin/develop` does not exist).

### Steps

1. If there are uncommitted changes, stash them first:
   ```bash
   git stash push -m "Auto-stash before sync"
   ```
2. Fetch and rebase onto the base branch:
   ```bash
   git fetch origin
   git rebase origin/<base>
   ```
3. On conflict: list the conflicting files and ask the user whether to resolve interactively, run `git rebase --abort`, or run `git rebase --skip`.
4. If changes were stashed and the rebase succeeded, restore them with `git stash pop`.
5. Report the final branch position relative to `origin` and any remaining work.
