---
name: commit-quick
description: Quick git commit for small, obvious changes (<=50 lines and <=3 files), with branch protection and secret checks. Use when the user asks for a quick commit or to commit a small change.
---

# Quick Commit

## Context

First inspect the repository state:
- `git status`
- `git diff HEAD --stat`
- `git branch --show-current`

## Task

Commit quickly without extensive review. If the diff is >50 lines or >3 files, let the user know and suggest doing a full reviewed commit instead.

### Branch protection

If on `main`, `master`, or `develop`, suggest a branch name (`feat/…`, `fix/…`, `refactor/…`, `chore/…`) and use `ask_question` to offer:
- Use suggested branch name
- Use a custom branch name
- Stay on the current protected branch (warn)

### Commit

Write a short, clear message based on the diff.

- Stage specific files with `git add <specific-files>` (do not use `git add .` unless all changes are intended).
- Commit with `git commit -m "…"` (use a heredoc for multi-line messages).
- Show the result with `git log -1 --stat`.

## Safety

Skip committing and warn the user if secrets appear in the diff (`.env`, `*.pem`, `credentials*`, private keys, tokens).
