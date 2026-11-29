#!/bin/bash
# Switch to a random background for the current Omarchy theme, never the one
# showing now. Same images as `omarchy theme bg next`: the theme's own plus
# ~/.config/omarchy/backgrounds/<theme>/. Videos are skipped.
# Run every few minutes by omarchy-bg-rotate.timer.

set -uo pipefail

state="$HOME/.local/state/omarchy/current"
theme=$(cat "$state/theme.name" 2>/dev/null) || exit 0
current=$(realpath -q "$state/background")

mapfile -d '' -t images < <(
  find -L "$HOME/.config/omarchy/backgrounds/$theme/" "$state/theme/backgrounds/" -maxdepth 1 -type f \
    \( -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.png' -o -iname '*.webp' -o -iname '*.gif' -o -iname '*.bmp' \) \
    -print0 2>/dev/null
)

choices=()
for image in "${images[@]}"; do
  [[ $(realpath -q "$image") == "$current" ]] || choices+=("$image")
done

(( ${#choices[@]} )) || exit 0
exec omarchy-theme-bg-set "${choices[RANDOM % ${#choices[@]}]}"
