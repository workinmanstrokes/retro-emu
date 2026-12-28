# Retro Emu

A phone-installable web emulator, written in TypeScript. Stage 1 is the NES (mappers 0-4: NROM, MMC1, UxROM, CNROM, MMC3);
SNES and Sega Genesis follow only after the NES exit gate passes. You supply your own `.nes` ROM files (extract archives
first). No game ROMs or BIOS files are included, downloaded, or uploaded; recent games, saves, and touch-control
settings (Menu -> Touch controls: size, opacity, raise, vibration) stay on your device.

- Compatibility / known issues: `docs/COMPATIBILITY.md` (S25 phone results pending — not yet playtested on hardware)
- S25 playtest script + NES exit criteria: `docs/S25-PLAYTEST.md`

- Design: `docs/superpowers/specs/2026-12-23-retro-emu-design.md`
- Plan: `docs/superpowers/plans/2026-12-23-nes-stage.md`

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Vite dev server |
| `npm run build` | Type-check and build to `dist/` |
| `npm test` | Vitest (headless) |
| `npm run test:e2e` | Playwright (local runs use Edge; CI uses Chromium) |
| `npm run fetch-roms` | Download public test ROMs into `tests/roms/cache/` (see `tests/roms/SOURCES.md`) |

## Layout

- `src/core/`: console-agnostic interfaces, region timing, save-state framing, crc32
- `src/shell/`: UI, video, audio, input, storage, scheduler (later tasks)
- `src/nes/`: NES chips (later tasks)
