# Help test your trainer

OpenCycle has only been confirmed on one trainer so far (see **Tested trainers** in the README). Every report adds a
model and firmware to that list, and the diagnostic file shows exactly how your trainer talks, so any quirks can be
handled in the app. It takes about 2 minutes, or about 10 if you also do the optional easy ride.

## What you need

- A smart trainer with **Bluetooth** (ANT+-only trainers can't work in a browser).
- **Chrome or Edge** on a desktop or Android. Firefox and iPhone/iPad browsers can't use Bluetooth.
  On Linux, if the app says Bluetooth isn't available, enable
  `chrome://flags/#enable-experimental-web-platform-features` and restart Chrome.

## Step 1: Probe (no riding, 2 minutes)

1. Plug in the trainer. Nobody needs to be on the bike.
2. **Close every other app that might be connected to it**: the manufacturer's app, Zwift, head units, and
   Bluetooth on your phone if it has ever paired with the trainer. Many trainers accept only one Bluetooth
   connection, and a hidden one makes the trainer disappear from the list.
3. Open <https://cmd-ctrl-freq.github.io/OpenCycle/#/probe>, press **Start probe** and pick your trainer.
4. Wait about 20 seconds for the verdict (GO, PARTIAL or NO-GO), then press **Download capture**.

The probe reads what the trainer offers and asks each control method whether it answers. It does not apply any
resistance.

## Step 2 (optional): Easy bench test (about 7 minutes of easy riding)

This shows whether the trainer actually holds a target power. It is not a fitness test: targets switch between
two easy levels, capped at 200 W, with a break in the middle.

1. Open <https://cmd-ctrl-freq.github.io/OpenCycle/#/bench>, enter a wattage that feels easy, and start.
2. Pedal at a normal cadence and let the trainer do the work. **Too hard** lowers every target by 20%.
3. When it ends, press **Download capture**.

## Step 3: Send the report

[Open a trainer report](https://github.com/cmd-ctrl-freq/OpenCycle/issues/new?template=trainer-report.yml) and drag
the downloaded file(s) into it. If GitHub won't accept a `.json` file, zip it first. You need a free GitHub account.

## What the file contains

The capture is a plain JSON text file you can open and read before sending. It holds:

- the trainer's Bluetooth name, as shown in the browser list (sometimes includes part of a serial number), and a
  random ID that Chrome made up for this site
- manufacturer, model number and hardware/firmware/software versions, as the trainer reports them
- every Bluetooth read, write and notification during the test, with timestamps (power, cadence, speed)
- your browser and operating system version

It contains no name, account, location or anything else about you. Reports are public on GitHub.
