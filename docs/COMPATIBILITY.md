# Compatibility and known issues

Status as of 2026-12-29: **the NES stage has not yet had its scripted S25 phone
playtest** (see `S25-PLAYTEST.md`). Nothing below is a phone result until that
run is recorded here with screenshots. SNES and Genesis are **gated** on the
NES exit criteria in `S25-PLAYTEST.md` — no new system work starts before
they pass.

NES exit gate: PENDING

Do not change the line above to `NES exit gate: PASSED` until every NES exit
criterion in `S25-PLAYTEST.md` has passed on the Galaxy S25 and a dated row
with screenshot evidence is recorded in the matrix below. Until then,
`tests/playtest/nes-exit-gate.test.ts` fails if SNES, Genesis, or Sega code
is added under `src/`, so expanding to a new system cannot silently jump
ahead of the unvalidated NES touch, performance, and storage work.

## What loads today

- User-supplied `.nes` files only (iNES / NES 2.0 header). No ROMs or BIOS
  files are bundled, downloaded, or uploaded; recent games, battery saves,
  and save states live in this device's IndexedDB.
- `.zip` / other archives are **not** opened — extract the `.nes` first.
- Supported mappers (from `src/nes/mappers/mapper.ts`): 0 NROM, 1 MMC1,
  2 UxROM, 3 CNROM, 4 MMC3. Any other mapper is refused with
  "Mapper N isn't supported yet" and the running game is left untouched.

## Matrix (fill in from the S25 run — do not guess rows)

| Date | Device / browser | ROM (homebrew or legally obtained) | Mapper | Launch | Video glitches | Audio | Touch controls | Saves survive reopen | Screenshot |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| _pending_ | Galaxy S25 | _pending_ | | | | | | | |

## Known issues / not yet proven

- Touch play on a real S25 (diagonals, holding B while tapping A, Start/Select
  reach, thumb occlusion, accidental scrolling) is untested on hardware.
- Persistence (library, settings, battery save, save state after close/reopen
  of the installed app) is implemented in IndexedDB/localStorage but not yet
  proven on the installed phone app.
- Presentation: canvas is aspect-preserved (`object-fit: contain`) with
  pixelated scaling; no filters, and no phone screenshots exist yet.
- Only NES exists. SNES/Genesis, and any mapper beyond 0–4, are future work.
