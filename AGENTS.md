# Agent hand-off guide

Read by every coding agent that works here: Claude Code, Antigravity (Gemini), Codex (GPT), Hermes Agent and Muse (Meta).
The shared rules in your global instructions file (Hindsight memory, Obsidian vault) still apply.

## This project
retro-emu: one TypeScript web app emulating the NES, then SNES, then Genesis, for phones (repo workinmanstrokes/retro-emu). Built test-first against public test ROMs only; never add game ROMs or BIOS files.

## Where the state lives
- Current plan: `docs/superpowers/plans/2026-12-23-nes-stage.md` (spec in `docs/superpowers/specs/`).
- Progress ledger: `.superpowers/sdd/2026-12-23-nes-stage/progress.md` (git-ignored, on the main PC). A committed copy for agents on other devices: `docs/progress/nes-stage-progress.md` (snapshot; refresh it when you stop). Work happens on branch `claude/nes-stage`.
- Status (2026-12-27): steps 1-11 done and reviewed (CPU, PPU, APU, mappers 0-4, phone shell, debug panel). Step 12 (installable offline PWA) built with one fix round (commit 19dec5a); its scoped re-review is still to run. Step 13 (playtest, the user's Galaxy S25 check, merge to main) not started. Merging to `main` deploys to GitHub Pages: only after the user's phone check.
- Trust that file and `git log` over your own memory or chat history. Resume from the first unfinished item it lists.
- Hindsight (shared bank `shared`) holds short facts and decisions. Recall at the start, retain at wrap-up, tag `project:retro-emu`.

## One agent at a time
- Only one agent works on a branch at once. Before starting, check `git status` and `git log -3`. If someone else's work is uncommitted, or a commit is under 30 minutes old and the ledger shows that task in progress, stop and ask the user.
- When you stop, commit your work (or leave it clearly uncommitted and say why) and add a line to the progress file saying where you stopped.
- Never rewrite another agent's commits (no force-push, no rebase of pushed work).

## Tools
- GitHub: use the `gh` CLI (already signed in on this PC); pass `-R workinmanstrokes/<repo>` when outside the repo folder.
- Browser checks: the Chrome DevTools MCP server, or Playwright. This PC has Edge, not Chrome: `C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe`.
- Workflow: the superpowers skills (brainstorming → writing-plans → subagent-driven-development or executing-plans, with TDD and reviews).

## Never
- Commit game ROMs, BIOS files, or code copied from other emulators.
