#!/usr/bin/env python3
"""Stop hook: at >= LIMIT context tokens, write .claude/handoff.md and warn the user to /clear."""
import json, os, re, subprocess, sys, tempfile, datetime

LIMIT = 150_000
data = json.load(sys.stdin)
if data.get("stop_hook_active"):
    sys.exit(0)

def text_of(msg):
    c = msg.get("content")
    if isinstance(c, str):
        return c
    return "\n".join(b.get("text", "") for b in c or [] if isinstance(b, dict) and b.get("type") == "text")

used, last_user, last_asst = 0, "", ""
try:
    with open(data["transcript_path"]) as f:
        for line in f:
            try:
                e = json.loads(line)
            except ValueError:
                continue
            m = e.get("message") or {}
            if e.get("type") == "assistant" and not e.get("isSidechain"):
                u = m.get("usage") or {}
                n = u.get("input_tokens", 0) + u.get("cache_read_input_tokens", 0) + u.get("cache_creation_input_tokens", 0)
                if n:
                    used = n
                t = text_of(m).strip()
                if t:
                    last_asst = t
            elif e.get("type") == "user" and not e.get("isSidechain") and not e.get("isMeta"):
                t = text_of(m).strip()
                if t and not t.startswith(("<", "[")):
                    last_user = t
except OSError:
    sys.exit(0)

if used < LIMIT:
    sys.exit(0)

root = data.get("cwd") or os.getcwd()
def git(*a):
    try:
        return subprocess.run(["git", "-C", root, *a], capture_output=True, text=True, timeout=15).stdout.strip()
    except Exception:
        return ""

status = git("status", "--short") or "(clean)"
stat = git("diff", "--stat", "HEAD")
uniforms = sorted({l[1:].strip() for l in git("diff", "-U0", "HEAD").splitlines()
                   if l.startswith("+") and not l.startswith("+++") and re.search(r"\b[uU][A-Z]\w*|uniform", l)})[:30]
commits = git("log", "--oneline", "-5")

out = f"""# Handoff ({datetime.datetime.now():%Y-%m-%d %H:%M}, ~{used // 1000}k tokens used)

Branch: `{git("branch", "--show-current")}`

## Last request
{last_user[:1500] or "(none found)"}

## Last assistant message
{last_asst[:2000] or "(none found)"}

## Changed files
```
{status}
```
{("```\n" + stat + "\n```") if stat else ""}

## Added lines that look like uniform / tuning changes
{chr(10).join("- `" + u[:160] + "`" for u in uniforms) or "(none detected)"}

## Recent commits
```
{commits}
```

Resume: read this file, then continue from "Last request".
"""
path = os.path.join(root, ".claude", "handoff.md")
os.makedirs(os.path.dirname(path), exist_ok=True)
with open(path, "w") as f:
    f.write(out)

marker = os.path.join(tempfile.gettempdir(), f"token-guard-{data.get('session_id', 'x')}")
if not os.path.exists(marker):
    open(marker, "w").close()
    print(json.dumps({"systemMessage": f"[TOKEN GUARD] Context is ~{used // 1000}k tokens (limit {LIMIT // 1000}k). "
                      f"Handoff written to .claude/handoff.md. Run /clear, then tell me to read it."}))
