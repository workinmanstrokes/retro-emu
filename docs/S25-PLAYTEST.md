# Scripted S25 playtest — NES exit gate

Run this on the Galaxy S25 before any SNES/Genesis work. Record pass/fail and
screenshots in `COMPATIBILITY.md`; a step that was not run is "not run",
never a pass.

## Setup
- [ ] Clean install: remove the installed app/site data, install fresh from
      the browser, launch from the home-screen icon.
- [ ] Import a legally obtained or homebrew `.nes` ROM (note mapper if known).

## Checks (record pass/fail for each)
- [ ] Launch to gameplay; title shown; no zoom or horizontal scroll.
- [ ] Rotation portrait <-> landscape mid-game; controls reachable both ways.
- [ ] Background the app for 1 minute, resume; game and audio recover.
- [ ] Audio: starts after first tap, no persistent crackle/dropout.
- [ ] Frame pacing: 10 minutes continuous play, no progressive slowdown.
- [ ] Touch stress: diagonals, rapid direction changes, hold B while tapping
      A, hold a direction while tapping Start/Select; no accidental scrolling,
      no missed multi-touch, Start/Select reachable without looking.
- [ ] Adjust Menu -> Touch controls size/opacity/raise + vibration off/on;
      repeat touch stress. Repeat with a second hand size or grip if possible.
- [ ] Persistence: save a state and (battery game) make progress, close the
      installed app fully, reopen: recent game reopens without re-importing,
      settings, battery save, and save state all survive.

## NES exit criteria (all must pass before SNES work)
Clean install, reliable import, persistent library/settings/saves, stable
audio, and touch controls that survive a fast action game — each evidenced
by a dated row in `COMPATIBILITY.md`, not by assertion.

Only after all of the above pass on hardware may the `NES exit gate: PENDING`
line in `COMPATIBILITY.md` be changed to `NES exit gate: PASSED`.
`tests/playtest/nes-exit-gate.test.ts` enforces this ordering: while the gate
is pending it fails if SNES, Genesis, or Sega code appears under `src/`.
