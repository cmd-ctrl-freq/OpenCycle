# Tier 1 — Trainer probe (≈5 min, no riding)

**Goal:** find out whether a browser can see the H3, what it exposes (including firmware), and which control
paths answer. **No resistance is applied.** The result decides whether OpenCycle stays a web app or moves to
Android.

## Before you start
1. Plug in the H3. Nobody needs to be on the bike.
2. **Disconnect everything else.** The H3 allows **one** Bluetooth connection. Quit the Saris app, Zwift and
   Zwift Companion, and turn off Bluetooth on any phone or tablet that has paired with it. A hidden connection is
   the most likely reason other apps "can't find" the trainer.
3. Use **Chrome or Edge**. If the Home page says Web Bluetooth is unavailable on Linux, enable
   `chrome://flags/#enable-experimental-web-platform-features` and restart the browser.

## Open the app
The dev server runs in the sandbox. On your host, run:

```bash
sbx port publish claude-OpenCycle 5173:5173
```

Then open <http://localhost:5173/#/probe>.

## Run it
1. Press **Start probe** and pick the trainer from the list.
2. Wait about 20 s until a verdict appears: GO, PARTIAL or NO-GO.
3. Press **Download capture** and put the JSON file in `captures/`, or attach it in chat.

## If the trainer never shows up in the browser list
Install **nRF Connect** (free, by Nordic Semiconductor) on an Android phone and scan with the same "nothing else
connected" rule.
- **Seen in nRF Connect but not in Chrome:** a browser/OS issue. Note the advertised name and services
  (screenshot) and send them.
- **Not seen in nRF Connect either:** the trainer is not advertising. Power-cycle it and check that no other device
  holds the connection.

## What I do with the capture
- Build the H3 driver defaults from the control-path results.
- Add the GATT inventory as a test fixture.
- Then you get the Tier 2 guided easy-spin bench test.
