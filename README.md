# OpenCycle

Open-source, local-first smart-trainer control: ERG structured workouts with no cloud account.
**Try it: https://cmd-ctrl-freq.github.io/OpenCycle/** — needs Chrome or Edge (desktop or Android) to connect a
trainer; add `?sim=1` to the address to try it with a simulated trainer in any browser.

It was built because the Saris H3 (discontinued, no more firmware) doesn't work with existing
open-source apps. OpenCycle supports three control paths and uses whichever one your trainer
actually obeys:

| Path | Where | Notes |
|---|---|---|
| FTMS | service `0x1826`, control point `0x2AD9` | Bluetooth SIG standard |
| Wahoo legacy | `a026e005-…` inside Cycling Power `0x1818` | verified to control the brake on a Hammer H1 (unlock `20 EE FC`, then `42 <W LE16>`) |
| CycleOps | service `c0f4013a-…`, char `ca31a533-…` | Saris proprietary; answers on the H3, brake control unverified |

## Tested trainers

Any Bluetooth smart trainer that speaks one of the paths above should work, but only these have been confirmed.
**[Help test your trainer](docs/test-your-trainer.md)**: it takes 2 minutes and needs no riding.

| Trainer | Firmware | Probe | ERG (bench test) | Control path used | Notes |
|---|---|---|---|---|---|
| Saris H3 | 31.059 | GO: FTMS, Wahoo and CycleOps all answer | Works on FTMS and Wahoo, settles in ~3–4 s | FTMS | One Bluetooth connection at a time; power and cadence at ~1 Hz |

## Run it

```bash
npm install
npm run dev        # http://localhost:5173  (add ?sim=1 for the simulated trainer, &rideScale=20 to speed rides up)
npm test           # unit tests
npm run e2e        # Playwright against the simulator
```

Web Bluetooth needs Chrome or Edge (desktop or Android) and a secure origin: https or `localhost`.

## Status

- [x] M0 scaffold
- [x] M1 protocol codecs, simulator, capture format, **trainer probe** (`#/probe`)
- [x] M1 result on a real H3 (fw 31.059): **GO**, FTMS + Wahoo + CycleOps all answer
- [x] M2 drivers, session/reconnect, command scheduler, **guided bench test** (`#/bench`)
- [x] M2 result on the real H3: **ERG works** on FTMS and Wahoo, settling in ~3–4 s
- [x] M3 workouts (.zwo/.erg/.mrc import, built-ins), ERG workout player, ride screen (`#/workouts`, `#/ride/…`)
- [x] Ride history saved as you ride (IndexedDB, crash-safe), FIT export, heart rate straps, interval sounds
- [x] 33 built-in workouts across recovery, endurance, tempo, sweet spot, threshold, VO2max and anaerobic, each
      with its source (studies, Allen & Coggan, coaching convention); generic structures only, no branded workouts
- [x] Visual workout builder (`#/build/new`): drag blocks and interval sets, exact values, copy any workout,
      export .zwo
- [ ] M3 result: first real ride (`docs/testing/tier3.md`)

See `docs/testing/` for the on-bike test protocols.

## Layout

```
src/ble/        Transport interface, Web Bluetooth, simulator, capture recorder
src/protocols/  pure byte codecs (FTMS, CPS, Wahoo, CycleOps)
src/probe/      Tier 1 probe logic
src/trainer/    control drivers, command scheduler, telemetry, session with auto-reconnect
src/bench/      Tier 2 bench test plan, runner and analysis
src/workout/    workout model, .zwo/.erg/.mrc parsers, timeline maths, built-ins, local library
src/ride/       workout player, ride history + autosave, interval sounds
src/export/     FIT activity export
src/pages/      UI pages
captures/       JSON captures from real trainers (used as test fixtures)
```

Protocol code is written from the Bluetooth SIG specifications and public reverse-engineering
notes (credits in `docs/references.md`). It is not copied from GPL/AGPL projects.

MIT licensed.
