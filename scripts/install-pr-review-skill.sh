#!/usr/bin/env bash
set -euo pipefail

root_dir="$(cd "$(dirname "$0")/.." && pwd)"
source_file="$root_dir/skills/pr-review-fix/SKILL.md"

for skill_dir in \
  "$HOME/.codex/skills/pr-review-fix" \
  "$HOME/.claude/skills/pr-review-fix" \
  "$HOME/.gemini/config/skills/pr-review-fix"; do
  mkdir -p "$skill_dir"
  if ! cmp -s "$source_file" "$skill_dir/SKILL.md"; then
    install -m 644 "$source_file" "$skill_dir/SKILL.md"
  fi
done
