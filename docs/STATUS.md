# OpenCycle: project status and handoff notes

_Last updated 2026-12-12. Everything below is committed and pushed (`main` at `ece7a3a` when this was written)._

## Where things stand

**Next step (waiting on the rider): first real ride, Easy spin 20.** Follow `docs/testing/tier3.md`. Report back:
- how the warm-up ramp felt (targets update once a second during ramps; this is the one thing not yet tested on the H3)
- whether the interval beeps were audible
- whether an uploaded FIT file (Strava, Garmin Connect or intervals.icu) went in cleanly
- the trainer capture, put in `captures/`

After that ride: tune anything the capture shows (ramp smoothness, target refresh), then decide what comes next
(ideas: remembering the trainer between rides, hosting on GitHub Pages so a phone or tablet can be used without the
sandbox, workout editor, sim/slope mode, which is post-MVP).

## Milestones

| Milestone | State | Notes |
|---|---|---|
| M0 scaffold | done | Vite + Preact + TypeScript, Vitest, Playwright |
| M1 codecs, simulator, captures, probe (`#/probe`) | done | |
| M1 result on the real H3 | **GO** | 2026-12-12, `captures/h3-probe-2026-12-12.json` |
| M2 drivers, scheduler, telemetry, reconnecting session, bench test (`#/bench`) | done | |
| M2 result on the real H3 | **ERG works on FTMS and Wahoo** | 2026-12-12, `captures/h3-bench-2026-12-12.json` |
| M3 workouts, player, ride screen (`#/workouts`, `#/ride/<id>`) | done | |
| Pre-ride extras: ride history (`#/rides`), FIT export, HR strap, interval sounds | done | pulled forward from post-MVP at the user's request |
| Workout library: 33 built-ins with sources, category filter | done | structures only; no branded names or files |
| M3 result: first real ride | **pending** | `docs/testing/tier3.md` |

## What we know about the rider's H3

- Advertises as **"Hammer 20858"**. Model 321, hardware 4, **firmware 31.059**, software `37.013|009b|0001`.
- Found by desktop Chrome on Linux over Web Bluetooth. **No Android app is needed.**
- Exposes FTMS (`0x1826`), Cycling Power (`0x1818`, including the Wahoo `a026e005-…` control point), CycleOps
  (`c0f4013a-…`), Device Info. Also an unknown FTMS-side characteristic `0d18a170-5498-11e9-8647-d663bd873d93`
  (write, indicate), so far unused.
- Allows **one Bluetooth connection** at a time. Close the Saris app, Zwift and phone Bluetooth before connecting.
- FTMS power range 0–3000 W, 1 W steps. Supports power target, resistance, sim mode and spin-down.
- Power comes from Cycling Power Measurement, cadence from FTMS Indoor Bike Data. Both arrive at ~1 Hz.
- Bench results (targets 85 ↔ 120 W):
  - **FTMS:** followed 4 of 4 target changes, settling in ~3.5 s (2.5–8.5 s).
  - **Wahoo:** followed 3 of 3, settling in ~3 s.
  - Steady-state error under 0.5 W, noise about ±2 W.
  - **FTMS is the default; Wahoo is a proven backup.**
- Quirk: the FTMS total-distance field climbs ~215 m/s while idle. Don't use it.
- Lesson from the bench capture: a half pedal stroke reads as ~8 rpm. Resistance must only come on after a
  *sustained* cadence. The app now waits for 50+ rpm for 5 s (bench free spin), 3 s (ride start) or 2 s (resume).

## The rider

- BLE only, no ANT+ stick. Rides in Chrome on a Linux laptop.
- **Keep on-bike tests easy**: zone 1–2, no ramp tests, short sessions with breaks, STOP and "too hard" controls.
  Cap targets at min(70% of FTP, 200 W).
- GitHub: `cmd-ctrl-freq/OpenCycle`. Commits use the noreply address (set in this repo's local git config).

## Running it

```bash
npm run dev          # http://localhost:5173 (dev server; restart it after a reboot)
npm test             # unit tests (84)
npm run e2e          # Playwright against the simulator (6 tests, ~2 min)
npm run build        # typecheck + production build
```

- From the sandbox, the rider's browser needs the port published on the host:
  `sbx port publish claude-OpenCycle 5173:5173`
- Simulator: add `?sim=1`. Speed up rides with `&rideScale=20` and the bench test with `&benchScale=0.25`.
- Push from the sandbox over HTTPS: `git push https://github.com/cmd-ctrl-freq/OpenCycle.git main`. The `origin`
  remote is SSH, which the sandbox can't use. The token is stored as an `sbx` secret.

## Code map

```
src/protocols/  byte codecs: FTMS, CPS, Wahoo, CycleOps, heart rate
src/ble/        transport interface, Web Bluetooth, simulated H3 + HR strap, capture recorder
src/probe/      Tier 1 probe
src/trainer/    control drivers, command scheduler, telemetry merge, session with auto-reconnect,
                pedal gate (sustained cadence), heart rate monitor
src/bench/      Tier 2 bench plan, runner (STOP / too hard / low-cadence release), transition analysis
src/workout/    workout model, .zwo and .erg/.mrc parsers, timeline maths, built-ins, localStorage library (FTP)
src/ride/       workout player, ride history (IndexedDB) + autosave, interval sounds
src/export/     FIT activity export
src/pages/      Probe, Bench, Workouts, Ride, Rides pages
captures/       real H3 captures, replayed in tests
docs/testing/   tier1 (probe), tier2 (bench), tier3 (first ride) instructions
```

## Design decisions worth keeping

- **Web app, local-first.** No accounts or servers. Workouts and FTP live in localStorage, rides in IndexedDB.
- **Safety rules on every brake path:**
  - The brake only comes on once the rider is spinning.
  - A cadence below 35 rpm for 4 s releases the brake. The ride then resumes by itself once the rider spins again;
    the bench test waits for Resume.
  - STOP or End releases the brake at once.
  - After a reconnect with no target wanted, an explicit release is sent, because trainers keep their last target
    across a link drop.
- **Scheduler:** the latest target wins, with a minimum gap per path (FTMS 500 ms, Wahoo 1 s, CycleOps 3 s).
  Failed sends are retried, and the current target is re-sent every 10 s.
- **Bench analysis** measures each change from the power actually reached, not the previous target. A trainer that
  ignores ERG would otherwise look as if it followed changes toward its resting power.
- **FIT export** uses manufacturer "development" (255). It's checked with the `fitdecode` Python reader and a decoder
  inside the tests. Not yet uploaded to Strava or Garmin for real.
- Protocol code is written from specs and public notes (see `docs/references.md`). Nothing is copied from GPL/AGPL
  projects.

## Known gaps and ideas

- Not yet ridden on the H3: workout ramps, pause/skip/intensity, heart rate, sounds, FIT upload.
- `?sim=1` rides at high `rideScale` produce compressed FIT timestamps and small kJ numbers. That's expected.
- The bench test's last "Brake released" step logs a release but doesn't check that power dropped.
- Workouts left out because they need resistance mode, not ERG: Tabata, 30-s all-out sprints, 6-10 s sprints,
  20-min and 8-min FTP tests. Also left out: 30/15 (15-s recoveries are too short for the H3's ~3.5 s settling) and
  the ramp test (needs "until failure" and a result screen). The H3 has only been measured on small 35 W steps;
  30/30 and 40/20 step by 100+ W, so check how they feel before trusting them.
- Not built yet: remembering the trainer (`navigator.bluetooth.getDevices`), GitHub Pages hosting, workout editor,
  ride history export/import between browsers, sim/slope mode (post-MVP).
