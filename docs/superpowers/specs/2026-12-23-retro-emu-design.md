# Retro Emu: NES, SNES and Genesis in one phone web app (design)

Date: 2026-12-23. Status: approved by the user.

## Intent and why

The user wants to understand how the NES, Super Nintendo and Sega Genesis work by building emulators for them, in that order, and to play the result on their own phone (Samsung S25 Ultra). The emulators are the product. Making games for these consoles (homebrew) is out of scope; the user makes games on Roblox separately.

Success, per console: the user installs the app from a link on their phone, loads a ROM file from the phone, and plays it full-screen with touch controls, at full speed with correct picture and sound.

## Goals

1. One installable web app (PWA) that contains three emulator cores behind one shared shell.
2. Build order NES → SNES → Genesis. Each console is its own stage, with its own plan and branch, and it ends with a phone release.
3. Every chip is built test-first against public test suites, so "it works" is measured rather than eyeballed.
4. The emulators stay understandable. The code is the user's record of how each machine works: each chip lives in its own module, and every hardware fact the code relies on cites its source document.

## Non-goals

- Homebrew game development for these consoles.
- Add-on hardware: Famicom Disk System, Sega CD, 32X, the Super Game Boy. SNES cartridge co-processors (Super FX, SA-1, DSP-1 and others) are a possible later stage, not part of v1.
- Netplay, rewind, cheats, shaders and filters, and a ROM library browser with cover art.
- A native Android app or a Play Store listing. It may be wrapped with Capacitor later, like the user's other games, but not in v1.
- Transistor-level or decapping work. Accuracy targets the behavior that the test suites check.

## Anti-goals (failure even if it technically works)

- Shipping, linking to or downloading copyrighted game ROMs or console BIOS files. The app only plays files the user picks. None of the three consoles needs a BIOS.
- Copying code from existing emulators (FCEUX, Mesen, bsnes, Genesis Plus GX and others). They can be read as references for behavior, but every line here is written fresh from the hardware documentation. Many are GPL-licensed, and copying would also defeat the point, which is to understand the hardware.
- A desktop-only app: anything that doesn't fit and play on the phone screen.
- A core that works but can't be followed: magic numbers without a cited source, or one giant file per console.

## Constraints

- The user's PC has Node 26 and Python 3.13. It has no C or Rust toolchain, and Chrome is missing, so tests run on Edge (`C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe`) or Playwright's own browser.
- The phone is the performance target: a steady 60 fps on the S25 Ultra in Chrome. Desktop speed doesn't count.
- The shipping path follows the user's standing ship-phone-app requirements: an installable PWA, it fits the screen with no zoom, it has a polished look, and it's pushed to the user's GitHub with GitHub Pages on.
- Each console's work goes on its own `claude/*` branch and lands on `main` by PR.

## Approaches

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| A | One TypeScript web app: a shared shell plus one core per console | Fastest to a playable NES, and the shell is built once and reused. JavaScript is the slowest option; the SNES is the risk. | **Chosen by the user.** |
| B | Three separate apps, one per console | Each stands alone and is simpler to reason about, but touch controls, saves and audio are built three times, plus three repos and three installs. | Rejected: duplicated work. |
| C | Rust compiled to WebAssembly in a web app | Near-native speed, but it needs a new toolchain and language, and it's slower to get a first playable console. | Rejected for now. It stays the escape hatch for the SNES's hot loops (see Risks). |

## The design

### Stack (Claude's call, as the user handed over the how)

- TypeScript, Vite, and no UI framework: plain DOM for the menus, plus a `<canvas>` for the picture.
- Vitest for unit and test-ROM suites (Node, headless, fast). Playwright for browser and phone-viewport checks.
- Video: a canvas 2D `putImageData` of a 32-bit framebuffer, scaled with nearest-neighbour and letterboxed. WebGL is an option later only if profiling demands it.
- Audio: an AudioWorklet fed from a ring buffer. The emulator syncs to the audio clock. If the worklet is starved, it falls back to frame-paced timing.
- Storage: IndexedDB for battery saves (SRAM), save states, and the last ROMs opened (the file bytes, kept on the device only).
- Input: an on-screen touch pad drawn per console (NES: D-pad, A, B, Select, Start; SNES adds X, Y, L, R; Genesis has A, B, C and Start, with X, Y, Z and Mode optional), plus Bluetooth controllers through the Gamepad API.

### Shape of the code

```
src/
  shell/            shared: UI, ROM picker, input, audio out, video out, saves, scheduler
  core/             shared interfaces: Core, Bus, Clock, SaveState; test-ROM harness helpers
  nes/              cpu6502, ppu, apu, mappers/, cartridge (iNES/NES 2.0), bus
  snes/             cpu65816, ppu (PPU1/PPU2), smp (SPC700), dsp, dma, cartridge (LoROM/HiROM), bus
  genesis/          cpu68000, z80, vdp, ym2612, psg (SN76489), cartridge, bus
tests/
  <console>/        unit tests + test-ROM runners
  roms/             only freely licensed test ROMs, each with its licence noted in tests/roms/SOURCES.md
docs/
  hardware/<console>/   the user's own notes: how each chip works, with sources cited
```

Every core implements one `Core` interface (load a ROM, run one frame, read the framebuffer, read audio samples, set the buttons, save and load state). The shell only knows that interface, so adding a console doesn't change the shell.

### Per-stage loop (the same for all three consoles)

1. **Research.** Gather the hardware references (NES: NESdev wiki; SNES: fullsnes, SNESdev wiki, anomie's docs; Genesis: Plutiedev, the Sega2 docs, gendev). Write `docs/hardware/<console>/` notes, citing every source. Ruflo swarm agents may research chips in parallel; the notes are reviewed before any code.
   A reviewer agent checks the notes against their sources; that is the gate to step 2.
2. **CPU first, test-first.** Each opcode is checked against the per-instruction JSON tests in SingleStepTests (6502, 65816, 68000, Z80, SPC700), then the console's whole-CPU test ROM (for example nestest).
3. **Memory map and bus**, then **video**, then **audio**, then **cartridge types**, each gated by its test ROMs.
4. **Shell integration:** the core plugs into the shared shell; touch layout and button mapping.
5. **Phone release** (ship-phone-app): PWA build, screenshots at 360x780, 390x844 and 412x915, an overflow check, the console log clean, and a push to GitHub with Pages.
6. **Playtest gate** (game-build-critique): play freely licensed homebrew through the app in Playwright with touch on, checking for errors, stalls and memory growth, and recording sessions with ruflo-browser so later changes can be screenshot-diffed against them.

### Debugging and reverse-engineering tools (decided by the user)

Each stage builds these for its console, behind a debug panel in the app. On the phone it opens from the menu; on the desktop it docks beside the picture.

- **Disassembler and trace log.** Turns ROM bytes into readable CPU instructions for that console's CPUs (6502; 65816 and SPC700; 68000 and Z80). Logs each instruction as it runs, in the nestest log format for the NES, so traces can be diffed against reference logs.
- **Debugger.** Pause, step one instruction, step one frame, and set breakpoints on an address, on a memory read or write, and on a scanline.
- **Memory viewer.** RAM, cartridge RAM and the I/O registers, live and editable.
- **Video viewer.** Tile and pattern memory, palettes, the sprite/object list, and each background layer drawn on its own (NES nametables; SNES BG1-4 and Mode 7; Genesis planes A and B and the window).
- **Sound viewer.** Each sound channel's state and a live waveform.

The tools read a core's state only through the `Core` interface plus an optional `Debug` interface, so they cost nothing when closed. They are part of each stage's definition of done.

### Definition of done per stage

| Console | Must pass | Cartridge support in v1 |
|---|---|---|
| NES | nestest (official and unofficial opcodes), SingleStepTests 6502, the blargg CPU, PPU and APU test ROMs (a list fixed in the stage plan), 60 fps on the phone | Mappers 0, 1, 2, 3 and 4 (NROM, MMC1, UxROM, CNROM, MMC3), roughly 80% of the library |
| SNES | SingleStepTests 65816 and SPC700, PeterLemon's SNES CPU/PPU test ROMs (list fixed in the stage plan), 60 fps on the phone | LoROM and HiROM, no co-processor chips |
| Genesis | SingleStepTests 68000 and Z80, VDP and sound test ROMs (list fixed in the stage plan), 60 fps on the phone | Standard cartridges with SRAM; no mapper boards beyond the basic Sega mapper |

A stage is done when its suite is green in CI, the phone release is live, the user's phone check passes (see Measuring on the phone), and the playtest gate passes.

### Tooling roles (Claude's call)

| Tool | Role |
|---|---|
| superpowers: brainstorming → writing-plans → executing-plans / subagent-driven-development | One design and plan per stage; the stage plan runs on its own branch |
| superpowers: test-driven-development, systematic-debugging, verification-before-completion | Every opcode and chip behavior is RED→GREEN; a failing test ROM triggers a root-cause investigation, never a special case |
| ruflo-swarm and ruflo-core agents (researcher, coder, reviewer) | Parallel chip research and per-chip implementation inside a stage; a reviewer checks against the hardware notes |
| ruflo-browser | Recorded play sessions and screenshot diffs between builds |
| ruRE (Ruflo `rure_analyze_js_app`, `rure_find_feature`) | Mapping the emulator's own TypeScript as it grows. It cannot read console ROMs (it handles PC binaries, JS, .NET, CUDA and EVM only); the debug tools above do the console-side reverse engineering |
| ship-phone-app | Each stage's phone release |
| game-build-critique | Each stage's playtest gate |
| chrome-devtools-mcp (performance traces) | Desktop profiling of hot loops; the phone overlay decides the 60 fps goal |
| roblox-dev | Not used: it is Luau/Roblox-specific |

### Risks

- **The SNES in JavaScript on a phone.** A cycle-accurate SNES is the heaviest of the three. Mitigation: build the SNES first with scanline-level timing, profile on the phone, and only if it misses 60 fps move the hottest code (the PPU line renderer, then the 65816 core) to WebAssembly. Rust would be the language; the toolchain gets installed then, not now.
- **Audio timing on mobile.** The audio clock drifts against the display refresh. Mitigation: sync to the audio clock, use a dynamic rate control of about ±0.5%, and test with Bluetooth earbuds, which add latency.
- **Test ROM licences.** Only redistributable test ROMs are committed. Anything else is downloaded by a script into a git-ignored folder, with its source recorded.

### Who does what

- **Claude builds it; the user reads along** (decided by the user). Claude and Ruflo agents write the research notes, the tests and the code. Chips may be split across parallel agents.
- **Gates are agent-reviewed.** A reviewer agent checks each stage's research notes against their cited sources before coding starts, and reviews each chip against the notes. No stage waits on the user except for the phone check and the release push.
- **The notes are for the user.** `docs/hardware/<console>/` is written in plain English for a reader who is learning, with diagrams in text where they help: what the chip does, how it talks to the rest of the machine, and the quirks that matter. Every hardware fact cites its source.

### Measuring on the phone (Claude's call)

- The app has a toggleable stats overlay that shows fps, frame time (average and worst over the last 5 s) and audio underruns per minute.
- The phone check per stage: the user runs a set homebrew or test ROM on the S25 Ultra for 2 minutes with the overlay on and sends a screenshot. Pass means 60 fps average, a worst frame under 20 ms, and 0 underruns. This is the only measurement that counts for the 60 fps goal and for the SNES WebAssembly decision.
- Desktop checks (Playwright on Edge, and a CPU-throttled benchmark of frames per second per core) run in CI to catch regressions between phone checks. They never replace the phone check.

### Region (Claude's call)

- v1 targets NTSC (US and Japanese, 60 Hz) timing only. PAL games are not supported in v1.
- From the start, all timing values (master clock, scanlines per frame, frame rate) live in one per-region table that the scheduler and video chips read, so PAL can be added later without reworking the cores. Only NTSC is tested in v1.

## Decided by the user

- Design approved (2026-12-23).
- GitHub account: **workinmanstrokes** (repo `workinmanstrokes/retro-emu`, Pages at `https://workinmanstrokes.github.io/retro-emu/`).
- Debugging and reverse-engineering tools in every stage (2026-12-23).
- Claude builds it; the user reads along (2026-12-23).
- Emulators only, no homebrew (2026-12-23).
- Approach A: one web app for all three consoles (2026-12-23).
- Order: NES, then SNES, then Genesis.
- Use the user's game-dev skills (ship-phone-app, game-build-critique) as well as superpowers and Ruflo.

## Left to the builder

- Internal module APIs beyond the `Core` interface, file names, and code style.
- The exact test ROM lists per stage (fixed in each stage plan from what is freely available).
- The visual design of the shell and touch pads, within ship-phone-app's polish bar.
- Whether a chip is written by one agent or split across a swarm.
