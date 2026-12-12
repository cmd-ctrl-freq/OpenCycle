# Tier 2 — Easy-spin bench test (≈7 min of easy riding, with a break)

**Goal:** find out whether the H3 actually *follows* ERG power targets, and how quickly, on each control path.
The probe showed that FTMS, Wahoo and CycleOps all answer. This test shows whether the brake obeys.

**This is not a fitness test.** Targets alternate between two easy levels, with no ramp. The higher one is the
wattage you call easy (never above 200 W, or 70% of your FTP if you enter it). The lower one is 70% of that.

## Before you start
1. Bike on the trainer, trainer plugged in. Same rule as the probe: **no other app connected** (Saris app, Zwift,
   Companion, phone Bluetooth).
2. Chrome or Edge. Start the dev server and publish the port as for the probe, then open
   <http://localhost:5173/#/bench>.
3. Enter a wattage that feels easy. FTP is optional.

## What happens
| Part | Steps | Time |
|---|---|---|
| FTMS (main path) | 30 s free spin, then 5 × 40 s ERG alternating low/high, then 20 s with the brake released | ~4 min |
| Break | As long as you like. Press **Continue**, or **Finish here** to skip the rest | – |
| Wahoo (backup path) | 15 s free spin, 4 × 40 s ERG, 20 s released | ~3 min |
| CycleOps (optional, off by default) | same as Wahoo | ~3 min |

Keep a normal cadence (around 80–90 rpm) and **don't chase the number**. The point is to see whether the trainer
changes resistance by itself.

## Safety controls
- **STOP**: releases the brake immediately and ends the test.
- **Too hard (−20%)**: lowers the current target and every later target by 20%. You can press it more than once.
- If your cadence drops below 35 rpm for 4 s under ERG, the brake is released and the test pauses. Spin up, then
  press **Resume**, which restarts that step.
- If the Bluetooth link drops, the app reconnects by itself and puts the same target back.

## Afterwards
Press **Download capture** and put the JSON file in `captures/` (or attach it in chat).

## How it's judged
For each target change, the app checks how long power takes to settle within ±10 W (or ±10%) and stay there for
3 s, and where power sits over the last 15 s of the step:
- **follows**: settled within 15 s and stays on target
- **slow**: got at least 60% of the way to the new target, but late or off target
- **ignored**: power barely moved

A path **works** if power followed all, or all but one, of its target changes.
