#!/bin/bash
# One quiet segment for a Claude Code status line: what Whim is doing in the given project directory, read from the
# files the hooks write (whim.config.json, .whim/paused, .whim/state.json). Prints nothing when the project is not
# tracked, so the segment can always be appended. No network, no jq: it must return at once, every redraw.
#
#   whim ● 2m ago      tracking, last capture two minutes ago
#   whim ● tracking    tracking, nothing captured yet in this session
#   whim ◐ capturing   a capture is running
#   whim ⏸ paused      paused with /whim pause or the viewer tile
#   whim ↑ 2 queued    uploads waiting for the viewer
#   whim ✕ failed      the last capture failed (.whim/last-error.log)
#
# Usage: whim-status.sh <dir>     (or pipe the status line's JSON on stdin and omit <dir>)
dir="$1"
if [ -z "$dir" ]; then
  input=$(cat)
  dir=$(printf '%s' "$input" | sed -n 's/.*"current_dir":"\([^"]*\)".*/\1/p' | head -1)
  [ -z "$dir" ] && dir=$(printf '%s' "$input" | sed -n 's/.*"cwd":"\([^"]*\)".*/\1/p' | head -1)
fi
[ -f "$dir/whim.config.json" ] || exit 0

paused() {
  for f in "$dir/.whim/paused" "$HOME/.whim/paused"; do
    [ -f "$f" ] || continue
    v=$(tr -d '[:space:]' < "$f")
    [ "$v" != "false" ] && [ "$v" != "0" ] && return 0
  done
  return 1
}

if paused; then printf 'whim ⏸ paused'; exit 0; fi

state=$(cat "$dir/.whim/state.json" 2>/dev/null)
status=$(printf '%s' "$state" | sed -n 's/.*"status":"\([a-z]*\)".*/\1/p')
queued=$(printf '%s' "$state" | sed -n 's/.*"queued":\([0-9]*\).*/\1/p')
at=$(printf '%s' "$state" | sed -n 's/.*"at":"\([^"]*\)".*/\1/p')

ago() {
  # ISO time to "just now", "4m ago", "3h ago", "2d ago"; BSD and GNU date differ, so try both.
  local t now s
  t=$(date -j -u -f '%Y-%m-%dT%H:%M:%S' "${1%.*}" '+%s' 2>/dev/null || date -u -d "$1" '+%s' 2>/dev/null) || { printf 'tracking'; return; }
  now=$(date -u '+%s'); s=$((now - t))
  if [ "$s" -lt 60 ]; then printf 'just now'
  elif [ "$s" -lt 3600 ]; then printf '%dm ago' $((s / 60))
  elif [ "$s" -lt 172800 ]; then printf '%dh ago' $((s / 3600))
  else printf '%dd ago' $((s / 86400)); fi
}

case "$status" in
  capturing) printf 'whim ◐ capturing' ;;
  error) printf 'whim ✕ failed' ;;
  queued) printf 'whim ↑ %s queued' "${queued:-1}" ;;
  sent) printf 'whim ● %s' "$(ago "$at")" ;;
  *) if [ -n "$queued" ] && [ "$queued" != "0" ]; then printf 'whim ↑ %s queued' "$queued"; else printf 'whim ● tracking'; fi ;;
esac
