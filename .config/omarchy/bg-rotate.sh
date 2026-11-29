#!/bin/bash
# Switch to a random background from ~/Pictures/backgrounds (shared by every
# theme), never the one showing now. The theme's own backgrounds are left out;
# they're still reachable with `omarchy theme bg next` and the switcher.
# Videos are skipped. Run every few minutes by omarchy-bg-rotate.timer.

set -uo pipefail

shared="$HOME/Pictures/backgrounds"
current=$(realpath -q "$HOME/.local/state/omarchy/current/background")

mapfile -d '' -t images < <(
  find -L "$shared/" -maxdepth 1 -type f \
    \( -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.png' -o -iname '*.webp' -o -iname '*.gif' -o -iname '*.bmp' \) \
    -print0 2>/dev/null
)

choices=()
for image in "${images[@]}"; do
  [[ $(realpath -q "$image") == "$current" ]] || choices+=("$image")
done

(( ${#choices[@]} )) || exit 0
exec omarchy-theme-bg-set "${choices[RANDOM % ${#choices[@]}]}"
