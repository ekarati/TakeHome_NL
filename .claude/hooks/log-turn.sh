#!/bin/sh
# Appends user prompts and final assistant replies to docs/prompt-log.md.
# Runs as a Claude Code hook (zero model tokens). Usage: log-turn.sh prompt|reply
# Never blocks the session: always exits 0. Redacts key-like strings.
LOG="${CLAUDE_PROJECT_DIR:-.}/docs/prompt-log.md"
mkdir -p "$(dirname "$LOG")" 2>/dev/null
IN=$(cat)
TS=$(date '+%Y-%m-%d %H:%M:%S %Z')
TP=$(printf '%s' "$IN" | jq -r '.transcript_path // empty')
MODEL=$(printf '%s' "$IN" | jq -r '.model // empty')
if [ -z "$MODEL" ] && [ -n "$TP" ] && [ -f "$TP" ]; then
  MODEL=$(jq -rs '[.[]|select(.message.model?)|.message.model]|last // empty' "$TP" 2>/dev/null)
fi
redact() { sed -E 's/(nk_|st_|sk-or-v1-|sk-)[A-Za-z0-9_-]{16,}/[REDACTED]/g'; }
case "$1" in
  prompt)
    TEXT=$(printf '%s' "$IN" | jq -r '.prompt // empty' | redact)
    printf '\n---\n## %s | model: %s\n\n### Prompt\n%s\n' "$TS" "${MODEL:-unknown}" "$TEXT" >> "$LOG" ;;
  reply)
    TEXT=$(printf '%s' "$IN" | jq -r '.last_assistant_message // empty')
    if [ -z "$TEXT" ] && [ -n "$TP" ] && [ -f "$TP" ]; then
      TEXT=$(jq -rs '[.[]|select(.type=="assistant")]|last|[.message.content[]?|select(.type=="text")|.text]|join("\n")' "$TP" 2>/dev/null)
    fi
    printf '\n### Response (%s, model: %s)\n%s\n' "$TS" "${MODEL:-unknown}" "$(printf '%s' "$TEXT" | redact)" >> "$LOG" ;;
esac
exit 0
