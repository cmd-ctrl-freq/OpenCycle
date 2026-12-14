# OpenCycle: project status and handoff notes

_Last updated 2026-12-14. Everything below is committed and pushed to `main`._

## Where things stand

**Next step (waiting on the rider): first real ride, Easy spin 20.** Follow `docs/testing/tier3.md`. Report back:
- how the warm-up ramp felt (targets update once a second during ramps; this is the one thing not yet tested on the H3)
- whether the interval beeps were audible
- whether an uploaded FIT file (Strava, Garmin Connect or intervals.icu) went in cleanly
- the trainer capture, put in `captures/`

After that ride: tune anything the capture shows (ramp smoothness, target refresh), then decide what comes next
(ideas: remembering the trainer between rides, sim/slope mode, which is post-MVP, and the backlogs below). GitHub
Pages hosting and the workout builder are done.

## Overnight work (2026-12-13/14, rider asleep)

Rule for the night: only low-risk fixes, each with a test, nothing that changes how the trainer is driven during a
ride (the first real ride comes next). Unit tests, build and all 12 Playwright tests run before each push.

Batch 1:
- Simulator rides (`?sim=1`) now use their own IndexedDB database (`opencycle-sim`), so they no longer show up in
  the real ride history or replace the real last-ride trainer log. Older simulator rides already in the real history
  stay there; delete them from the Rides page.
- A broken link such as `#/ride/%` no longer blanks the app (`decodeId` in `src/ui/links.ts`).
- A malformed saved workout is skipped instead of blanking the Workouts page (`importedWorkouts` validates entries).
  The next save or delete rewrites the list without it.
- `.erg`/`.mrc` files with comment lines (`;`, `#`, `//`) in `[COURSE DATA]` import.
- Probe, Bench and Ride pages explain a missing Web Bluetooth (iPhone, iPad, Firefox) instead of a raw TypeError.
- A failed ride delete shows an error on the Rides page.
- Builder: Ctrl+Shift+Z no longer does an undo (there's no redo).
- Pages workflow: `cancel-in-progress: false`, so a push can't cancel a deploy that's half done.

Batch 2:
- Ride screen "Now / Next" text now scales watt-based (.erg) segments by the intensity too, as the player does.
  Decimal `.zwo` durations show as whole seconds ("1:31", not "1:30.5").
- Workouts page: an FTP outside 50-600 W keeps the saved FTP and says so (clearing the box still clears it);
  deleting a workout needs a second tap, as on the Rides page.
- Bench: "ERG works" now needs both of two clean target changes followed (one miss is still forgiven from three
  up). Your H3 results (4 of 4, 3 of 3) are unaffected.
- Builder: `1:75` and `0:00:99` are rejected as typos; a length clamped back to the old value (300 min on a 4 h
  block) shows the real length; clearing a power or repeats box puts the old value back instead of 30% or 1;
  pressing a handle without moving it adds no undo step (one drag is still one step).

Batch 3:
- Workout files: an .erg/.mrc cue like `30 Spin up to 95` keeps its number (the third field is only taken as a
  display time when tabs separate the fields); `.zwo` attributes without quotes (`Power=0.6`) are read instead
  of the element being dropped; a character reference out of range (`&#x110000;`) stays as text instead of
  failing the file.
- Cycling Power cadence: the first crank event after a stop of 60 s or more, and any reading above 250 rpm, now
  reads 0 instead of a spike (the event clock wraps every 64 s). The H3 takes cadence from FTMS, so rides on it
  were never affected.
- Bench test: a dropped connection while paused comes back paused (Resume and a spin-up still needed, no samples
  in the analysis); the stale low-cadence timer is cleared on pause; "Too hard" shows while paused, as the
  message says, and Resume uses the lowered target; an error inside the run releases the brake, closes the
  connection and shows the error with a Download capture button instead of hanging on "running".


Batch 4:
- Probe: a Cancel button; leaving the page cancels a probe in progress; a new probe waits for an old one to wind
  down so its disconnect can't cut the new connection; FTMS Reset and unsubscribing now run in a `finally`, so a
  cancelled or failed probe still hands control back.

Batch 5 (last of the night):
- Bench page: keeps the screen awake, asks before leaving mid-test, releases the brake when the tab is closed or
  reloaded (`pagehide`, best effort), and treats "no cadence readings at all" as low cadence, so the brake comes
  off if readings stop. The wake-lock hook moved to `src/ui/wakeLock.ts`, shared with the ride page (no change
  in behaviour there).
- Flaky builder e2e tests (failed in about half of the full runs, two different tests): the Length box took its
  new value in a deferred effect after selecting a block, and under load that effect could land after the typing
  and overwrite it (seen as "15" typed + Enter saving the old 20:00). Now a layout effect, and commits read the
  box itself. A real but rare bug for people too (typing straight after clicking a block).

The ride page got the same two fixes on 2026-12-13 (branch `fixes-2026-12-13`).

### For you to decide (left alone on purpose)

- **"Copy & edit" limits.** The builder only allows blocks of 10 s or more and 30-200% FTP, so copying an
  .erg/.mrc with short steps or 0 W changes it (and the total time grows). Options: (a) allow shorter blocks
  (e.g. 1 s) and 0% in the builder, (b) merge steps under 10 s into their neighbours when copying, (c) keep the
  limits and show a note on the copy saying what changed. I'd pick (c) now and (a) later. Also: with no FTP
  set, watts are converted with 200 W; I'd ask for the FTP first.
- **Trainer-control bugs** (the "Trainer control" list below). They mostly affect trainers other than the H3, but
  the code is the same code that drives your ride, so I didn't touch it before your first real ride. The
  `GattQueue` timeout is the one I'd do first after the ride.
- **Storing the capture's `rideId` separately** (performance). It changes how rides are saved, so it waits
  until after the first ride.

## Branch `fixes-2026-12-13` (not merged: the rider is using the live site)

Merge to `main` only after the rider's ride, since a push to `main` redeploys. All unit tests (127), the build and
the 17 Playwright tests pass on it.
- Ride page: the brake comes off when cadence readings stop (missing counts as low) and when the tab closes.
- Bluetooth: a GATT operation Chrome never settles fails after 10 s (discovery 30 s) instead of blocking every
  later write.
- A target the trainer refuses (FTMS 0x02/0x03/0x04) is not resent every 500 ms; the 10 s refresh still retries,
  and the ride screen says so until a target is accepted.
- A driver whose `init()` throws is closed, and the session no longer claims the old path while it has none
  (the bench could skip re-taking control); `close()` racing a reconnect attempt stays closed.
- The saved trainer log's ride id has its own key; the Rides page loads the log only when you download it.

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
| M3 result: first real ride | **done** | 2026-12-13, Sweet spot 3×8 on Android, 20 min (warm-up, one 8-min block at 158 W, then ended); `captures/2026-12-13-android-sweet-spot/`. No drops. In the block: power within ±2.4 W of target on average (sd 3.9 W), cadence 80 ± 2 rpm |
| Controls test on Android (Chrome 159, Android 10) | **works** | 2026-12-13, Endurance 45, 3.5 min with skips; `captures/2026-12-13-android-controls-test/`. All controls, pause and end worked; ramp felt smooth; beeps audible; screen stayed awake (but was touched often). FIT uploaded to Strava cleanly (3:28, 105 W avg, 139 W max, 66 rpm, 22 kJ; distance 0 as expected). Fixed after it: skipping no longer adds the skipped time to the ride clock |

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

- **Live site: https://cmd-ctrl-freq.github.io/OpenCycle/** (published 2026-12-12). Every push to `main` runs the
  unit tests and build in GitHub Actions (`.github/workflows/pages.yml`) and republishes; a failing test keeps the
  last good version live. The sandbox token can't re-run workflows or change Pages settings: push a commit instead.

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
src/ride/       workout player, ride history (IndexedDB) + autosave, last ride's trainer log (one kept), interval sounds
src/export/     FIT activity export
src/pages/      Probe, Bench, Workouts, Ride, Rides pages
captures/       real H3 captures, replayed in tests
docs/testing/   tier1 (probe), tier2 (bench), tier3 (first ride) instructions
```

## Design decisions worth keeping

- **Web app, local-first.** No accounts or servers. Workouts and FTP live in localStorage, rides in IndexedDB.
- **Brake handling** (about comfort and getting going again, not safety: an indoor trainer is safe to stop pedalling
  on at any time, unlike a treadmill):
  - The brake only comes on once the rider is spinning, because ERG at a few rpm makes the pedals very hard to turn.
  - A cadence below 35 rpm for 4 s releases the brake, so restarting is easy. The ride then resumes by itself once
    the rider spins again; the bench test waits for Resume.
  - End releases the brake at once.
  - After a reconnect with no target wanted, an explicit release is sent, because trainers keep their last target
    across a link drop and the next pedal stroke would start against it.
- **Scheduler:** the latest target wins, with a minimum gap per path (FTMS 500 ms, Wahoo 1 s, CycleOps 3 s).
  Failed sends are retried, and the current target is re-sent every 10 s.
- **Bench analysis** measures each change from the power actually reached, not the previous target. A trainer that
  ignores ERG would otherwise look as if it followed changes toward its resting power.
- **FIT export** uses manufacturer "development" (255). It's checked with the `fitdecode` Python reader and a decoder
  inside the tests. Not yet uploaded to Strava or Garmin for real.
- Protocol code is written from specs and public notes (see `docs/references.md`). Nothing is copied from GPL/AGPL
  projects.

## Ride feel: ERG "micro adjustments" (rider feedback 2026-12-13)

The rider felt frequent small corrections holding the target. From the sweet-spot capture: the app's 10 s target
re-sends cause no blips (error is the same right after a write as between writes). The corrections are the H3's
own ERG loop: power errors swing back at a 2-3 s lag (autocorrelation −0.26), i.e. a mild ~5 s hunt of ±2-4 W,
partly set off by cadence changes. FTMS has no setting for that loop's gain.

Decided 2026-12-13: no smoothed power display and no Wahoo-path experiment for now. Soft ERG goes in the backlog
(below).

## Backlog: Soft ERG

Requested 2026-12-13 ("this could be freaking awesome"). A big lift; shares most of its work with resistance mode
and sim (slope) mode.

- [ ] Drive the H3 in resistance or sim (slope) mode instead of ERG, and adjust it slowly from the app on a 10-30 s
      average of power, so the pedals feel like a flywheel/road with no constant corrections and the average still
      lands on the target. Trade-off: second-by-second power drifts more with cadence.
- [ ] First, an easy capture of how the H3 responds to resistance levels and grades (zone 1-2, short).
- [ ] Decide the control loop (step size, how fast it adjusts, limits), how intervals start (a jump on the change,
      then slow trimming), and keep the low-cadence release.
- [ ] Probably a per-ride or per-workout choice: ERG or Soft ERG.

## Backlog: workouts left out of the library (to build later)

These are standard sessions from the workout research (the research report is untracked, in
`reports/Community ERG workout library.md`). They were left out because the app can't run them well yet. Each needs
the feature in brackets first.

- [ ] **Resistance mode** (FTMS set resistance / Wahoo level / free segment where the rider sets the power). It
      unlocks:
  - [ ] Tabata 20/10: 8 × 20 s hard / 10 s rest (Tabata et al. 1996), near-maximal
  - [ ] Sprint intervals 30 s: 4-6 × 30 s all-out, 4 min easy (Burgomaster 2005, Gibala 2006)
  - [ ] Neuromuscular sprints: 8 × 6-10 s max, 4 min easy
  - [ ] 20-minute FTP test (Allen & Coggan): full warm-up with a 5-min hard effort, then 20 min all-out,
        FTP = 95% of the average [also needs a result screen and "save as my FTP"]
  - [ ] 8-minute FTP test: 2 × 8 min all-out, 10 min easy between, FTP = 90% of the better one [result screen]
  - [ ] Long threshold test (Kolie Moore baseline): 10 min at 93%, 15 min at 100%, then a free build to
        exhaustion; FTP = average of the whole test [result screen]
- [ ] **Ramp test** [needs an open-ended "until you stop" segment and a result screen]: +6% FTP (or +20 W) per
      minute from ~50% FTP, FTP = 75% of best 1-minute power. Runs in ERG. Maximal; never part of on-bike testing.
- [ ] **30/15 intervals** (Rønnestad 2015/2020: 3 sets of 13 × 30 s / 15 s, 3 min between) [needs either resistance
      mode or proof the H3 settles fast enough: measure large steps such as 90↔180 W, briefly and easily]
- [ ] **Short-interval lead-in** for 30/30, 40/20 and surges: send each new target a second or two early and show a
      "spin up" cue. Untested practice; check with a capture.
- [ ] Optional extras the research mentioned: sweet spot 4×10 / 3×12 / 2×30 / 1×60, tempo 3×20 / 2×30 / 1×60,
      threshold 3×12 / 3×15, over-under variants (2/2, 45 s/15 s), 6×3 at 120%, 5×8 at 105%, anaerobic
      3 × (6 × 1 min at 120%).

## Backlog: pixel-art ride view and time trials on simulated courses

Requested 2026-12-12. Post-MVP; it builds on sim (slope) mode.

- [ ] **Sim / slope mode**: the H3 advertises FTMS indoor bike simulation (op `0x11`: wind speed, grade, rolling
      resistance, wind drag). Speed comes from a physics model (rider + bike mass, CdA, Crr, grade) using measured
      power. Check how the H3 responds to grade changes with an easy capture first.
- [ ] **Courses**: a course is a distance/elevation profile. Import GPX (and maybe FIT/TCX courses); ship a few
      original built-in courses (flat, rolling, one climb). No copies of other apps' routes or worlds.
- [ ] **Pixel graphics while riding**: an original pixel-art rider and scenery that scroll with speed, terrain drawn
      from the course profile, a mini elevation map with position, and the usual tiles (power, cadence, HR, speed,
      distance, gradient). Canvas, crisp scaling (`image-rendering: pixelated`). Our own art only.
- [ ] **Time trials against yourself**: record each attempt on a course; race a ghost of your best (or last) attempt
      shown as a second rider, with the gap in seconds and metres; personal-best list per course; splits at
      checkpoints. Attempts go in ride history and FIT export (with distance, speed and altitude).
- [ ] **Simulated co-riders** (requested 2026-12-12): computer-controlled riders on the course alongside you, drawn
      in the same pixel style. Their behaviour (pace, drafting, attacks, groups, difficulty) is still to be decided.
- [ ] **Multiplayer, very light on the network** (requested 2026-12-12): ride a course with other people, built
      so almost anyone's connection copes and server load and cost stay tiny. Starting ideas, to design later:
  - Send only what others need to draw you: course position, speed and power, about once a second, in a compact
    binary packet (roughly 10-20 bytes). Other riders' movement is smoothed and predicted between updates on
    each device.
  - Physics runs on each rider's own device; the server only relays packets inside a room and does no simulation.
  - Peer-to-peer (WebRTC data channels) for small groups, with a tiny signalling service; a small relay as a fallback
    and for larger groups.
  - No accounts: join by room code or link, with a display name.
  - Open question: cheating (each device reports its own power). Fine for friendly rides; races would need more.
- [ ] A sensible cap on grade resistance, and the same low-cadence release as workouts so a stalled climb is easy to
      restart.

## Backlog: remote controls (phone, Pebble watch, voice)

Requested 2026-12-12. Control the ride without reaching for the laptop: pause/resume, skip, ±5% intensity, end
(with confirmation), and glanceable target / power / interval time.

- [ ] **Phone as a remote**: open a page on the phone and pair it with the ride, e.g. by scanning a QR code shown on
      the ride screen. It needs a link between the two browsers (WebRTC with a tiny signalling service, shared with
      the multiplayer work, or the dev server when on the same network). Big buttons, works with sweaty hands.
- [ ] **Pebble watch**: buttons for pause / skip / ± intensity, and the screen shows target, power and time left;
      a vibration at interval changes. Pebble apps talk to the outside world through the phone (PebbleKit JS in
      the Pebble phone app), so this builds on the phone link. Check the current Pebble SDK and phone app (PebbleOS
      is open source now and new Pebble hardware exists) before designing.
- [ ] **Voice control (maybe)**: short commands ("pause", "resume", "skip", "harder", "easier"). Chrome's speech
      recognition sends audio to Google's servers, which clashes with local-first; prefer an on-device option, or
      make it clearly opt-in. Must not mishear "end" during a ride: confirm anything that stops the ride.

## Backlog: visual workout builder

Requested 2026-12-12. Build custom workouts by drawing them instead of writing files. **First version done**
(`#/build/new`, `src/pages/BuilderPage.tsx`, model in `src/workout/builder.ts`):

- [x] Palette of blocks (steady, ramp, free ride, interval set of N × on/off); drag a block's top to change power
      (ramp: a handle at each end) and its right edge to change length (interval set: number of repeats)
- [x] Exact entry for the selected block (length as minutes, m:ss or h:mm:ss; power in % FTP with watts shown);
      move earlier/later, duplicate, delete, undo (Ctrl+Z); total time and time in each zone
- [x] Interval sets edit as one unit; "Copy & edit" on any workout, with repeated on/off pairs folded into sets
- [x] Saves to the local library ("Yours" filter, Edit button); export .zwo; works on a phone and by keyboard
- [ ] Drag blocks to reorder them (today: buttons or Alt+←/→)
- [ ] Text cues at chosen times
- [ ] Power in watts as well as % FTP; export .erg/.mrc
- [ ] Ramp-shaped and uneven interval sets (e.g. over-unders as one block), and "expand" a set into single blocks
- [x] Warn before leaving the page from the app's own links with unsaved changes (done 2026-12-13)

## Backlog: Strava link and automatic sharing

Requested 2026-12-12. Connect a Strava account once; finished rides upload automatically (with an on/off switch, and
a manual "Upload to Strava" button on the Rides page).

- [ ] Upload the FIT file the app already makes (Strava's upload API accepts FIT), with the workout name as the
      title and a short description. Mark it as a virtual/indoor ride, and skip rides that are too short or ended in
      the first minutes.
- [ ] **Needs a small server, which the app doesn't have today.** Strava's sign-in (OAuth) needs a client secret that
      can't live in a public static site. Smallest fix: one tiny serverless function (e.g. Cloudflare Workers'
      free tier) that only swaps codes for tokens and refreshes them; tokens stay in the rider's browser and uploads
      go straight from the browser to Strava (check that Strava's upload endpoint allows browser requests; if not,
      the function relays the file too).
- [ ] Check Strava's current API terms first: new apps start limited to a few connected athletes until Strava
      reviews them, there are request rate limits, and the terms restrict how Strava data may be shown or used.
- [ ] Rides done while offline or with an expired token wait in ride history and upload later, without duplicates.
- [ ] Other services later, same pattern: intervals.icu (has a simple API key option), Garmin Connect, TrainingPeaks.

## Known bugs (audit of 2026-12-13, not fixed yet)

A four-part code audit (Bluetooth/trainer control, ride engine/storage, workouts/builder, probe/bench/app shell)
found these. Fixed the same day: leaving a ride or unsaved builder work through the app's own links or Back
didn't ask; resistance came back at 0 rpm after a reconnect; a failed brake release was never retried; an old tab
could block the storage upgrade and hang saving (and the trainer was only released after the save); a failed
trainer-log save was reported as a failed ride save; a value typed in the builder landed on the next block clicked.
Fixed overnight 2026-12-13/14: see "Overnight work" above.

Probe and bench test:

Rides and storage:
- [ ] Background-tab throttling (tab hidden 5+ min) may make the clock jump ~60 s per tick, skipping short
      intervals and leaving gaps the FIT encoder counts as pauses (speculative; depends on Chrome's rules for a
      page with an active Bluetooth connection).
- [ ] Performance: each 30 s capture save copies the whole growing log (about 1.3 MB for 45 min on the H3; fine
      so far). The `rideId` part is fixed: it has its own key and the log loads only when downloaded.

Trainer control (mostly other trainers than the H3):
- [ ] FTMS replies are matched by opcode only; a reply arriving after its 3 s timeout can answer the next command.

Workouts and builder:
- [ ] "Copy & edit" forces segments to 10 s+ and power to 30-200% FTP, so .erg/.mrc copies with short steps or
      0 W change (and total time grows); watts convert with a 200 W FTP when none is set (`builder.ts` ~105).
- [ ] Parser odds: some exporters write `<Cooldown>` low-to-high meaning a descent (we follow the documented
      rule; not a bug as such).


## Known gaps and ideas

- Not yet tried on the H3: heart rate, a full-length ride, screen staying awake untouched, Garmin/intervals.icu upload.
- `?sim=1` rides at high `rideScale` produce compressed FIT timestamps and small kJ numbers. That's expected.
- The bench test's last "Brake released" step logs a release but doesn't check that power dropped.
- Workouts left out because they need resistance mode, not ERG: Tabata, 30-s all-out sprints, 6-10 s sprints,
  20-min and 8-min FTP tests. Also left out: 30/15 (15-s recoveries are too short for the H3's ~3.5 s settling) and
  the ramp test (needs "until failure" and a result screen). The H3 has only been measured on small 35 W steps;
  30/30 and 40/20 step by 100+ W, so check how they feel before trusting them.
- Remembering the trainer (built 2026-12-13, not yet tried on a real browser): after a ride connects, the trainer's
  id is saved per transport (`opencycle.trainer.<kind>` in localStorage). Where `navigator.bluetooth.getDevices()`
  exists, the ride page offers "Start with <name>" (listens up to 6 s for its advertisement, then connects; gives up
  after 30 s) plus "Choose another trainer". Elsewhere it says the browser asks each time. getDevices() has long
  been behind a Chrome flag; whether Chrome 159 on Android has it is unknown until the rider tries.
- Advanced page (`#/advanced`, 2026-12-13): shows whether this browser has Web Bluetooth and getDevices(), the
  remembered trainer with a Forget button, and the two Chrome flags with copy buttons (Chrome blocks links to
  chrome://), what each does and its risk. Advice: try only the permissions-backend flag; the experimental-features
  flag affects all browsing and isn't worth it to skip the device list.
- Not built yet: sim/slope mode (post-MVP).
- Cross-device (decided 2026-12-13): no manual export/import between browsers; the rider thinks users won't want a
  file-shuffling workflow. Real cross-device sync would need user accounts and cloud infrastructure, which is
  deliberately out of scope for now. Each browser keeps its own rides, FTP and workouts.
