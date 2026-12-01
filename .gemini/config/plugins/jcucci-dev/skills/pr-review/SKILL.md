---
name: pr-review
description: Triage and address pull request review comments and CI check failures on the current git branch, verify fixes locally, push, and reply to/resolve addressed threads. Use when the user asks to handle PR feedback, review comments, or failing PR checks.
---

# Address PR Review Feedback & CI Failures

## Context

First inspect the current branch and remote:
- `git branch --show-current`
- `git remote get-url origin`

## Task

Address PR review feedback and CI failures, then commit, push, and update addressed review threads.

### Find the PR

For a GitHub remote, use the current branch name:

```bash
gh pr view <branch> --json number,title,state,reviewDecision,url,headRefName,reviews,comments
gh api repos/{owner}/{repo}/pulls/<pr-number>/comments
gh pr checks <branch>
```

If no PR exists, tell the user and stop.

### Triage review comments

Categorize each comment as **Actionable** (code change), **Question** (reply only), **Nit** (optional), or **Praise** (no action). Present:

| # | Reviewer | Type | File:Line | Feedback | Action |
|---|----------|------|-----------|----------|--------|

### Triage CI failures

For each failed check, run `gh run view <run-id> --log-failed`, identify the root cause (build/test/lint), and propose a fix:

| Check | Status | Issue | Fix |
|-------|--------|-------|-----|

### Confirm what to do

Use `ask_question` to confirm how to proceed:
- Address all
- Pick and choose (then multi-select the individual items)
- CI only
- Cancel

### Apply + verify + push

Make the agreed changes. For build/test-related fixes, verify locally (e.g., `dotnet build`, `dotnet test`) before pushing.

- `git add <specific-files>`
- `git commit -m "…"` (summarize what was addressed, e.g., `"Fix null check and rename per review feedback"`)
- `git push`

### Reply and resolve (only after push succeeds)

Once the agreed fixes are implemented, verified, **and pushed**, reply to and resolve each thread whose feedback was addressed in that push automatically (no extra confirmation needed since the user already approved the changes).

- Only reply to and resolve threads the user chose to address and whose change is in the pushed commit. Never reply to or resolve skipped, declined, or ambiguous threads; list those as remaining instead.
- Reply text: one or two sentences saying what changed, referencing the short commit hash (e.g., `"Fixed in 28490dde: moved the count log before the Any() check."`).
- **Question** comments the user answered: reply with the answer, and resolve only if the user asked to.
- If the push failed, do not reply or resolve anything.

**GitHub remote**: reply with `gh api repos/{owner}/{repo}/pulls/<pr>/comments/<comment-id>/replies -f body="…"` and resolve with the GraphQL `resolveReviewThread` mutation via `gh api graphql`.

**Azure DevOps remote** (`dev.azure.com` in `git remote get-url origin`): write JSON bodies to temporary files and use `--in-file`:

```bash
# List active threads (project is the path segment after the org in the remote URL)
az devops invoke --area git --resource pullRequestThreads --route-parameters project=<project> repositoryId=<repo> pullRequestId=<id> --org https://dev.azure.com/<org> --api-version 7.1
# Reply: body {"content":"…","parentCommentId":1,"commentType":1}
az devops invoke --area git --resource pullRequestThreadComments --route-parameters project=<project> repositoryId=<repo> pullRequestId=<id> threadId=<tid> --org https://dev.azure.com/<org> --api-version 7.1 --http-method POST --in-file reply.json
# Resolve: body {"status":"fixed"}
az devops invoke --area git --resource pullRequestThreads --route-parameters project=<project> repositoryId=<repo> pullRequestId=<id> threadId=<tid> --org https://dev.azure.com/<org> --api-version 7.1 --http-method PATCH --in-file status.json
```

Report: files changed, commit hash, PR URL, threads replied to and resolved, and any remaining unaddressed comments.

## Notes

- Only reply to and resolve threads after the agreed change is pushed. Never dismiss threads or resolve unaddressed ones.
- If a comment is ambiguous, flag it instead of guessing.
- Call out CI failures that look unrelated to the PR changes (flaky tests, infra).
