---
name: issue-pick
description: Sync with latest main, evaluate open GitHub issues, pick one to work on, create a git worktree branch, and open a new Herdr tab in the background running agy with an initial prompt to plan and implement the issue. Use when the user asks to pick a GitHub issue to work on.
---

# Pick a GitHub Issue (Worktree + Herdr + agy)

## Context

First list open issues and inspect the repository:
- `gh issue list --state open --limit 20 --json number,title,labels,assignees,createdAt`
- `git branch --show-current`
- `git status --short`

## Task

Fetch latest changes from the base branch, pick an open issue, create a git worktree branch for it, and open a new Herdr tab in that worktree running `agy` with an initial prompt to plan and implement the issue.

### 1. Sync with latest main

Determine the default base branch (`main`, falling back to `master` or `develop` if `main` does not exist):

```bash
git fetch origin
```

If the current checkout is already on `<base>` and `git status --porcelain` is clean, fast-forward it as well:

```bash
git pull --ff-only origin <base>
```

If the current checkout is dirty or on a different branch, leave it untouched — the new worktree will branch directly from `origin/<base>`.

### 2. Pick an issue

Evaluate open issues by priority labels, age, scope clarity, and blocking relationships.

- If one clear candidate: present it and ask the user to confirm or pick another.
- If 2–4 good candidates: use `ask_question` with issue number, title, and a one-line rationale per option.
- If no open issues: tell the user and stop.

Fetch the selected issue's full details (`gh issue view <number> --json number,title,body,labels,url`).

### 3. Create the worktree branch

Slugify the issue title: lowercase, hyphens for spaces, strip special characters, max 50 chars. Name: `feat/issue-<number>-<slug>` (or `fix/issue-<number>-<slug>` if the issue has a bug label).

Resolve the main checkout root:

```bash
main_repo=$(git rev-parse --path-format=absolute --git-common-dir | sed 's|/\.git$||')
```

Create (or reuse) the worktree from `origin/<base>`:

- **If `wt` (worktrunk) is installed:**
  - If `refs/heads/<branch>` already exists:
    ```bash
    wt -C "$main_repo" switch --no-cd --format json "<branch>"
    ```
  - Otherwise:
    ```bash
    wt -C "$main_repo" switch --no-cd --format json --create --base "origin/<base>" "<branch>"
    ```
  - Read `.path` from the JSON output as `wt_path`.

- **If `wt` is not installed (plain `git worktree`, matching `~/.config/worktrunk/config.toml`):**
  - Sanitize `<branch>` by replacing characters outside `[A-Za-z0-9._-]` with `-` and trimming leading/trailing `-`:
    ```bash
    wt_path="${main_repo}/../$(basename "$main_repo")-worktrees/${sanitized_branch}"
    ```
  - If `refs/heads/<branch>` already exists:
    ```bash
    git -C "$main_repo" worktree add "$wt_path" "<branch>"
    ```
  - Otherwise:
    ```bash
    git -C "$main_repo" worktree add -b "<branch>" "$wt_path" "origin/<base>"
    ```
  - If `~/.config/worktrunk/copy-local-files` is executable, run it inside `"$wt_path"` with `"$main_repo"` so small local ignored files (`.env`, `.vscode/`, etc.) carry over.

### 4. Open the worktree tab in Herdr and launch `agy`

Build a clear, self-contained `initial_prompt` for `agy` that includes:
- The selected issue (`#<number>`: `<title>`, `<url>`) and its body / acceptance criteria
- The branch name (`<branch>`)
- Instructions to inspect the relevant parts of the codebase, draft an implementation plan first, and then implement and verify the feature/fix (running build/tests)

Check whether `herdr-app` is available and reachable (`herdr-app status`).

- **If `herdr-app` is reachable:**
  - Find the repo's local space in `herdr-app ls` (matching `folder == "$main_repo"` or `name == "$(basename "$main_repo")"` with `machine == null`):
    ```bash
    repo_name=$(basename "$main_repo")
    target_space=$(herdr-app ls | jq -r --arg repo "$main_repo" --arg name "$repo_name" \
      '[.spaces[] | select(.machine == null) | select(.folder == $repo or .name == $name)][0].id // empty')
    ```
  - Check whether a tab/pane for this worktree already exists (a tab named `"$branch"` in `target_space` from `herdr-app ls`, or a live terminal in `hc ls --json` whose `cwd` is inside `"$wt_path"`):
    - If one already exists with an active agent, leave it running without stealing focus (do **not** call `pane.focus`, `tab.select`, or `space.select`) and mention the existing tab in the handoff summary instead of starting a duplicate session.
  - Otherwise:
    - If `target_space` is empty (no space open for this repo yet), create the repo space on the main checkout first so Tab 1 stays on the main checkout (pass `focus: false` so it does not steal focus from whatever agent the user is currently typing in):
      ```bash
      if [[ -z "$target_space" ]]; then
        target_space=$(herdr-app do space.new "$(jq -n --arg folder "$main_repo" '{folder: $folder, machine: "", focus: false}')" | jq -r '.space // empty')
      fi
      ```
    - Create a new tab in the background (`focus: false`) in `target_space` named `"$branch"` inside `"$wt_path"`, launching `agy` interactively (`-i` / `--prompt-interactive`) with `initial_prompt` (use `jq` to safely encode the JSON payload, and pass session-only `--settings` to auto-trust worktrees under `~/projects/` without modifying `settings.json`). Do **not** call `tab.select` or `pane.focus` after creating it, so focus stays wherever the user is working:
      ```bash
      if [[ "$wt_path/" == "$HOME/projects/"* ]]; then
        agy_settings=$(jq -nc --arg p "$wt_path" '{trustedWorkspaces: [$p]}')
        payload=$(jq -n --arg space "$target_space" --arg folder "$wt_path" --arg name "$branch" --arg settings "$agy_settings" --arg prompt "$initial_prompt" \
          '{space: $space, folder: $folder, name: $name, focus: false, argv: ["agy", "--settings", $settings, "-i", $prompt]}')
      else
        payload=$(jq -n --arg space "$target_space" --arg folder "$wt_path" --arg name "$branch" --arg prompt "$initial_prompt" \
          '{space: $space, folder: $folder, name: $name, focus: false, argv: ["agy", "-i", $prompt]}')
      fi
      herdr-app do tab.new "$payload"
      ```
- **Fallback (if `herdr-app` is unavailable or unreachable):**
  - Tell the user the worktree branch `<branch>` and path `"$wt_path"` are ready, and include the command to start `agy` there:
    ```bash
    cd "$wt_path" && agy -i "<initial_prompt>"
    ```

### 5. Handoff summary

Do **not** modify code in the original checkout. Give the user a concise summary:
- Selected issue (`#<number>`, title, URL)
- Key acceptance criteria / technical notes from the issue body
- Created branch name and worktree path
- Confirmation that `agy` was launched in the new Herdr tab (or the fallback command if Herdr wasn't reachable)
