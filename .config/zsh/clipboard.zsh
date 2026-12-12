# Clipboard helper: mirrors to native OS clipboard (Wayland/macOS/X11) AND emits
# OSC 52 when inside Herdr, SSH, or tmux so copies from remote machines reach the
# attached Herdr window.
clip() {
  local tmp
  tmp=$(mktemp) || return $?
  {
    if [[ $# -gt 0 ]]; then
      cat -- "$@" > "$tmp" || return $?
    else
      cat > "$tmp" || return $?
    fi

    if [[ -n "$WAYLAND_DISPLAY" ]] && (( $+commands[wl-copy] )); then
      wl-copy < "$tmp" >/dev/null 2>&1
    elif [[ "$OSTYPE" == darwin* ]] && (( $+commands[pbcopy] )); then
      pbcopy < "$tmp" >/dev/null 2>&1
    elif [[ -n "$DISPLAY" ]] && (( $+commands[xclip] )); then
      xclip -in -selection clipboard < "$tmp" >/dev/null 2>&1
    fi

    if [[ -n "$HC_TERMINAL_ID" || -n "$SSH_TTY" || -n "$SSH_CONNECTION" || -n "$TMUX" ]]; then
      local b64 seq
      b64=$(base64 < "$tmp" | tr -d '\r\n')
      if [[ -n "$TMUX" ]]; then
        seq=$'\033Ptmux;\033\033]52;c;'"${b64}"$'\007\033\\'
      else
        seq=$'\033]52;c;'"${b64}"$'\007'
      fi
      ( printf '%s' "$seq" > /dev/tty ) 2>/dev/null || printf '%s' "$seq"
    fi
  } always {
    rm -f "$tmp"
  }
}

# Override OMZL::clipboard.zsh's clipcopy so `clipcopy` and `copypath` also emit OSC 52
clipcopy() { clip "$@"; }
