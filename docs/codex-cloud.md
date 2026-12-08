# Codex Cloud Setup

Use this when creating or updating the Codex cloud environment for this repo. What setup, maintenance, dev and check do: the scripts in `.codex/`.

## Environment Settings

In Codex web, create an environment for `anthonylim24/anthonyl.im` and set:

- **Node.js:** `26`
- **Setup script:** `bash .codex/setup.sh`
- **Maintenance script:** `bash .codex/maintenance.sh` (Codex runs it when it resumes a cached container on a newer branch)
- **Internet access:** setup needs it for Bun and dependency installs. Agent-phase internet can stay off unless a task needs docs or external APIs.

Codex runs the setup script in a separate Bash session, which is why `.codex/setup.sh` writes the Bun path and nvm loader to `~/.bashrc`.

## Safe Default Environment

Never put production secrets in the env files setup seeds from `.codex/root.env.example` and `.codex/frontend.env.local.example`. A task that needs live integrations gets narrowly scoped variables in Codex settings.

## Claude Code cloud

Setup/verify are `bash .claude/cloud/setup.sh` and `bash .claude/cloud/verify.sh` (wrappers around `.codex/*`). See [`.claude/cloud/README.md`](../.claude/cloud/README.md).
