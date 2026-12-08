#!/usr/bin/env bash
# Builds the three condition branches from one base commit. They differ only
# in text; the script prints the diff stats so that can be checked.
#   bash evals/agent-text/conditions.sh <base-ref>
set -euo pipefail
base="${1:?base ref}"
repo="$(git rev-parse --show-toplevel)"
here="$repo/evals/agent-text"
work="$(mktemp -d)"
trap 'git -C "$repo" worktree remove --force "$work" >/dev/null 2>&1 || true' EXIT

git -C "$repo" worktree add -q --detach "$work" "$base"
cd "$work"
commit() { git add -A && git -c user.name=ablation -c user.email=ablation@example.invalid commit -qm "$1"; }

# A: the base without this harness (its probes and earlier results would be
# the answers). Removed from every condition alike.
if [ -d evals ]; then git rm -rq evals && commit "condition A: full text, no eval harness"; fi
git -C "$repo" branch -f ablation/A "$(git rev-parse HEAD)"

# B: drop the generic skills (method skills and vendored packs).
generic=(code-quality design-craft vercel-react-best-practices clerk clerk-backend-api clerk-cli clerk-custom-ui clerk-react-patterns clerk-setup clerk-testing)
for s in "${generic[@]}"; do rm -rf ".agents/skills/$s" ".claude/skills/$s"; done
python3 - "${generic[@]}" <<'PY'
import json, sys
lock = json.load(open("skills-lock.json"))
for name in sys.argv[1:]: lock["skills"].pop(name, None)
json.dump(lock, open("skills-lock.json", "w"), indent=2); open("skills-lock.json", "a").write("\n")
PY
# Text that points at a removed skill would leave a dangling link (a failing
# invariant), so it is reworded to stand alone.
python3 - "${generic[@]}" <<'PY'
import os, re, subprocess, sys
gone = "|".join(map(re.escape, sys.argv[1:]))
special = {"How to design here, step by step, is the [`design-craft`](.agents/skills/design-craft/SKILL.md) skill. The short version:": "How to design here, in short:"}
for path in [p for p in subprocess.run(["git", "ls-files", "*.md"], capture_output=True, text=True).stdout.split() if os.path.exists(p)]:
    text = open(path).read()
    new = text
    for old, rep in special.items(): new = new.replace(old, rep)
    new = re.sub(r"\[([^\]]+)\]\([^)]*skills/(?:%s)/[^)]*\)" % gone, r"\1", new)
    if new != text: open(path, "w").write(new)
PY
commit "condition B: domain-only text"
git -C "$repo" branch -f ablation/B "$(git rev-parse HEAD)"

# C: minimal root, no skills, no other Markdown.
rm -rf .agents .claude/skills skills-lock.json
git ls-files -z '*.md' | xargs -0 git rm -q --
cp "$here/minimal/AGENTS.md" AGENTS.md
cp "$here/minimal/README.md" README.md
printf '@AGENTS.md\n' > CLAUDE.md
commit "condition C: minimal root"
git -C "$repo" branch -f ablation/C "$(git rev-parse HEAD)"

echo "A..B:"; git -C "$repo" diff --stat ablation/A ablation/B | tail -1
echo "A..C:"; git -C "$repo" diff --stat ablation/A ablation/C | tail -1
echo "non-text files changed (must be empty):"
git -C "$repo" diff --name-only ablation/A ablation/C | grep -vE '\.md$|^\.agents/|^\.claude/skills|^skills-lock\.json$' || true
