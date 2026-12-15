#!/usr/bin/env python3
"""Append Codex user prompts to the project prompt log without hook output."""
import datetime
import json
import pathlib
import sys

try:
    event = json.load(sys.stdin)
    prompt = event.get('prompt', '')
    if prompt:
        log = pathlib.Path(__file__).resolve().parent.parent / 'docs' / 'prompt-log2.md'
        now = datetime.datetime.now().astimezone().strftime('%Y-%m-%d %H:%M:%S %Z')
        model = event.get('model', 'unknown')
        with log.open('a', encoding='utf-8') as out:
            out.write(f'\n## {now} | model: {model}\n\n{prompt}\n')
except (OSError, ValueError, TypeError):
    pass
