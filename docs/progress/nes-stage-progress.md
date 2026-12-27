# SDD ledger — plan: C:/Users/mscof/Projects/retro-emu/docs/superpowers/plans/2026-12-23-nes-stage.md
Spec: C:/Users/mscof/Projects/retro-emu/docs/superpowers/specs/2026-12-23-retro-emu-design.md
Branch: claude/nes-stage (main at ad2bc79 holds spec + plan; pushed to workinmanstrokes/retro-emu, public)

## Pre-flight scan
| Tasks | Produces → consumes | Found |
|---|---|---|
| T1 → T5, T10, T11 | Core / Debug / LoadResult / Frame types | consistent |
| T1 → T6, T8 | RegionTiming REGIONS.ntsc | consistent |
| T1 → T5, T10 | packState/unpackState; where the header is applied is unstated | Ruling R2 |
| T3 → T4, T5 | Cpu6502, CpuBus | consistent |
| T4 → T6 | traceLine(cpu, read, ppuDot) PPU column | consistent |
| T5 → T6, T9 | Mapper interface incl. onPpuA12, irqLine | consistent |
| T5 → T6, T7, T8, T9 | runBlargg / screenText harness | consistent |
| T5 → T8 | cpu_interrupts may be `todo` until APU frame IRQ | consistent |
| T10 → T11, T12 | shell menu "Debug"; vite.config base './' set in T12 | consistent |
| T1 → T13 | fetch script extended with homebrew | consistent |
| T1 self | Step 1 (repo create) | done by controller during setup — Ruling R1 |
| T1 self | Step 6 says "6 passed"; tests listed are 5 (3 state, 2 region/crc) + crc = see R3 | Ruling R3 |
| T2 self | Step 1 says "Ruflo researcher agents … in parallel"; implementer contract forbids subagents | Ruling R4 |
| T10 self | AudioOut type used by Scheduler, not defined in any Interfaces block | Ruling R5 |
| T11 self | e2e "closing restores 60 fps on the desktop benchmark" — no benchmark exists in the plan | Ruling R6 |
| T13 self | ruflo-browser may be unreachable (Ruflo MCP fails with EPERM when the session cwd is System32) | Ruling R7 |
| T3–T9 self | tests specified match code specified | consistent |

Setup: Ruling R1: controller ran T1 Step 1 (git init, gh repo create workinmanstrokes/retro-emu --public, spec+plan pushed to main, branch claude/nes-stage) because the SDD workspace needs a repo — cost if wrong: none.
Setup: Ruling R2: Core.saveState() returns packState()-framed bytes and Core.loadState() calls unpackState(); the shell never frames states itself. Error strings: different romId → "This save is from a different game." — cost if wrong: one call moves to the shell.
Setup: Ruling R3: T1 Step 6 expects every test in tests/core to pass (state ×3, region ×1, crc32 ×1 = 5), not literally 6 — cost if wrong: none.
Setup: Ruling R4: T2 is written by the single implementer (no subagents, per the implementer contract); the plan's "reviewer agent" gate is the controller-dispatched task reviewer, briefed to check each note against its cited source; REVIEW.md is written after that review passes — cost if wrong: slower notes, no parallelism.
Setup: Ruling R5: T10 defines `interface AudioOut { readonly sampleRate: number; push(samples: Float32Array, n: number): void; buffered(): number /* samples queued */; underruns(): number; resume(): Promise<void>; suspend(): Promise<void> }` in src/shell/audio.ts — cost if wrong: rename only.
Setup: Ruling R6: T11's "restores 60 fps" e2e becomes: after the panel closes, no debug refresh timer remains (spy on setInterval/clearInterval or a `panel.isRefreshing()` probe) and Debug.trace is off — cost if wrong: weaker perf proof; the user's phone check still decides fps.
Setup: Ruling R7: T13 Step 4 uses ruflo-browser browser-record if the Ruflo MCP is reachable; otherwise Playwright traces (`trace: 'on'`) saved under test-results/recordings/ and their paths recorded in docs/hardware/nes/README.md — cost if wrong: no ruvector trajectory, still replayable.
Setup: model plan — implementers: sonnet for T1, T5, T8, T9, T10, T11, T12, T13, T2; opus for T3/T4 (cycle-exact CPU) and T6/T7 (PPU timing). Task reviewers: sonnet (opus for T6/T7). Final review: opus.
Task 1: dispatched (BASE ad2bc79, implementer sonnet)
Task 1: implementer DONE b6b2810 (5/5 tests; 316 files fetched; nes-test-roms has no licence file — noted in SOURCES.md); review dispatched (sonnet) on review-ad2bc79..b6b2810.diff
Task 1: review — spec ❌ on one item (trailer says "Claude Sonnet 5.5", constraint says Opus 5.5); quality Approved, 0 Critical/Important.
Task 1: Ruling: R8: accept the Sonnet trailer and do not rewrite history — the trailer should name the model that actually wrote the commit; Global Constraint reads as "a Co-Authored-By Claude trailer naming the authoring model" for subagent commits — cost if wrong: one cosmetic amend at merge.
Task 1: ⚠️ .gitignore confirmed (from ad2bc79: node_modules/, dist/, tests/roms/cache/, .superpowers/, test-results/, playwright-report/); docs paths exist from ad2bc79; nes-test-roms licence: no licence file upstream, never committed, only fetched to the ignored cache — accepted per spec constraint (fetch, don't commit). CI green-ness: verified at the first push (Task 13 PR) — accepted.
Final: minor (deferred): T1 state.test rejection cases assert only ok:false, not which message — carry to Task 10 (UI shows these messages).
Final: minor (deferred): T1 unpackState accepts versions < 1 (only newer refused) — carry to Task 10.
Final: minor (deferred): fetch-test-roms writes non-atomically; a truncated file is skipped forever (write .tmp then rename).
Final: minor (deferred): fetch-test-roms retries 4xx (other than 403/429) for ~6 s before failing.
Final: minor (deferred): SOURCES.md says nes6502/v1/*.json, script fetches nes6502/v1/*.
Final: minor (deferred): TypeScript is ^7.1.2, plan text says TypeScript 5.
Final: minor (deferred): no .gitattributes (CRLF warnings); no engines field in package.json.
Task 1: complete (commits ad2bc79..b6b2810, review clean after ruling R8)
Task 2: dispatched (BASE b6b2810, implementer sonnet; R4 applied — single author, controller writes REVIEW.md after review)
Task 2: implementer DONE_WITH_CONCERNS 4815c0d (7 notes, ~1,880 lines; source disagreements flagged in-note: OAM DMA parity, NMI sets I, noise LFSR seed, MMC3 rev labels, frame-counter CPU cycles; blargg readme $G1 typo → $61 verified from ROM bytes)
Task 2: review — Needs fixes (62 facts checked, 58 ✅): 1 Critical (ppu.md:372-374 sprite-0 "screen row 238/239" rule wrong — it's OAM-Y; misses come from Y+1 offset and line 240 unrendered), 2 Important (apu.md:178-183 noise seed: APU_Noise l.96 says 1; ppu.md §4 lacks 05-nmi_timing/07-nmi_on_timing/08-nmi_off_timing expectations). Adjudications: OAM DMA parity sources agree (513+(cyc&1) valid; share get/put parity across OAM DMA, DMC DMA, frame counter); NMI sets I (wiki right); MMC3 5=new/6=alt verified from ROM text; frame-counter CPU cycles correct; $DE $B0 $61 verified.
Task 2: minor (deferred): ppu.md:343-345 overflow walk numbering 1-based vs n=0.
Task 2: minor (deferred): cpu-6502.md:260 "exactly one IRQ" → "at most one".
Task 2: minor (deferred): memory-map.md:151-161 reword DMA parity as consistent sources + add shared get/put parity advice (relevant to T5/T8).
Task 2: minor (deferred): apu.md:64-70 cite the wiki's "additional delay of one CPU cycle" sentence.
Task 2: minor (deferred): cartridges-mappers.md:338-340 drop the "(inferred, verify)" MMC3 hedge — verified.
Task 2: fix round 1 dispatched (resumed implementer; Critical sprite-0 bottom rule, Important noise seed + NMI timing tests); FIX_BASE 4815c0d
Task 2: fix round 1 implementer DONE 28acace; scoped re-review dispatched (sonnet) on review-4815c0d..28acace.diff
Task 2: fix round 1/5 (3 addressed, 0 open — sprite-0 bottom rule, noise seed, NMI 05/07/08 tables; commits 4815c0d..28acace)
Task 2: minor (deferred): ppu-nmi-timing.md §05 "smaller number = earlier" is the author's own reading — soften.
Task 2: minor (deferred): ppu.md sprite-0 bottom bullet sits awkwardly inside the "does not happen" list.
Task 2: minor (deferred): edge-detect "polls at second-to-last cycle" in ppu-nmi-timing.md not re-verified.
Task 2: REVIEW.md written by controller per R4.
Task 2: complete (commits b6b2810..e8c975a, review clean after fix round 1)
Task 3: dispatched (BASE e8c975a, implementer opus)
Task 3: implementer DONE 00dddd3 (151×10k SST pass, 164/164; interrupt tests written after code, mutation-checked)
Task 3: review dispatched (opus) on review-e8c975a..00dddd3.diff
Task 3: review — spec ✅, Approved, 0 Critical/Important.
Task 3: minor (deferred): rmw() default silently = DEC (cpu6502.ts) — carried into Task 4 dispatch (explicit case + throwing default).
Task 3: minor (deferred): branch-poll quirk, PLP delay, SEI-with-pending-IRQ, NMI hijack untested — Task 5 gate must include cpu_interrupts 2-nmi_and_brk, 3-nmi_and_irq, 5-branch_delays_irq.
Task 3: minor (deferred): nmi()/irq() same-cycle sampling latency vs PPU/APU tick order — check in Task 5 bus.
Task 3: minor (deferred): singlestep test doesn't assert step() return == cycles.length.
Task 3: minor (deferred): all-cache-missing → all SST tests skip green; CI must fetch cache (Task 12/13).
Task 3: minor (deferred): stale comment cpu-tables.ts L41-42 (define(UNOFFICIAL,false)).
Task 3: minor (deferred): Op.NOP ignores mode — Task 4 unofficial NOPs need ea(mode,false)+read (carried into Task 4 dispatch).
Task 3: complete (commits e8c975a..00dddd3, review clean)
Task 4: Ruling: brief Step 3 lists only nestest's unofficial ops, but Step 4 requires SingleStepTests to pass for every non-skipped opcode, which includes stable ANC 0B/2B, ALR 4B, ARR 6B, AXS CB, LAS BB — implement those too — spec wants a correct CPU; Step 4 is the gate — cost if wrong: a few extra table rows.
Task 4: dispatched (BASE 00dddd3, implementer opus); carries Task 3 minors (rmw default, NOP mode).
Task 4: implementer DONE 5558efe (nestest 8991 lines, $02=$03=0; SST 237 opcodes; 259/259)
Task 4: review dispatched (opus) on review-00dddd3..5558efe.diff
Task 4: review — spec ✅, Approved, 0 Critical/Important.
Task 4: minor (deferred): disassemble() says ISC, traceLine() says *ISB — Task 11 needs a shared mnemonic choice / official flag.
Task 4: minor (deferred): hex2/hex4 + operand fetch duplicated in trace.ts and disasm6502.ts.
Task 4: minor (deferred): JAM opcodes throw out of step() — Task 5/10 frame loop or shell must catch and show a message (carry into Task 5 + Task 10).
Task 4: minor (deferred): cpu6502.ts 444/500 lines — split before Task 5 adds DMA/stall logic (carry into Task 5).
Task 4: minor (deferred): nestest test bus returns $FF for all of $2000-$7FFF (test-only).
Task 4: minor (deferred): trace.ts asm.padEnd(33) has no minimum separator for long annotations.
Task 4: minor (deferred): trace.ts cites git-ignored cache path; use SOURCES.md URL.
Task 4: complete (commits 00dddd3..5558efe, review clean)
Task 5: dispatched (BASE 5558efe, implementer sonnet); carries T3 minors (cpu_interrupts 2/3/5 in gate, line-sample order), T4 minors (JAM throw handling, cpu6502.ts split)
Task 5: implementer DONE 41d8681 (312/312; all blargg CPU incl. cpu_interrupts 1-5 status 0; added $AB/$9C/$9E, apu-frame stub, instr_timing header patched to mapper 0)
Task 5: review dispatched (opus) on review-5558efe..41d8681.diff
Task 5: review — Needs fixes: 0 Critical, 3 Important (I1 halted not on Core interface; I2 tick-order header comment contradicts PPU_DOTS_BEFORE=2 code and must label it empirical + re-check in Task 6; I3 ppu-stub nameIndex allocates per access). Adjudications: $AB/$9C/$9E, APU stub, mapper-1→0 patch (32K NROM-256 layout) all sound.
Task 5: minor (deferred): APU frame periods hard-coded in apu-frame.ts — Task 8 moves to REGIONS.
Task 5: minor (deferred): odd-frame dot skip NTSC-only hard-coded in ppu-stub — region flag later.
Task 5: minor (deferred): instr_timing shim comment says MMC1 in Task 7 (it's Task 9); remove shim in Task 9.
Task 5: minor (deferred): APU stub fidelity (5-step half-frame timing, mode delay, soft reset keeps $4017 mode) — Task 8.
Task 5: minor (deferred): bus.ts:112 inline parity recompute — use isGetCycle helper.
Task 5: minor (deferred): JAM message relies on /Opcode/ string match — typed error.
Task 5: minor (deferred): load() builds mapper twice.
Task 5: minor (deferred): NES 2.0 CHR-NVRAM nibble ignored; trainer dropped if PRG-RAM < $1200.
Task 5: minor (deferred): save-state sections length-checked only.
Task 5: minor (deferred): WIDTH/HEIGHT 256x240 lack // src:.
Task 5: minor (deferred): commit trailer says Sonnet 5.5 — correct per R8 (implementer was sonnet).
Task 5: fix round 1 dispatched (resume implementer; I1-I3 + cpu-tables.ts encoding/comment)
Task 5: fix round 1 implementer DONE 2b4d0c7 (313/313); scoped re-review dispatched (sonnet)
Task 5: fix round 1/5 (3 addressed, 0 open — Core.halted(), tick-order comment, no-alloc nametable index; commits 41d8681..2b4d0c7)
Task 5: minor (deferred): cpu-tables.ts lines 4,7,90 have mojibake "Â§" (double-encoded §) from the UTF-8 fix.
Task 5: complete (commits 5558efe..2b4d0c7, review clean after fix round 1)
Task 6: dispatched (BASE 2b4d0c7, implementer opus); carries T5 I2 (re-check empirical 2/1 tick split vs ppu_vbl_nmi), odd-frame skip region flag
Task 6: implementer DONE 4129fcf (ppu_vbl_nmi 10/10, nestest PPU col 8991, 330/330; tick 2/1 re-confirmed; NMI level-sampled; per-line tile buffer instead of per-dot shifters); review dispatched (opus)
Task 6: review — spec ✅, Approved, 0 Critical/Important. Tile-stream shortcut judged equivalent to shifters for all mid-line register writes + fine X; A12/MMC2 latch timing preserved.
Task 6: minor (deferred): no scroll/attribute/fine-X/left-clip/greyscale unit tests — carried into Task 7 dispatch.
Task 6: minor (deferred): rendering enabled late (dots 257-336) shows stale stream[0..15] for next line's first 16 px.
Task 6: minor (deferred): frame() returns live framebuffer; ~21 px of next frame's line 0 drawn before present — matters for frame-exact screenshot tests.
Task 6: minor (deferred): onPpuA12(addr) carries no time; MMC3 low-time filter (Task 9) needs a time source (bus cycles) — carry into Task 9.
Task 6: minor (deferred): sprite-slot garbage NT fetches not performed (comment says they are) — carried into Task 7.
Task 6: minor (deferred): OAMDATA writes during rendering dropped without OAMADDR bump — carried into Task 7.
Task 6: minor (deferred): state-layout change reports "damaged" not "older version" — bump format version before release.
Task 6: complete (commits 2b4d0c7..4129fcf, review clean)
Task 7: dispatched (BASE 4129fcf, implementer opus); carries T6 minors (scroll tests, sprite NT fetches, OAMDATA-during-render)
Side work: AGENTS.md hand-off guide committed f08aacb (between Task 7 and its review; docs only).
Task 7: implementer DONE_WITH_CONCERNS 5a306ca (sprite_hit 11/11, overflow 5/5, 364/364; ~33-38 ms/frame under vitest — perf concern; eval always starts at sprite 0; $2004 reads during render return OAM directly); review dispatched (opus)
Task 7: review — spec ✅, Approved, 0 Critical/Important. Perf probe (bundled, node 26, 600 frames): 01.basics 6.33 ms avg (p99 16.7, max 19.8), 09.timing_basics 5.70 ms avg — vitest's 30+ ms was runner overhead. GC/JIT spikes to watch in Task 10/13 phone check.
Task 7: minor (deferred): save-state format version not bumped after PPU section grew (Task-6 states read as "damaged").
Task 7: minor (deferred): duplicate assertion sprites.test.ts:211-212.
Task 7: minor (deferred): OAMDATA-during-render glitch doesn't bump evaluation's n (doc comment ppu.ts:236).
Task 7: minor (deferred): rendering enabled after dot 65 evaluates with stale n/count/FLAG_DONE.
Task 7: minor (deferred): no unit test for sprite-0 hit at x=255 / clips / behind-BG (only blargg 05/06).
Task 7: minor (deferred): $2004 reads during rendering not modelled; Task 11 OAM viewer must read ppu.oam/secondary directly.
Task 7: minor (deferred): eval always starts at sprite 0 (ignores OAMADDR).
Task 7: complete (commits 4129fcf..5a306ca, review clean)
Task 8: Ruling: brief mandates 90 Hz HP + 440 Hz HP + 14 kHz LP; reviewed apu.md says the current APU_Mixer page lists no 440 Hz stage — keep the plan's classic chain and cite both sources — the plan is explicit and the audible difference is small — cost if wrong: one filter stage to drop.
Task 8: dispatched (BASE efbdaed, implementer sonnet); carries T5 minors (APU periods into REGIONS, frame-counter stub fidelity, isGetCycle helper for parity).
Task 8: implementer DONE_WITH_CONCERNS 672fa32 (apu_test 8/8, 440 Hz pass, 385/385; DMC stalls in bus.ts; unscaled filter output); review dispatched (opus)
Task 8: review — Needs fixes: 3 Important (I1 region.ts:49,60,62 + bus.ts:142 raw 0xA7 bytes → rolldown/vite build fails on bus.ts; I2 APU adds ~+2.5-3 ms/frame bundled (6.0→8.5-9.3 ms) — slim tick(); I3 noise timer period+1 cycles per shift). Plus confirmed gap: two controller-mandated frame-counter tests can never fail (apu.test.ts:64-87) — rework in fix round.
Task 8: minor (deferred): DMC stall test doesn't exercise read-only halt, repeated-read glitch, or OAM-DMA 2-cycle case.
Task 8: minor (deferred): powerOn doesn't clear pulse/triangle regs, sweep, timers, triangle phase; soft reset doesn't apply $4011 &= 1.
Task 8: minor (deferred): resampler is a ~37-cycle box average (aliasing ok for v1).
Task 8: fix round 1 dispatched (resume implementer).
Task 8: fix round 1 → f97fa9c (I1 UTF-8 + encoding test; I2 APU ~0.3 ms/frame via event-skipping, randomized equivalence test; I3 noise exact period; frame-counter tests mutation-proven); scoped re-review dispatched (opus)
Task 8: re-review round 1 — Approved (I1/I2/I3/gap all addressed; APU ~0.3 ms/frame; event-skip verified exact/conservative).
Task 8: minor (deferred): Apu.deserialize drops pending elapsed cycles' audio (<10 samples, only at state load).
Task 8: minor (deferred): Resampler with sample rate > cpuHz divides by zero (NaN) — unrealistic.
Task 8: complete (commits efbdaed..f97fa9c, review clean after 1 fix round)
Task 9: implementer dispatched (sonnet), BASE f97fa9c; carried: remove instr_timing shim, fix double mapper build in load(), A12 hook for MMC3
Task 9: implementer DONE_WITH_CONCERNS 3937347 (430 tests; mmc3_test_2 1-6, instr_timing on real MMC1; added unstable opcodes XAA/AHX/TAS out of scope; onA12Rise interface; PPU state 16→17 bytes); review dispatched (opus)
Task 9: review — Approved (spec ✅; trailer "Claude Sonnet 5.5" is correct: implementer ran on sonnet).
Task 9: minor (deferred): Mmc3.mapBanks allocates 3 temp arrays per $8000/$8001 write (mmc3.ts:465-469).
Task 9: minor (deferred): SUROM 4 KB CHR mode takes PRG A18 from chr0 always (mmc1.ts:356-358).
Task 9: minor (deferred): test "save state refused at the wrong size" only round-trips (mappers.test.ts:1462-1470).
Task 9: minor (deferred): $2007 palette reads skip watchA12 while writes call it (ppu.ts:763-769 vs 801).
Task 9: complete (commits f97fa9c..3937347, review clean)
Task 10: implementer dispatched (sonnet), BASE 3937347; carried R5 AudioOut, R2 state framing, halted catch, APU gain, T1 state-message minors
Task 10: implementer DONE_WITH_CONCERNS a43645c (488 tests, e2e 32/32; underruns 1-2 in 20 s desktop; battery RAM saved only on hide; weak RED for e2e); review dispatched (opus)
Task 10: review — Needs fixes: 4 Important (I1 2-frames/tick cap starves audio at 30 Hz rAF; I2 shipping message-path audio allocates per frame + no e2e; I3 storage failure in openRom blocks/breaks game open; I4 phone perf unmeasured).
Task 10: Ruling: I1 — allow a 3rd emulated frame in a tick only when less than one frame of audio is queued (bounded; pause logic already prevents catch-up bursts) — overrides the brief's hard 2-frame cap because the cap cannot keep up at 30 Hz rAF — cost if wrong: an occasional longer tick (~3 frames of work).
Task 10: Ruling: I4 — the phone measurement belongs to Task 13 (user's phone check, S25, message-path audio); Task 10 fixes I1/I2 so that measurement is meaningful — cost if wrong: perf problems surface at T13 instead of now.
Task 10: minor (deferred): Android file picker hides the page → game starts silent until next tap.
Task 10: minor (deferred): gamepad poll (beforeTick) outside the try — a throwing getGamepads() kills the loop silently.
Task 10: minor (deferred): battery RAM flushed only on hide/pagehide; no periodic flush; failures swallowed.
Task 10: minor (deferred): touch — no slide B→A; two D-pad fingers share one state.
Task 10: minor (deferred): global keydown preventDefaults Enter/Shift/Backspace even on focused menu buttons.
Task 10: minor (deferred): loading a state after a crash leaves the crash panel up.
Task 10: minor (deferred): no IndexedDB → boot throws; no onblocked/onversionchange.
Task 10: minor (deferred): message-mode fill-level timestamp bias; getGamepads() allocates per tick; stats label work time; non-integer scaling.
Task 10: fix round 1 dispatched (resume implementer)
Task 10: fix round 1 → ae8e336 (I1 3rd frame when <1 frame queued; I2 transferable pool, audio-message e2e; I3 storage non-fatal); scoped re-review dispatched (sonnet)
Task 10: re-review round 1 — I1/I2/I3 addressed; Needs fixes: (a) 3rd-frame test assertion swallowed by scheduler try/catch (vacuous); (b) post-load calls in openRom (loadBatteryRam, pace.start, notify, onLoaded) uncaught after the blanket try was removed.
Task 10: minor (deferred): "Loaded X." toast immediately overwritten by the storage warning.
Task 10: minor (deferred): message-mode buffered() estimate relies on ~10 ms stat reports; per-chunk postMessage wrapper object.
Task 10: fix round 2 dispatched
Task 10: fix round 2 → 27f5c2a (3rd-frame test asserts after loop; post-load calls soft/guarded). Ruling: keep the start-of-tick 3rd-frame condition although TARGET_FRAMES=3 makes it currently redundant — it guards the cap if the target is raised, and the test fails in that case — cost if wrong: one redundant comparison per tick. Scoped re-review dispatched (sonnet).
Task 10: re-review round 2 — Approved.
Task 10: minor (deferred): pace.start() in openRom outside try; storage warning dropped when onLoaded also fails; battery size mismatch reported as "Saved games are unavailable".
Task 10: complete (commits 3937347..27f5c2a, review clean after 2 fix rounds)
Task 11: implementer dispatched (sonnet), BASE 27f5c2a; carried R6, enable Debug menu, shared ISC/ISB mnemonic, OAM viewer reads ppu.oam directly
Task 11: implementer DONE_WITH_CONCERNS 56a8020 (551 tests, e2e 40/40; weak RED; Debug interface +lastBreak/tracing; ISB with unofficial flag); review dispatched (sonnet)
Task 11: review — spec ✅, Approved.
Task 11: minor (deferred): nametable view costly at 10 Hz (throttle Video tab); memory-editor write at $8000+ flips mapper bank registers without warning; scanline breakpoint skipped inside OAM DMA; keyup typing guard can leave a key held + vacuous e2e on body.dataset.pad; traceLines copies 2000 lines every 100 ms, no slow-trace hint; pausedByPanel survives game switch/halt; DISPLAY_NAME from Object.keys(Op) reverse keys; tabs lack arrow-key nav.
Task 11: complete (commits 27f5c2a..56a8020, review clean)
Task 12: implementer dispatched (sonnet), BASE 56a8020
Task 12: implementer DONE_WITH_CONCERNS 9ef6c9d (556 tests, e2e 46/46; sw cache hash; pages.yml deploys on push to main; offline checked in Edge only); review dispatched (sonnet)
Task 12: review — spec ✅, Needs fixes (Important: precache addAll goes through HTTP cache → stale index.html under new cache name). Fix round 1 sent to implementer.
Task 12: fix round 1 → 19dec5a (precache cache:'reload'; match within own cache; 558 tests, PWA e2e 6/6). Scoped re-review NOT yet run (usage limit) — next session: re-review ae..19dec5a, then mark Task 12 complete.
Task 12: re-review round 1 — Approved.
Task 12: minor (deferred): old pages lose lazy assets after skipWaiting/claim update (no controllerchange reload); hash test trivial / closeBundle untested / outDir not resolved against root; pages.yml: pages+id-token perms on build job, cancel-in-progress true, workflow_dispatch from any ref, no assertion ROM suites ran; icon.svg no trailing newline; sw tests placed above `built`; dead global caches.match in mock.
Task 12: complete (commits 56a8020..19dec5a, review clean after 1 fix round)
Task 13: implementer dispatched (sonnet) for Steps 1-4 only, BASE 648692e; Step 5 merge held for the user's go-ahead (merge deploys public Pages); R7 carried.
Task 13: implementer DONE_WITH_CONCERNS fb4d899 (Steps 1-4; 562 unit, e2e 49/50 — stall gate flaky on busy PC 100.2/133/584 ms vs isolated 36-53; Playwright traces per R7; no MMC3 homebrew with clear licence; underruns 2-14/60s unasserted; tap-loss fix from critique); review dispatched (sonnet)
Task 13: review — spec ✅ (caveats), Needs fixes: I1 licence wording / embedded third-party assets unchecked; I2 100 ms rAF stall gate flaky on a loaded PC with 0 ms JS long tasks; I3 save-state "moved on" only annotated.
Task 13: Ruling: R9: the playtest's hard stall gate is the emulator's own per-tick work (worstWork < 100 ms); the rAF frame gap is measured and printed, and asserted < 100 ms only when PLAYTEST_STRICT=1 (quiet machine / CI) — a gate that fails on machine load without an emulator fault cannot gate; the real frame-time gate is the user's phone check (60 fps, worst frame < 20 ms) — cost if wrong: a real main-thread stall outside tick work slips past the local run until the phone check or a strict run.
Task 13: fix round 1 → ce9b9df (games now nes-runner MIT, Thwaite GPL-3.0+, RHDE all-permissive; Nova dropped: README forbids AI-assisted projects + CC BY-NC-SA assets; Twin Dragons dropped: all-rights-reserved music; R9 gates; save-state moved-on asserted, RED with no-op load; cache re-verify). Thwaite tick-work 111/200 ms in 2 of 4 runs with PC at 100% CPU (CrossDeviceService ~49k CPU-s); scoped re-review dispatched (sonnet).
Task 13: re-review round 1 — Approved (Steps 1-4), conditional on one quiet-machine run of the playtest (default + PLAYTEST_STRICT=1) for Thwaite's tick-work gate.
Task 13: minor (deferred): docs/test name say recording run "asserts no stall" (means: does not assert stalls); fetch script header still says existing files are skipped; nes-runner commissioned music + FamiTracker driver terms unverified (disclosed); test-ROM sources still skip on existence (only homebrew re-verified); latch timer not cancelled; two taps in one frame collapse; fetch cache non-atomic writes (self-heals).
Task 13: Steps 1-4 done (commits 648692e..ce9b9df); Steps 5-7 (merge → Pages deploy, user's phone check, stage record) wait for the user's go-ahead.
